# Aegis

**Distributed AI Agent Execution Platform**

> Phase 0 — Repository & Engineering Foundation

---

## What is Aegis?

Aegis is an infrastructure platform for running **long-lived, multi-step AI agent workflows** reliably across distributed workers.

Think of it as the execution layer between your AI models and the real world: a platform that handles the hard parts — durable state, failure recovery, distributed execution, tool access, and observability — so that AI agents can focus on reasoning.

---

## Why does it exist?

Modern AI agents that perform real tasks (autonomous coding, research, complex analysis) face fundamental infrastructure problems that existing systems don't solve:

| Problem              | Today                                        | With Aegis                                      |
| -------------------- | -------------------------------------------- | ----------------------------------------------- |
| **Long execution**   | HTTP request/response cuts out after seconds | Durable workflows that run for minutes or hours |
| **Failure recovery** | Agent crashes = lost work                    | Checkpointed state, automatic retry             |
| **Tool access**      | Ad-hoc, unaudited                            | Controlled MCP tool execution with audit log    |
| **Concurrency**      | Single-node bottleneck                       | Distributed worker pool                         |
| **Observability**    | Black box                                    | Full trace of every agent decision and action   |

---

## Current Status

**Phase 21 — Production hardening**

The [hardening guide](docs/architecture/production-hardening.md) covers API access, overload handling, model budgets, pending-run recovery and the limits of the failure tests.

The [delivery guide](deploy/ci/README.md) explains the security checks, disposable Kubernetes deployment and manual promotion through development, staging and production.

The [AWS guide](infra/aws/README.md) covers Terraform planning, EKS Auto Mode, ECR and rendering a Kubernetes release. Mock tests run without cloud credentials.

The [Kubernetes guide](deploy/k8s/README.md) covers a single-node deployment, database migrations, worker autoscaling and verification on a disposable kind cluster.

Aegis includes a workflow runtime, PostgreSQL persistence, Kafka dispatch and recovery, a worker, an operator console, evaluation suites and tool approval policies.

The API and worker support opt-in OpenTelemetry traces, duration and outcome metrics, and JSON log correlation. The [observability guide](docs/architecture/observability.md) covers the local Grafana dashboard, smoke test and how to investigate slow or failed runs.

Run `pnpm benchmark` to exercise up to 1,000 workflows and 10,000 tasks with bounded workers, simulated model calls and controlled failures. The [performance guide](docs/architecture/performance.md) explains the measured bottleneck, before-and-after results and what the benchmark covers.

---

## Future Architecture

```mermaid
graph TD
    Client["Clients\n(SDK / UI / CLI)"]
    API["API Layer\n(apps/api)"]
    Orch["Agent Orchestrator"]
    Workflow["Workflow Engine"]
    Kafka["Event Bus\n(Kafka)"]
    Worker["Worker Pool\n(apps/worker)"]
    AI["AI Model Providers\n(xAI Grok / Hugging Face)"]
    Tools["Tool Executor\n(MCP)"]
    PG["State Store\n(PostgreSQL)"]
    Redis["Cache\n(Redis)"]
    Telemetry["Observability\n(OpenTelemetry)"]

    Client --> API
    API --> Orch
    Orch --> Workflow
    Orch --> Kafka
    Kafka --> Worker
    Worker --> AI
    Worker --> Tools
    Orch --> PG
    Orch --> Redis
    API --> Telemetry
    Worker --> Telemetry
```

> ⚠️ **All components shown above are planned but not yet implemented.**

---

## Planned Capabilities

| Capability                        | Status           |
| --------------------------------- | ---------------- |
| Agent orchestration               | 🔲 Planned       |
| Durable multi-step workflows      | 🔲 Planned       |
| Distributed worker execution      | 🔲 Planned       |
| Event-driven task routing (Kafka) | 🔲 Planned       |
| MCP tool execution                | 🔲 Planned       |
| PostgreSQL state persistence      | 🔲 Planned       |
| Multi-provider AI model support   | 🔲 Planned       |
| Agent output evaluation           | 🔲 Planned       |
| OpenTelemetry observability       | 🔲 Planned       |
| Kubernetes deployment             | ✅ Local cluster |
| Authentication & authorization    | 🔲 Planned       |
| SDK for agent authors             | 🔲 Planned       |

---

## Development

### Prerequisites

- Node.js 20+ (LTS)
- pnpm 9+
- Git

### Setup

```bash
git clone https://github.com/your-org/aegis.git
cd aegis
pnpm install
cp .env.example .env
```

### Commands

To run a local Hugging Face model or select xAI Grok or hosted Hugging Face, see [Model providers](docs/architecture/model-providers.md). The example environment starts offline with deterministic responses.

```bash
# Build all packages and apps
pnpm build

# Type check
pnpm typecheck

# Lint
pnpm lint

# Format code
pnpm format

# Run tests
pnpm test

# Run tests with coverage
pnpm test:coverage
```

See [docs/development/setup.md](docs/development/setup.md) for full setup instructions.

---

## Repository Structure

```
aegis/
├── apps/
│   ├── api/        # HTTP API gateway (Phase 0: placeholder)
│   └── worker/     # Distributed worker (Phase 0: placeholder)
├── packages/
│   ├── foundation/ # Low-level primitives, health types, utilities
│   ├── types/      # Domain types, branded IDs, Result<T>
│   ├── contracts/  # Platform interfaces
│   ├── config/     # Environment configuration
│   └── logger/     # Logging abstraction
├── docs/
│   ├── architecture/  # System architecture documents
│   ├── adr/           # Architecture Decision Records
│   └── development/   # Developer guides
├── .github/workflows/ # CI/CD
└── Dockerfile         # Container build
```

See [docs/development/project-structure.md](docs/development/project-structure.md) for a full breakdown.

---

## Architecture Decisions

Key engineering decisions are documented as Architecture Decision Records (ADRs):

- [ADR 0001 — Monorepo Architecture](docs/adr/0001-monorepo-architecture.md)
- [ADR 0002 — TypeScript First](docs/adr/0002-typescript-first.md)
- [ADR 0003 — Package Boundaries](docs/adr/0003-package-boundaries.md)
- [ADR 0004 — Infrastructure Intentionally Deferred](docs/adr/0004-infrastructure-intentionally-deferred.md)

---

## License

[MIT](LICENSE) © Aegis Contributors
