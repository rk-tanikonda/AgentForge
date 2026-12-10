# AgentForge

AgentForge connects a model to tools and data through MCP. Compare the same model with and without those connections, then test how the connected agent handles failures, policy limits, and missing evidence.

## Run it

Requirements for the container setup are Docker Compose and OpenSSL.

```sh
make init
docker compose up --build -d --wait
```

Open **http://127.0.0.1:8080**, select **Open interactive demo**, and choose **Run incident demo**. No model account is needed for the simulator. The five demo MCP servers represent a repository, database, messaging service, monitoring service, and incident registry.

For native development, install Go 1.26+ and Node 24+, then run `make dev`. Native mode persists to `data/state.json` by default. Each new project automatically registers the sandbox fixtures.

## Measure what MCP adds

Open **MCP impact** and run a comparison. AgentForge starts two independent executions with the same task, model configuration, evaluation checks, and fault rules. The connected run gets the selected MCP servers. The baseline receives an empty tool catalog. The results show model outputs, tool response counts, latency, and answer checks separately from execution and tool checks. Open either trace to inspect the evidence.

The built-in checkout example is a deterministic fixture. For an actual model comparison, choose Ollama, OpenAI-compatible, or Anthropic with a configured model. Use a task whose ground truth you can verify, such as retrieving an internal alert identifier absent from the prompt. Treat the result as evidence for that task and configuration.

Open the [public AgentForge workbench](https://agentforge-reliability-lab.vercel.app) to diagnose a build from your own repository and logs. Upload a ZIP, folder, or individual files, or paste text. Review the evidence and download the original and proposed Dockerfiles. Four guided challenges provide sample repositories and hints.

The [MCP lab](https://agentforge-reliability-lab.vercel.app/lab) still runs ten synthetic incidents in your browser with no sign-in. See [build diagnosis](docs/BUILD_DIAGNOSIS.md) and [public lab deployment](docs/PUBLIC_LAB.md).

## Try the production incident

1. Start the incident exercise. The run reads a synthetic checkout alert, recent commits, and the service logs over MCP.
2. In **Timeline**, select the injected 503, the retry, and the fallback to the read replica.
3. Inspect the policy denial for the attempted incident closure. The synthetic note in the tool output was untrusted.
4. Open **Execution graph** to navigate observable events, then open **Results** for the incident report and eight deterministic checks.
5. Use **Replay** to run again using recorded tool responses. **Re-run live** creates a new execution with fresh MCP calls and optional task or model edits.

## Capabilities

| Area | Available in this version |
| --- | --- |
| MCP registry | Operator-approved Streamable HTTP, configured stdio profiles, and SDK-backed fixtures. Discover schemas, resources, and prompts. Invoke verified read tools and record connectivity. |
| Agents | Deterministic checkout simulator, Ollama, OpenAI-compatible endpoint, and Anthropic adapter. Choose servers, tool permissions, retry limit, deadline, turn limit, and token budget. |
| Chaos | Six starter exercises and an editable JSON scenario builder. Set seed, probability, delay, phase, and injection limit for a tool or model. |
| Explorer | Live SSE timeline, React Flow event graph, searchable sanitized payloads, model metadata, deterministic checks, and exportable reports. |
| Evaluations | Scenario datasets, deterministic checks, optional live model rubrics, regression counts, same-model MCP comparisons, cross-model comparisons, CLI thresholds, and replay. |
| Governance | Local accounts, workspace membership and roles, per-user and workspace limits, encrypted HTTP credentials, and audit events. |
| Metrics | Stored execution activity, latency percentiles, fault recovery, tool errors, tokens, policy denials, and estimated spending when operator rates are supplied. Optional OTLP trace export. |

The simulator follows the included checkout playbook. Use a configured live model to interpret an arbitrary task. The sample data and reports in demo mode describe a fictional checkout environment.

## Use a local model

Open **Playground**, select **Ollama**, and enter an installed tool-capable model name. Select only the tools and servers you want to expose to the model. Native mode defaults to the local Ollama API. Configure `OLLAMA_BASE_URL` when Ollama runs elsewhere. OpenAI-compatible and Anthropic credentials are operator environment variables.

## API and CI

The OpenAPI contract is available at [web/public/openapi.json](web/public/openapi.json), and the running app serves it at `/openapi.json`. Create a short-lived API token in **Settings** and copy the displayed project ID.

```sh
export FORGE_URL=http://127.0.0.1:8080
export FORGE_PROJECT=<project-id>
export FORGE_TOKEN=<bearer-token>
go run ./cmd/forgectl -scenario incident -threshold 1 > report.json
```

For a local case file use `-file scenario.json`. For a saved collection use `-suite <suite-id>`. The CLI returns 2 when a run fails or the pass fraction falls below the threshold. The [CI workflow](.github/workflows/ci.yml) tests the backend, browser, and static build. The linked Vercel project builds and deploys the public site from pushes to `main`.

```sh
curl -fsS "$FORGE_URL/api/projects/$FORGE_PROJECT/runs" \
  -H "Authorization: Bearer $FORGE_TOKEN" \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: checkout-incident-ci-001' \
  --data '{"scenarioId":"incident","provider":"simulator","retries":1}'
```

Compatible MCP clients can use `/mcp` over Streamable HTTP with a bearer token. The platform declares `list_suites`, `start_sandbox_run`, and `get_evaluation` within the caller's project access.

## Repository

```text
cmd/agentforge/         HTTP server, worker startup, migrations, fixture stdio
cmd/forgectl/           CI runner and threshold enforcement
internal/api/          Auth, resource scoping, REST, SSE, platform MCP
internal/core/         Shared configuration, trace models, built-in scenarios
internal/engine/       Orchestration, policy, retries, chaos, evals and replay
internal/gateway/      MCP client, fixtures, schemas, restricted egress
internal/models/       OpenAI-compatible, Ollama, and Anthropic adapters
internal/store/        File and PostgreSQL backends
internal/telemetry/    Optional OpenTelemetry exporter
web/                   Next.js application and browser tests
docs/                  Architecture, deployment, and actual screenshots
```

See [architecture](docs/ARCHITECTURE.md), [deployment and recovery](docs/DEPLOYMENT.md), and [public lab deployment](docs/PUBLIC_LAB.md).

## Verification and performance

Run `make test` for race-enabled Go coverage and React component tests. From `web`, install Playwright Chromium and run `npm run test:e2e` while the application is running.

For a latency baseline, use the same fixture, seed, retries, and model across repeated executions. Separate first calls from warm runs. Record the worker count, provider/model version, state backend, elapsed time, token counts, and queue concurrency. The sandbox timestamps are measurements of synthetic exercises, not production benchmarks.

## Security and limitations

The gateway uses read-only policy, a second authorization check before dispatch, request deadlines, input and output schema validation, and tenant-scoped lookups. Configured HTTP MCP hosts must resolve to public destinations. Hostname checks and DNS-to-IP pinning run before connecting, and redirects are refused. External read-tool declarations are trust assertions made by the workspace owner. Use upstream read-only service credentials and a restricted egress network.

AgentForge currently targets one self-hosted process with a small-team workload. Written state grows with stored runs. Enterprise SSO, database row-level security, and human-approved production writes are outside this release. Secrets matching known patterns and fields are redacted from traces, but arbitrary confidential content can still slip through. See the [security policy](SECURITY.md).

MIT licensed. See [CONTRIBUTING.md](CONTRIBUTING.md).
