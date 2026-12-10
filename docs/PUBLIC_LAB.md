# Public AgentForge site

The [public site](https://agentforge-reliability-lab.vercel.app) serves the diagnosis workbench at `/` and the reliability lab at `/lab`. The lab runs the Go engine and deterministic MCP fixtures in a browser worker. The diagnosis workbench reads files locally. Both use static hosting.

## Automatic deployment

The Vercel project is linked to the GitHub repository, with `main` as its production branch. Vercel installs the locked web dependencies and calls `scripts/build-vercel.sh`. That script builds the browser engine and Next.js pages, then stages only the public site in `dist/`. Linux builds use a checksum-verified Go toolchain. The GitHub Actions workflow checks the same build and runs the backend and browser tests.

Vercel deploys production pushes under the linked project. The GitHub CI run reports verification separately. Hobby hosting is subject to Vercel's plan limits.

## Local build

```sh
npm --prefix web ci
./scripts/build-vercel.sh
```

Serve the generated `dist/` directory to exercise the static release. `scripts/stage-vercel-lab.sh` can package the generated public site for a manual `vercel deploy --prebuilt` from a separate linked directory.

## Lab case pack

The fixture source is in `internal/core/lab.go`. The build generates `cases.json` from that source. It lists the case scenarios, seeds, assertions, and responses required by the lab. The self-hosted app uses the same definitions.

```sh
go run ./cmd/labreport -cases
go run ./cmd/labreport
go run ./cmd/labreport -ollama MODEL -fallback SECONDARY_MODEL
```
