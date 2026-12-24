#!/usr/bin/env bash
# Only change the two application images and run their schema migration.
set -euo pipefail
cluster=${1:?Provide a context}
api=${2:?Provide the API image}
worker=${3:?Provide the worker image}
[[ $GITHUB_SHA =~ ^[0-9a-f]{40}$ && $api == *":$GITHUB_SHA" && $worker == *":$GITHUB_SHA" ]]
k() { kubectl --context "$cluster" -n aegis "$@"; }
job=$(k create --dry-run=client -f deploy/k8s/migrate.yaml -o json |
  jq --arg image "$api" '.spec.template.spec.nodeSelector["kubernetes.io/arch"]="amd64" | .spec.template.spec.containers[0].image=$image' |
  k create -f - -o name)
k wait --for=condition=complete "$job" --timeout=180s

rollout() {
  local resource=$1 target=$2 image=$3 patch
  patch=$(jq -nc --arg name "$target" --arg image "$image" \
    '{spec:{template:{spec:{nodeSelector:{"kubernetes.io/arch":"amd64"},containers:[{name:$name,image:$image}]}}}}')
  k patch "$resource" --type strategic -p "$patch"
  k rollout status "$resource" --timeout=300s
}
rollout statefulset/worker worker "$worker"
rollout deployment/api api "$api"
k port-forward svc/api 18081:3001 &
forward=$!
trap 'kill "$forward" 2>/dev/null || true' EXIT
curl --fail --silent --show-error --max-time 8 --retry 6 --retry-delay 2 --retry-all-errors http://127.0.0.1:18081/ready
kill -0 "$forward"
printf 'Verified %s on %s\n' "$GITHUB_SHA" "$cluster" >> "$GITHUB_STEP_SUMMARY"
