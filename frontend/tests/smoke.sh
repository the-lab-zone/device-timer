#!/usr/bin/env bash
set -euo pipefail
browser="${CHROME_BIN:-$(command -v chromium || command -v google-chrome || command -v chromium-browser)}"
profile=$(mktemp -d)
trap 'rm -rf "$profile"' EXIT
page="file://$(realpath "$(dirname "$0")/browser.html")"
if ! output=$("$browser" --headless --no-sandbox --disable-gpu --allow-file-access-from-files --user-data-dir="$profile" --virtual-time-budget=10000 --dump-dom "$page" 2>"$profile/stderr.log"); then
  cat "$profile/stderr.log" >&2
  exit 1
fi
if ! grep -q '<pre id="result">PASS</pre>' <<< "$output"; then
  grep -o '<pre id="result">[^<]*</pre>' <<< "$output" || true
  cat "$profile/stderr.log" >&2
  exit 1
fi
printf 'Device Timer browser smoke test passed\n'
