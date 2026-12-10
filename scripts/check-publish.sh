#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
python3 - <<'PY'
import pathlib
import re
import subprocess
import sys

paths = subprocess.check_output(["git", "ls-files", "-c", "-o", "--exclude-standard", "-z"]).split(b"\0")
credentials = re.compile(rb"""-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{35,}|sk-(?:proj-)?[A-Za-z0-9_-]{24,}|xox[baprs]-[A-Za-z0-9-]{20,}|AKIA[A-Z0-9]{16})\b""")
blocked = []
for encoded in set(paths) - {b""}:
    path = pathlib.Path(encoded.decode("utf-8"))
    if not path.is_file():
        continue
    if (path.name.startswith(".env") and path.name != ".env.example") or any(
        part in {".vercel", "node_modules", "lab-runtime", "data", "playwright-report", "test-results", "screenshots"} for part in path.parts
    ):
        blocked.append(str(path))
        continue
    if path.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp", ".gif", ".zip", ".wasm"} or credentials.search(path.read_bytes()):
        blocked.append(str(path))
if blocked:
    print("Review these files before publishing:", file=sys.stderr)
    for path in sorted(blocked):
        print(path, file=sys.stderr)
    sys.exit(1)
print(f"Checked {len(set(paths) - {b''})} Git-visible paths for private artifacts and common credential formats.")
PY
