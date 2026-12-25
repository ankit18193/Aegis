# Phase 21 · Production hardening

The development deployment is intended for an isolated cluster. This guide covers what the runtime enforces, what the CI checks prove and which failures require operator intervention.

## Admission and access

| Setting                        | Default             | Behavior                                                                                                                                        |
| ------------------------------ | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `AEGIS_API_TOKEN`              | unset               | When configured, require a bearer credential for application routes including SSE. Leave health and readiness probes open.                      |
| `AEGIS_APPROVAL_TOKEN`         | unset               | Enable operator-only approval routes. Must be distinct from the API credential.                                                                 |
| `AEGIS_SUBMISSIONS_PER_MINUTE` | 120                 | Fixed one-minute window per direct peer address per API process. Applies to creation of runs, evaluation suites, evaluation runs and scenarios. |
| `AEGIS_MAX_ACTIVE_RUNS`        | 64                  | Limit pending creation writes and active background runs per service. Capacity rejection precedes persistence.                                  |
| `AEGIS_RECOVER_PENDING`        | unset, true in kind | Scan PostgreSQL at startup and every 15 seconds for pending work. Enable only on a dedicated Aegis database.                                    |

Use separate random secrets of 32–256 printable non-space ASCII characters. Inject them via a secret manager. Empty or malformed API credentials stop startup. Never put a credential in a URL or frontend bundle. For browser clients, terminate TLS and authenticate users at a trusted gateway that strips incoming authorization headers and supplies the appropriate service credential. The shared token does not implement user isolation. The local profile leaves application access open. Restrict network access before storing real data.

The admission map holds at most 4,096 peer addresses per window. Untrusted forwarded IPs are ignored. Clients behind an ingress share its limit. Enforce user quotas at the gateway as well. HTTP 429 includes Retry-After. On 503, check readiness, storage and active runs before retrying with backoff. Cancellation and probes remain available during submission throttling. Requests have a 1 MiB body limit and 30 seconds to arrive. This deadline does not bound response processing.

## Recovery and duplicate execution

Run IDs use UUIDs. Task IDs are globally unique. Reusing another run's task ID returns 409 and rolls back the conflicting write. Before the first task starts, the database transaction locks the run row, verifies pending status and writes the scheduled state with its events. Losing replicas stop. Later executor snapshots require a running run, preventing stale writes from reopening a cancelled run.

On shutdown the API closes event streams and waits up to 30 seconds for active runs before signalling cancellation. The Kubernetes API pod also gets an eight-second ingress drain within a 60-second termination grace period. Investigate repeated `Run drain timed out`, `Run admission refused` or `Pending run recovery failed` messages. Inspect the stored run, task leases, outbox and external tool records before intervening.

Pending recovery only restarts work that has not passed the first scheduling boundary. An abrupt stop after dispatch can leave a running workflow needing reconciliation. Never blindly replay uncertain external actions. Kafka retries can redeliver a message after a crash between result publication and offset commit. Worker duplicate suppression is bounded and process-local. Use durable idempotency keys for side-effecting integrations.

## Model cost and timeouts

`ModelPlanner` defaults to a 15-second deadline per call, a 65,536-byte serialized prompt limit and 24 provider attempts per in-memory agent state. A provider-reported timeout allows one retry. Both calls count. A local deadline aborts the request without launching a concurrent retry. Provider adapters should honor the abort signal. Set `maxAttempts: 1` if a higher layer owns retries. Check the `aegis.llm` span and `model.attempt` attribute for repeated failures. These are work limits, not a currency budget. Configure provider and cloud account spending limits separately.

## Verification

The [CI deployment](../../.github/workflows/kubernetes.yml) runs the [chaos script](../../deploy/k8s/chaos.sh) only in the disposable GitHub Actions kind cluster, after the normal rollout and smoke tests.

1. Scale the API to zero. Save a pending run using the real repository without dispatch. Restore the API and require completion of every task.
2. Replace the API with a one-second termination grace period and verify the completed run is still readable.
3. Remove the third worker and its Kafka consumer. Deliver two copies of one assignment while it is absent. Restore capacity and require a successful result, one execution and evidence of duplicate suppression.

The pending fixture simulates a crash boundary deterministically. It does not interrupt an active external tool. Model tests use fake time and simulated providers. The PostgreSQL suite resets its database, so run it only against a disposable instance. Live cloud availability, failover between zones, operator permissions and real provider billing require separate verification before a production launch.
