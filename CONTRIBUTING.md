# Contributing

Use Go 1.26+ and Node 24+. Start an isolated project with the fixture servers and attach the trace for any behavior change.

```sh
npm --prefix web ci
make test
npm --prefix web run build -- --webpack
```

Run the Playwright suite against a local AgentForge process. Scope changes to the route, worker, or component they affect. Add reproducible tests for changes to authorization, retries, or replay. Use only fixture data in test assets. Report security issues through the private route described in [SECURITY.md](SECURITY.md).

Before opening a pull request, describe the observable behavior, local verification, and any required deployment changes.
