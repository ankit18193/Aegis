#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
# Only exercise the disposable CI cluster. This test writes data and restarts pods.
k() { kubectl --context kind-aegis -n aegis "$@"; }
kubectl --context kind-aegis -n ingress port-forward svc/traefik 18080:80 &
gateway=$!
k port-forward svc/observability 13000:3000 &
grafana=$!
trap 'kill "$gateway" "$grafana" 2>/dev/null || true' EXIT
api() { curl -fsS --max-time 10 -H 'Host: aegis.local' "http://127.0.0.1:18080$1" "${@:2}"; }

echo "Checking ingress, Grafana provisioning and Redis authentication"
curl -fsS --retry 12 --retry-all-errors --retry-delay 3 -H 'Host: aegis.local' http://127.0.0.1:18080/ready
curl -fsS --retry 12 --retry-all-errors --retry-delay 3 http://127.0.0.1:13000/api/dashboards/uid/aegis-execution |
  jq -e '.dashboard.uid == "aegis-execution"'
k exec deployment/redis -- redis-cli ping | grep -q PONG

echo "Checking persisted API data across a rolling replacement"
run=$(api /runs -H 'Content-Type: application/json' -d '{"goal":"Verify Kubernetes persistence"}' | jq -er '.run.id')
old=$(k get pods -l app=api -o json | jq -er '.items[] | select(.metadata.deletionTimestamp == null) | "pod/"+.metadata.name')
k rollout restart deployment/api
k rollout status deployment/api --timeout=180s &
rollout=$!
while kill -0 "$rollout" 2>/dev/null; do
  api /ready > /dev/null
  sleep 1
done
wait "$rollout"
k wait --for=delete "$old" --timeout=90s
api "/runs/$run" | jq -e --arg id "$run" '.run.id == $id'

echo "Checking CPU metrics and HPA reconciliation"
for attempt in {1..30}; do
  if k get hpa worker -o json | jq -e '.status.currentMetrics[0].resource.current.averageUtilization != null'; then
    break
  fi
  sleep 5
done
k get hpa worker -o json | jq -e '.status.currentMetrics[0].resource.current.averageUtilization != null'
k patch hpa worker --type merge -p '{"spec":{"minReplicas":3}}'
k wait --for=create pod/worker-2 --timeout=150s
k wait --for=condition=Ready pod/worker-2 --timeout=150s
echo "Checking a Kafka assignment and its result on the third worker"
timeout 90s kubectl --context kind-aegis -n aegis exec -i worker-2 -- node --input-type=module - < verify-worker.mjs
k patch hpa worker --type merge -p '{"spec":{"minReplicas":2}}'
k get pods,hpa
