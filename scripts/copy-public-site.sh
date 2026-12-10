#!/bin/sh
set -eu

cd "$(dirname "$0")/.."
destination=${1:?Provide a build output directory}
test -f web/out/diagnose.html
test -f web/out/lab.html
test -f web/out/lab-runtime/cases.json
mkdir -p "$destination"
cp web/out/diagnose.html "$destination/index.html"
cp web/out/diagnose.html "$destination/diagnose.html"
cp web/out/lab.html "$destination/lab.html"
cp web/out/lab-worker.js "$destination/"
cp -R web/out/_next "$destination/"
cp -R web/out/lab-runtime "$destination/"
