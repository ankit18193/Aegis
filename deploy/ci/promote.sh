#!/usr/bin/env bash
# Update application workloads only. Never bootstrap or replace backing services here.
set -euo pipefail
case "$STAGE" in
  development) profile=dev ;;
  staging|production) profile=$STAGE ;;
  *) exit 1 ;;
esac
[[ $GITHUB_SHA =~ ^[0-9a-f]{40}$ && $GITHUB_REF == refs/heads/main ]]
cluster="aegis-$profile"
account=$(aws sts get-caller-identity --query Account --output text)
[[ $account =~ ^[0-9]{12}$ && $ROLE == "arn:aws:iam::$account:role/"* ]]
registry="$account.dkr.ecr.$AWS_REGION.amazonaws.com"
aws eks update-kubeconfig --region "$AWS_REGION" --name "$cluster" --alias "$cluster"
k() { kubectl --context "$cluster" -n aegis "$@"; }
k get deployment/api statefulset/worker service/api
aws ecr get-login-password --region "$AWS_REGION" | docker login --username AWS --password-stdin "$registry"

for target in api worker; do
  repo="$cluster/$target"
  image="$registry/$repo:$GITHUB_SHA"
  source="aegis-$target:$GITHUB_SHA"
  policy=$(aws ecr describe-repositories --repository-names "$repo" --query 'repositories[0].imageTagMutability' --output text)
  [[ $policy == IMMUTABLE ]] || { echo "Expected immutable tags for $repo" >&2; exit 1; }
  existing=$(aws ecr batch-get-image --repository-name "$repo" --image-ids "imageTag=$GITHUB_SHA" --query 'images[0].imageId.imageDigest' --output text)
  if [[ $existing == None ]]; then
    docker tag "$source" "$image"
    docker push "$image"
  fi
  # On retries an immutable tag may exist. Never trust the tag alone.
  docker pull --platform linux/amd64 "$image"
  expected=$(docker image inspect --format '{{.Id}}' "$source")
  actual=$(docker image inspect --format '{{.Id}}' "$image")
  [[ -n $expected && $expected == "$actual" ]] || { echo "Registry content mismatch for $repo" >&2; exit 1; }
done

bash deploy/ci/rollout.sh "$cluster" "$registry/$cluster/api:$GITHUB_SHA" "$registry/$cluster/worker:$GITHUB_SHA"
