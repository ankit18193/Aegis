#!/usr/bin/env bash
# Exercise rejection paths without any real credentials, network or container daemon.
set -euo pipefail
export GITHUB_SHA=0123456789abcdef0123456789abcdef01234567 GITHUB_REF=refs/heads/main
export STAGE=development AWS_REGION=us-east-1 ROLE=arn:aws:iam::123456789012:role/release
export trace
trace=$(mktemp)
trap 'rm -f "$trace"' EXIT
aws() {
  echo "$1 $2" >> "$trace"
  case "$1 $2" in
    "sts get-caller-identity") echo 123456789012 ;;
    "eks update-kubeconfig") return 0 ;;
    "ecr get-login-password") echo dummy ;;
    "ecr describe-repositories") echo "$policy" ;;
    "ecr batch-get-image") echo existing ;;
    *) return 1 ;;
  esac
}
kubectl() { echo "kubectl $*" >> "$trace"; }
docker() {
  echo "docker $1" >> "$trace"
  case "$1" in
    login) cat >/dev/null ;;
    pull) return 0 ;;
    image) echo "$5" ;;
    *) return 1 ;;
  esac
}
export -f aws kubectl docker
reject() {
  : > "$trace"
  if bash deploy/ci/promote.sh; then
    echo "Expected promotion to fail" >&2
    exit 1
  fi
  if grep -Eq 'docker push|kubectl .* (patch|create)' "$trace"; then exit 1; fi
}
GITHUB_REF=refs/heads/topic reject
[[ ! -s $trace ]]
ROLE=arn:aws:iam::000000000000:role/other reject
[[ $(cat "$trace") == "sts get-caller-identity" ]]
policy=MUTABLE reject
grep -q 'ecr describe-repositories' "$trace"
policy=IMMUTABLE reject
[[ $(grep -c 'docker image' "$trace") == 2 ]]
