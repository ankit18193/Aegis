#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
context=${1:?Pass the target kubectl context}
k() { kubectl --context "$context" --namespace aegis "$@"; }

kubectl --context "$context" create namespace aegis --dry-run=client -o yaml |
  kubectl --context "$context" apply -f -
# Generate only on first install. Keep credentials out of manifests and argv.
if [[ -z $(k get secret database --ignore-not-found -o name) ]]; then
  password=$(openssl rand -hex 32)
  printf 'POSTGRES_PASSWORD=%s\nDATABASE_URL=postgresql://postgres:%s@postgres:5432/aegis\n' "$password" "$password" |
    k create secret generic database --from-env-file=/dev/stdin
  unset password
fi
if [[ -z $(k get secret cache --ignore-not-found -o name) ]]; then
  openssl rand -hex 32 | tr -d '\n' | k create secret generic cache --from-file=password=/dev/stdin
fi
k create configmap dashboard --from-file=../../observability/provider.yaml \
  --from-file=../../observability/dashboards/execution.json --dry-run=client -o yaml | k apply -f -
k apply -k infra
for resource in statefulset/postgres deployment/kafka deployment/redis deployment/observability; do
  k rollout status "$resource" --timeout=300s
done
job=$(k create -f migrate.yaml -o name)
k wait --for=condition=complete "$job" --timeout=160s
# Provision the single-broker topics up front. A first subscription can race
# leader election when Kafka creates a topic on demand.
maximum=$(k create --dry-run=client -f apps/worker.yaml -o json |
  jq -ers '.. | objects | select(.kind=="HorizontalPodAutoscaler") | .spec.maxReplicas')
topics=(aegis.tasks.results)
for ((i=0; i<maximum; i++)); do
  topics+=("aegis.tasks.assign.worker-$i")
done
k exec deployment/kafka -- sh -ec '
  for topic do
    /opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 --create --if-not-exists --topic "$topic" --partitions 1 --replication-factor 1
  done
' sh "${topics[@]}"
k apply -k apps
k rollout status deployment/api --timeout=240s
k rollout status statefulset/worker --timeout=240s
k wait --for=condition=Ready pod/worker-0 --timeout=120s
