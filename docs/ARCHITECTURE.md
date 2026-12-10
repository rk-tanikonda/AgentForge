# Architecture

```mermaid
flowchart LR
    Browser["Next.js workspace<br/>TanStack Query · React Flow"] -->|Same-origin REST and SSE| API["Go API<br/>Identity · roles · quotas"]
    CLI["forgectl · CI"] -->|REST / bearer| API
    Assistant["MCP client"] -->|Streamable HTTP / bearer| API
    API --> State[("PostgreSQL JSONB<br/>or local atomic file")]
    State <--> Engine["Bounded Go worker pool"]
    Engine --> Policy["Read-only policy"]
    Engine --> Providers["OpenAI-compatible · Anthropic · Ollama<br/>or fixture simulator"]
    Policy --> Chaos["Seeded fault gateway"]
    Chaos --> SDK["Official MCP Go SDK"]
    SDK --> Fixtures["Five synthetic fixture servers"]
    SDK --> Remote["Approved HTTPS servers<br/>or fixed stdio profiles"]
    Engine --> Eval["Deterministic checks<br/>optional model rubric"]
    Engine --> Export["OTLP trace events<br/>Prometheus run counts"]
```

## Data model

The first PostgreSQL migration creates a single JSONB document protected by a session-level writer lock. The diagram depicts entities stored inside the document. Foreign-key checks live in the API and worker. A PostgreSQL backup is self-contained apart from the operator's encryption key.

```mermaid
erDiagram
    USER ||--o{ SESSION : authenticates
    USER ||--o{ MEMBERSHIP : receives
    WORKSPACE ||--o{ MEMBERSHIP : grants
    WORKSPACE ||--o{ PROJECT : owns
    WORKSPACE ||--o{ AUDIT_EVENT : records
    PROJECT ||--o{ MCP_SERVER : registers
    PROJECT ||--o{ SCENARIO : defines
    PROJECT ||--o{ EVAL_SUITE : groups
    EVAL_SUITE ||--o{ SCENARIO_CASE : includes
    PROJECT ||--o{ EXPERIMENT : compares
    PROJECT ||--o{ RUN : queues
    EXPERIMENT o|--|{ RUN : pairs
    RUN ||--o{ EVENT : emits
    RUN ||--o{ EVAL_CHECK : scores
    RUN ||--o{ RUN : supplies_replay
```

## Execution lifecycle

1. Authenticate the session, derive workspace membership from the project, and enforce quotas. An idempotency key is scoped to the user and project.
2. Persist the case configuration before accepting a run. One of at most four workers claims the oldest queued item.
3. Start one execution deadline. Negotiate MCP and build a catalog scoped to the project. The model receives only permitted tool definitions. Every returned call is checked against policy again.
4. Inject deterministic faults before a request or after a response. A rule samples a hash of its seed, index, and encounter number. Retrying a trusted read requires an eligible transient failure and remaining retry budget.
5. Append sanitized events and snapshots, and stream new run versions over SSE. A replay reads matching snapshots by tool, server, and argument digest. A missing recording surfaces as an error.
6. Evaluate recorded facts and separately label model rubric results. Mark the job terminal. Queued work survives a process restart. Interrupted work is marked failed to avoid ambiguous redispatch.

## Decisions and trade-offs

- **Go** provides concurrent workers and transport deadlines in one process. The standard library serves the Next.js static export, API, and SSE from the same origin.
- **Transport** uses the official Go SDK for in-process JSON-RPC fixtures, fixed operator-managed stdio profiles, and HTTPS Streamable HTTP. The HTTP gateway checks the configured hostname and pinned public destination and disables redirects.
- **Failure handling** distinguishes permanent credential, permission, and schema errors from eligible transient failures. Read retries use seeded exponential delay with jitter. The per-run circuit opens after repeated tool failures. A fallback model is selected once.
- **Persistence** uses an atomic file for local development and PostgreSQL for Compose. A whole-document write is simple and durable for a small team, with increased write cost as history grows. The advisory lock rejects concurrent app replicas.
- **Tool authorization** requires operator trust in an external tool's read-only contract and rechecks the run allowlist and denylist at call time. The tool's reported annotations do not grant access.
- **Model orchestration** runs in Go alongside tool policy. A separate Python service and Redis would add deployment dependencies without improving this version's execution path.
- **Scaling** starts with moving runs, events, memberships, and jobs into indexed tables, adding retention, and claiming jobs with transaction-backed leases. Database-enforced tenant isolation and a separate egress gateway are appropriate before hosting unrelated organizations together.

## Primary integration references

[Official MCP Go SDK](https://github.com/modelcontextprotocol/go-sdk) · [MCP Go transports](https://go.sdk.modelcontextprotocol.io/protocol/) · [Next.js App Router](https://nextjs.org/docs/app/getting-started) · [shadcn/ui Next.js setup](https://ui.shadcn.com/docs/installation/next) · [React Flow](https://reactflow.dev/learn) · [TanStack Query](https://tanstack.com/query/latest/docs/framework/react/overview) · [OpenAI function calling](https://developers.openai.com/api/docs/guides/function-calling) · [Claude tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview) · [Ollama native chat](https://docs.ollama.com/api/chat) · [OpenTelemetry Go](https://opentelemetry.io/docs/languages/go/instrumentation/)


## Changing the code

- **HTTP admission and comparisons.** `internal/api/admission.go` prepares one run configuration and enforces workspace access and quota. `experiments.go` uses that configuration to reserve both runs in one store update and clears the baseline server list explicitly. Reusing an idempotency key returns the saved comparison or rejects a different request body.
- **Execution and tool dispatch.** `internal/engine/engine.go` owns workers and cancellation. `execution.go` owns the model loop and trace budget. `tools.go` owns catalog selection and MCP dispatch. The dispatch catalog contains only tools advertised to the model.
- **Session and project access.** `internal/api/sessions.go` owns login and credentials. `workspaces.go` owns workspace membership, project creation, and audit access.
- **Workspace screens.** `web/components/mcp-impact.tsx` reads paired results and history. Playground, MCP registry, scenarios, and suite screens live in distinct component files. Shared controls and provider selection live in `ui.tsx`.
