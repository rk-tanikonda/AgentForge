#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p web/public/lab-runtime
GOOS=js GOARCH=wasm go build -trimpath -ldflags="-s -w" -o web/public/lab-runtime/agentforge.wasm ./cmd/browserlab
gzip -9 -c web/public/lab-runtime/agentforge.wasm > web/public/lab-runtime/agentforge.wasm.gz
cp "$(go env GOROOT)/lib/wasm/wasm_exec.js" web/public/lab-runtime/wasm_exec.js
go run ./cmd/labreport -cases > web/public/lab-runtime/cases.json
NEXT_TELEMETRY_DISABLED=1 npm --prefix web run build -- --webpack
