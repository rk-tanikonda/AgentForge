# Deployment

## Local Docker setup

```sh
make init
docker compose up --build -d --wait
```

Open `http://127.0.0.1:8080`. The application initializes PostgreSQL with the embedded SQL migration. Open the demo to seed a private workspace and its fixture connections. `docker compose stop` stops both services and preserves the volume.

## Self-hosted deployment

Use one AgentForge container behind a TLS reverse proxy and a private PostgreSQL 17 database. Preserve the original Host header, set the proxy to stream SSE without buffering, and allow a read timeout of at least two minutes for the event endpoint. Set `AGENTFORGE_SECURE_COOKIE=true`, disable anonymous demo creation and open registration where appropriate, and apply traffic limits at the proxy. Provision an initial account before closing registration. Configure managed backups, encrypted storage, egress filtering, and resource limits. Run with a restricted service account.

Set `DATABASE_URL` with the deployment's TLS verification mode. Use a secret manager for the database DSN, `AGENTFORGE_SECRET_KEY` and model credentials. Do not publish the database port. Restrict Prometheus collection to a trusted path on the AgentForge host. Keep the PostgreSQL writer lock by using a direct connection or session pooling.

The runtime image supports a preconfigured private relay or VPS deployment. No cloud service, paid runtime, or public endpoint is provisioned by this repository. CI builds a local image and runs the application and migration tests.

## Operator configuration

| Variable | Purpose |
| --- | --- |
| `AGENTFORGE_ADDR` | Default local listener `127.0.0.1:8080`. Container binds internally on all interfaces. |
| `AGENTFORGE_DATA` | File storage path when no database is configured. |
| `DATABASE_URL` | PostgreSQL connection string. |
| `AGENTFORGE_SECRET_KEY` | At least 32 random characters. Needed for encrypted HTTP MCP bearer credentials. |
| `AGENTFORGE_MCP_HOSTS` | Comma-separated HTTPS hostnames approved by an operator. |
| `AGENTFORGE_STDIO_PROFILES` | Operator-provided JSON map from a profile name to a fixed executable and arguments. Use an absolute path to an isolated runner. |
| `AGENTFORGE_DEMO` / `AGENTFORGE_SIGNUP` | Enable anonymous sandbox sessions or local account creation. |
| `OPENAI_API_KEY` / `OPENAI_BASE_URL` | Operator-controlled OpenAI-compatible provider. HTTPS is required. |
| `ANTHROPIC_API_KEY` | Enable the Claude Messages adapter. |
| `OLLAMA_BASE_URL` | Defaults to `http://127.0.0.1:11434` natively and `http://host.docker.internal:11434` in Compose. On Linux, configure a reachable operator-controlled URL. |
| `AGENTFORGE_OLLAMA_CONTEXT` | Native Ollama context allocation. Defaults to 4096 tokens. Increase it for larger evidence sets if the host can accommodate the memory. |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Optional OTLP HTTP endpoint for execution spans. Span events omit prompt and tool payload content. |

## Back up and restore

Create a logical backup and retain a protected copy of the matching encryption key separately.

```sh
umask 077
docker compose exec -T db pg_dump -U forge -Fc agentforge > agentforge-backup.dump
```

Restore into a new or disposable database with the same major version and verify before switching the app's connection string.

```sh
docker compose exec -T db createdb -U forge forge_restored
docker compose exec -T db pg_restore --no-owner --exit-on-error -U forge -d forge_restored < agentforge-backup.dump
```

Recover the app with the original credential encryption key, open a project, inspect an execution, and verify MCP discovery. For file mode, stop the process and copy the state file with restrictive permissions.
