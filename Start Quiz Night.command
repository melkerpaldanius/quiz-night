#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
export PATH="$PATH:/opt/homebrew/opt/node@24/bin:/usr/local/opt/node@24/bin:/opt/homebrew/bin:/usr/local/bin"
runtime=""
while IFS= read -r candidate; do
  if "$candidate" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)' 2>/dev/null; then
    runtime="$candidate"
    break
  fi
done < <(type -ap node)
if [[ -z "$runtime" ]]; then
  echo "Install Node.js 24 or newer from https://nodejs.org/ and try again."
  exit 1
fi
export PATH="${runtime%/*}:$PATH"
if [[ -f app/server.mjs && -f dist/app.js && -f dist/index.html && -f dist/app.css ]]; then
  exec node app/server.mjs --open
elif [[ -f src/start.ts && -f package-lock.json ]]; then
  [[ -d node_modules ]] || npm ci
  npm run build
  exec node src/start.ts --open
fi
echo "Extract the entire Quiz Night ZIP before starting it."
exit 1
