#!/usr/bin/env bash
set -euo pipefail
cd "${1:?Provide the release directory}"
sha=${2:?Provide the expected revision}
[[ $sha =~ ^[0-9a-f]{40}$ ]]
# Require checksums for exactly the two expected archives before loading either.
[[ $(wc -l < SHA256SUMS) == 2 ]]
diff -u <(printf 'api.tar\nworker.tar\n') <(awk '{sub(/^\*/, "", $2); print $2}' SHA256SUMS)
sha256sum --strict -c SHA256SUMS
for target in api worker; do
  docker load -i "$target.tar"
  image="aegis-$target:$sha"
  revision=$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image")
  [[ $revision == "$sha" ]] || { echo "Wrong revision for $target" >&2; exit 1; }
  docker tag "$image" "aegis-$target:local"
done
