// Render a separate Phase 18 bundle from Terraform's repository URLs.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [tag, destination] = process.argv.slice(2);
if (!/^[0-9a-f]{40}$/.test(tag ?? "") || !destination) {
  throw new Error("Expected a full Git SHA and a new destination directory");
}
const repositories = JSON.parse(readFileSync(0, "utf8"));
for (const name of ["api", "worker"]) {
  const url = repositories[name];
  if (
    !/^\d{12}\.dkr\.ecr\.[a-z0-9-]+\.amazonaws\.com\/aegis-[a-z0-9-]+\/(api|worker)$/.test(url) ||
    !url.endsWith("/" + name)
  ) {
    throw new Error("Invalid Aegis repository for " + name);
  }
}
if (repositories.api.slice(0, -3) !== repositories.worker.slice(0, -6)) {
  throw new Error("The API and worker must share one registry and environment");
}
const root = fileURLToPath(new URL("../../", import.meta.url));
const out = resolve(destination);
const manifests = join(out, "deploy/k8s");
mkdirSync(out);
for (const dir of ["deploy/k8s/apps", "deploy/k8s/infra", "observability/dashboards"]) {
  mkdirSync(join(out, dir), { recursive: true });
}
for (const file of [
  "deploy/k8s/migrate.yaml",
  "deploy/k8s/install.sh",
  "observability/provider.yaml",
  "observability/dashboards/execution.json",
]) {
  cpSync(join(root, file), join(out, file));
}
for (const dir of ["apps", "infra"]) {
  cpSync(join(root, "deploy/k8s", dir), join(manifests, dir), {
    recursive: true,
    filter: (path) => path.endsWith(dir) || path.endsWith(".yaml"),
  });
}
function replaceOnce(file, from, to) {
  const path = join(manifests, file);
  const content = readFileSync(path, "utf8");
  if (content.split(from).length !== 2) throw new Error("Unexpected manifest in " + file);
  writeFileSync(path, content.replace(from, to));
}
for (const [file, name] of [
  ["apps/api.yaml", "api"],
  ["apps/worker.yaml", "worker"],
  ["migrate.yaml", "api"],
]) {
  replaceOnce(file, "image: aegis-" + name + ":local", "image: " + repositories[name] + ":" + tag);
}
replaceOnce(
  "infra/postgres.yaml",
  "accessModes: [ReadWriteOnce]",
  "storageClassName: aegis-gp3\n        accessModes: [ReadWriteOnce]",
);
cpSync(join(root, "infra/aws/storage.yaml"), join(manifests, "infra/storage.yaml"));
replaceOnce("infra/kustomization.yaml", "- postgres.yaml", "- storage.yaml\n  - postgres.yaml");
