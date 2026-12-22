#!/usr/bin/env bash
#
# Fail if a built image carries anything that must not be public (B083):
#   - the Sentry token, as the exact value (SCAN_SECRET, never printed) or as
#     anything shaped like a real Sentry token (sntrys_eyJ..., sntryu_<hex>);
#   - an env file (.env, .env.local, ...; .env.example is fine);
#   - the private folders ideas/, growth/ or audit/ at the app root.
# Checks the image's config and history and every file of every layer.
#
# The @sentry packages mention "sntrys_YOUR_TOKEN_HERE" in their docs and
# code, so a bare "sntrys_" is not a finding; the shapes below are.
#
# Usage: SCAN_SECRET=<token or empty> scan-image.sh <image>
set -euo pipefail

IMAGE="$1"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
FOUND=0
TOKEN_RE='sntrys_eyJ[A-Za-z0-9+/=_-]{20,}|sntryu_[0-9a-f]{64}'

fail() {
  echo "::error::$1"
  FOUND=1
}

# Config and history: build args and ENV end up here.
docker image inspect "$IMAGE" >"$WORK/inspect.json"
docker history --no-trunc --format '{{.CreatedBy}}' "$IMAGE" >"$WORK/history.txt"
for f in inspect.json history.txt; do
  if [ -n "${SCAN_SECRET:-}" ] && grep -qF -- "$SCAN_SECRET" "$WORK/$f"; then
    fail "the Sentry token is in the image $f"
  fi
  if grep -qE -- "$TOKEN_RE" "$WORK/$f"; then
    fail "a Sentry-token-shaped string is in the image $f"
  fi
done

# Every layer, as files.
docker save "$IMAGE" -o "$WORK/image.tar"
mkdir "$WORK/img" "$WORK/fs"
tar -xf "$WORK/image.tar" -C "$WORK/img"
rm -f "$WORK/image.tar"
layers="$(jq -r '.[0].Layers[]' "$WORK/img/manifest.json")"
for layer in $layers; do
  # Layers may be plain or gzip tars; tar reads both.
  tar -xf "$WORK/img/$layer" -C "$WORK/fs" 2>/dev/null || true
done

# File names. Whiteouts (.wh.) are deletions, not files.
names="$(cd "$WORK/fs" && find . \( -name '.env' -o -name '.env.*' \) ! -name '.env.example' ! -name '.wh.*' -print)"
[ -z "$names" ] || fail "env files in the image: $(echo "$names" | tr '\n' ' ')"
for d in ideas growth audit; do
  [ ! -e "$WORK/fs/app/$d" ] || fail "private folder /app/$d is in the image"
done

# File contents.
if [ -n "${SCAN_SECRET:-}" ] && grep -rqaF -- "$SCAN_SECRET" "$WORK/fs"; then
  fail "the Sentry token is in a file of the image"
fi
hits="$(grep -rlaE -- "$TOKEN_RE" "$WORK/fs" 2>/dev/null | sed "s|^$WORK/fs||" | head -5 || true)"
[ -z "$hits" ] || fail "Sentry-token-shaped strings in: $(echo "$hits" | tr '\n' ' ')"

if [ "$FOUND" -ne 0 ]; then
  echo "image $IMAGE is NOT safe to publish"
  exit 1
fi
echo "image $IMAGE: no token, no env file, no private folder"
