#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
# Never target an operator's default context or a shared deployment.
[[ ${GITHUB_ACTIONS:-} == true && $(kind get clusters | grep -x aegis) == aegis ]]
k() { kubectl --context kind-aegis -n aegis "$@"; }
[[ $(k get deployment/api -o jsonpath='{.spec.template.spec.containers[0].image}') == "aegis-api:$GITHUB_SHA" ]]

echo "Interrupt the API, then recreate the saved-but-undispatched boundary"
k scale deployment/api --replicas=0
k wait --for=delete pods -l app=api --timeout=90s
job=$(k create --dry-run=client -f migrate.yaml -o json |
  jq --rawfile seed seed-pending.mjs '
    .metadata.generateName="pending-fixture-" |
    .spec.backoffLimit=0 |
    .spec.template.spec.containers[0].command=["node","--input-type=module","-e",$seed]' |
  k create -f - -o name)
k wait --for=condition=complete "$job" --timeout=120s
id=$(k logs "$job" | grep -Ex 'run-[0-9a-f-]{36}')
k scale deployment/api --replicas=1
k rollout status deployment/api --timeout=180s
check_run() {
  k exec deployment/api -- node --input-type=module -e '
    const result=await fetch("http://127.0.0.1:3001/runs/"+process.argv[1]);
    const {run}=await result.json();
    if(run.id!==process.argv[1] || run.status!=="completed" || !run.tasks.length ||
       !run.tasks.every(t=>t.status==="completed"))process.exit(1);
    console.log(run.id,run.status);
  ' "$id"
}
for attempt in {1..15}; do
  if check_run; then break; fi
  sleep 2
done
check_run
echo "Cut the API termination grace period below preStop and verify completed data survives"
pod=$(k get pod -l app=api -o name)
k delete "$pod" --grace-period=1 --timeout=90s
k rollout status deployment/api --timeout=180s
check_run

echo "Take the third worker and its Kafka consumer offline"
k patch hpa worker --type merge -p '{"spec":{"minReplicas":2,"maxReplicas":2}}'
k wait --for=delete pod/worker-2 --timeout=150s
log=$(mktemp)
trap 'rm -f "$log"' EXIT
timeout 210s kubectl --context kind-aegis -n aegis exec -i worker-0 -- node --input-type=module - worker-2 < verify-worker.mjs > "$log" &
verifier=$!
for attempt in {1..30}; do
  if grep -q '^QUEUED ' "$log"; then break; fi
  sleep 1
done
grep '^QUEUED ' "$log"
[[ -z $(k get pod worker-2 --ignore-not-found -o name) ]]
k patch hpa worker --type merge -p '{"spec":{"minReplicas":3,"maxReplicas":5}}'
k wait --for=create pod/worker-2 --timeout=120s
k wait --for=condition=Ready pod/worker-2 --timeout=120s
wait "$verifier"
cat "$log"
assignment=$(awk '/^QUEUED /{print $2}' "$log")
events=$(k logs worker-2 | grep -F "$assignment")
grep -F "Duplicate assignment received; suppressing" <<< "$events"
[[ $(grep -cF "Task assignment accepted; executing" <<< "$events") == 1 ]]
k patch hpa worker --type merge -p '{"spec":{"minReplicas":2}}'
echo "Recovered queued work and suppressed duplicate delivery"
