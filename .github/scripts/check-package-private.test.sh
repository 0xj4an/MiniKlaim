#!/usr/bin/env bash
# Tests check-package-private.sh against a stub curl: each case sets what
# the token request and the manifest request answer, and whether the check
# must pass (0) or fail (1).
set -eu

here="$(cd "$(dirname "$0")" && pwd)"
stub="$(mktemp -d)"
trap 'rm -rf "$stub"' EXIT

cat > "$stub/curl" <<'STUB'
#!/usr/bin/env bash
out=/dev/null
url=
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift 2 ;;
    -w|-H) shift 2 ;;
    -*) shift ;;
    *) url="$1"; shift ;;
  esac
done
case "$url" in
  *"/token?"*)
    printf '%s' "$FAKE_TOKEN_BODY" > "$out"
    printf '%s' "$FAKE_TOKEN_CODE"
    ;;
  *"/manifests/"*)
    printf '%s' "$FAKE_MANIFEST_CODE"
    ;;
esac
STUB
chmod +x "$stub/curl"

fails=0
run() {
  local name="$1" want="$2" tcode="$3" tbody="$4" mcode="$5" got
  if FAKE_TOKEN_CODE="$tcode" FAKE_TOKEN_BODY="$tbody" FAKE_MANIFEST_CODE="$mcode" \
    PATH="$stub:$PATH" "$here/check-package-private.sh" 0xj4an/miniklaim-app main > /dev/null; then
    got=0
  else
    got=1
  fi
  if [ "$got" = "$want" ]; then
    echo "ok   $name"
  else
    echo "FAIL $name: exit $got, want $want"
    fails=$((fails + 1))
  fi
}

#   name                                   want token body                manifest
run "private: token 401"                     0  401   '{"errors":[]}'      -
run "not created yet: token 403"             0  403   '{"errors":[]}'      -
run "public: token 200, manifest 200"        1  200   '{"token":"t"}'      200
run "public, tag missing: manifest 404"      1  200   '{"token":"t"}'      404
run "token 200 but manifest refused"         0  200   '{"token":"t"}'      401
run "token 200 without a token"              1  200   '{}'                 -
run "GHCR error: token 500"                  1  500   'oops'               -
run "no answer: token 000"                   1  000   ''                   -

[ "$fails" = 0 ] || { echo "$fails case(s) failed"; exit 1; }
echo "all cases passed"
