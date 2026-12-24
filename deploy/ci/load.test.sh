#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
dir=$(mktemp -d)
trap 'rm -f "$dir/api.tar" "$dir/worker.tar" "$dir/SHA256SUMS"; rmdir "$dir"' EXIT
sha=0123456789abcdef0123456789abcdef01234567
# No daemon required. Only image inspect should return a revision.
docker() {
  case "$1" in
    load|tag) return 0 ;;
    image) echo "$revision" ;;
    *) return 1 ;;
  esac
}
export -f docker
export revision="$sha"
printf api > "$dir/api.tar"
printf worker > "$dir/worker.tar"
(cd "$dir" && sha256sum api.tar worker.tar > SHA256SUMS)
bash load.sh "$dir" "$sha"
reject() {
  if bash load.sh "$dir" "$sha" >/dev/null 2>&1; then
    echo "Accepted a bad release" >&2
    exit 1
  fi
}
revision=wrong reject
printf bad >> "$dir/api.tar"
reject
(cd "$dir" && sha256sum api.tar > SHA256SUMS)
reject
