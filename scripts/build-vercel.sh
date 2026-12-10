#!/bin/sh
set -eu

cd "$(dirname "$0")/.."

forge_go_version=go1.26.12
if [ "$(uname -s)" = Linux ] && [ "$(go env GOVERSION 2>/dev/null || true)" != "$forge_go_version" ]; then
  case "$(uname -m)" in
    x86_64)
      forge_arch=amd64
      forge_checksum=625e6b3f7170876645a980a9c5813c1bba8b3182ba2d06f002b8dcbb599b9f1f
      ;;
    aarch64|arm64)
      forge_arch=arm64
      forge_checksum=f9d17b1a3568a74cf5ff519f43de64dd6b90460fb0fc875324b3df8aba991428
      ;;
    *) printf '%s\n' "Unsupported Linux architecture for Go bootstrap." >&2; exit 1 ;;
  esac
  forge_bootstrap=$(mktemp -d)
  trap 'rm -rf "$forge_bootstrap"' EXIT
  forge_tar="$forge_bootstrap/go.tar.gz"
  curl --fail --silent --show-error --location --retry 2 \
    "https://go.dev/dl/$forge_go_version.linux-$forge_arch.tar.gz" -o "$forge_tar"
  printf '%s  %s\n' "$forge_checksum" "$forge_tar" | sha256sum --check
  tar -xzf "$forge_tar" -C "$forge_bootstrap"
  export PATH="$forge_bootstrap/go/bin:$PATH"
fi

./scripts/build-public-lab.sh
./scripts/copy-public-site.sh "$PWD/dist"
