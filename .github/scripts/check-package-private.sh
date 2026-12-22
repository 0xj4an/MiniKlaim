#!/usr/bin/env bash
# Fails unless a GHCR package refuses anonymous reads (0xj4an, 22 Dec 2026:
# the production image must not be downloadable without a login).
#
#   check-package-private.sh <owner/name> <tag>
#
# GHCR answers an anonymous token request with 401 for a private package and
# 403 for one that does not exist yet; both pass, since nobody can read
# either. A 200 hands out a pull token, which only a public package gets; the
# manifest is then fetched with it to say so in the error. Any other answer
# (GHCR down, 5xx) fails too: better no push than a push nobody checked.
#
# Tested by check-package-private.test.sh (stub curl), run on pull requests
# by .github/workflows/package-private.yml. GHCR_URL is for those tests.
set -eu

repo="${1:?usage: check-package-private.sh <owner/name> <tag>}"
tag="${2:?usage: check-package-private.sh <owner/name> <tag>}"
base="${GHCR_URL:-https://ghcr.io}"

body="$(mktemp)"
trap 'rm -f "$body"' EXIT

code="$(curl -s -o "$body" -w '%{http_code}' "$base/token?scope=repository:$repo:pull" || true)"
case "$code" in
  401|403)
    echo "ghcr.io/$repo is private: anonymous token refused (HTTP $code)"
    exit 0
    ;;
  200) ;;
  *)
    echo "::error::cannot tell whether ghcr.io/$repo is private: token request answered HTTP ${code:-none}"
    exit 1
    ;;
esac

token="$(jq -r '.token // empty' "$body" 2>/dev/null || true)"
if [ -z "$token" ]; then
  echo "::error::ghcr.io/$repo: token request answered 200 without a token"
  exit 1
fi

mcode="$(curl -s -o /dev/null -w '%{http_code}' \
  -H "Authorization: Bearer $token" \
  -H "Accept: application/vnd.oci.image.index.v1+json,application/vnd.oci.image.manifest.v1+json,application/vnd.docker.distribution.manifest.v2+json" \
  "$base/v2/$repo/manifests/$tag" || true)"
case "$mcode" in
  401|403)
    echo "ghcr.io/$repo is private: manifest refused (HTTP $mcode)"
    exit 0
    ;;
esac
echo "::error::ghcr.io/$repo is readable without a login (anonymous token 200, manifest $tag HTTP ${mcode:-none}). Make it private: Package settings, Change visibility."
exit 1
