#!/usr/bin/env bash
set -euo pipefail
sha=${1:?Provide the commit SHA}
out=${2:?Provide an artifact directory}
[[ $sha =~ ^[0-9a-f]{40}$ && $sha == "$(git rev-parse HEAD)" ]]
mkdir -p "$out"
scanner=aquasec/trivy:0.76.2
for target in api worker; do
  image="aegis-$target:$sha"
  docker build --platform linux/amd64 --target "$target" --label "org.opencontainers.image.revision=$sha" -t "$image" .
  docker run --rm --network none "$image" node --input-type=module -e '
    import { accessSync } from "node:fs";
    if (!process.getuid()) throw new Error("Root runtime");
    accessSync("dist/main.js");
    if (process.argv[1] === "api") {
      await import("./dist/app.js");
      accessSync("dist/db/migrations/meta/_journal.json");
    } else {
      await import("./dist/worker/runner.js");
    }
  ' "$target"
  docker save "$image" -o "$out/$target.tar"
  # Scan the exact archive that the cluster will load, without a Docker socket.
  docker run --rm -v "$out:/release:ro" -v aegis-trivy:/root/.cache/trivy "$scanner" \
    image --input "/release/$target.tar" --scanners vuln,secret --severity CRITICAL \
    --ignore-unfixed --exit-code 1 --no-progress
done
(cd "$out" && sha256sum api.tar worker.tar > SHA256SUMS)
