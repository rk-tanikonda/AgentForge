#!/bin/sh
set -eu

cd "$(dirname "$0")/.."
destination=${1:?Provide a separate Vercel deployment directory}
case "$destination" in
  /*) ;;
  *) printf '%s\n' "Use an absolute deployment directory." >&2; exit 1 ;;
esac
output="$destination/.vercel/output"
if [ -e "$output" ]; then
  printf '%s\n' "Use a deployment directory without existing build output." >&2
  exit 1
fi
./scripts/copy-public-site.sh "$output/static"
node - "$output/config.json" <<'JS'
const fs = require("node:fs");
const { headers } = JSON.parse(fs.readFileSync("vercel.json", "utf8"));
const routes = headers.map(rule => ({
  src: rule.source,
  headers: Object.fromEntries(rule.headers.map(({ key, value }) => [key, value])),
  continue: true
}));
routes.push(
  { handle: "filesystem" },
  { src: "/lab/?", dest: "/lab.html" },
  { src: "/diagnose/?", dest: "/diagnose.html" }
);
fs.writeFileSync(process.argv[2], JSON.stringify({ version: 3, routes }, null, 2) + "\n");
JS
