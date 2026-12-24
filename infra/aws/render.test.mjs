import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const repo = "123456789012.dkr.ecr.us-east-1.amazonaws.com/aegis-dev/";
const tag = "a".repeat(40);
const script = fileURLToPath(new URL("render.mjs", import.meta.url));
test("render ECR images and EBS for the cluster without changing kind manifests", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "aegis-render-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = join(dir, "release");
  const render = (worker) =>
    spawnSync(process.execPath, [script, tag, out], {
      input: JSON.stringify({ api: repo + "api", worker }),
      encoding: "utf8",
    });
  assert.notEqual(render(repo.replace("dev", "prod") + "worker").status, 0);
  const result = render(repo + "worker");
  assert.equal(result.status, 0, result.stderr);
  assert.notEqual(render(repo + "worker").status, 0);
  const base = join(out, "deploy/k8s");
  const build = (dir) =>
    execFileSync("kubectl", ["kustomize", join(base, dir)], { encoding: "utf8" });
  const apps = build("apps");
  for (const name of ["api", "worker"]) assert.ok(apps.includes(repo + name + ":" + tag));
  assert.ok(readFileSync(join(base, "migrate.yaml"), "utf8").includes(repo + "api:" + tag));
  const infra = build("infra");
  assert.match(infra, /storageClassName: aegis-gp3/);
  assert.match(infra, /provisioner: ebs\.csi\.eks\.amazonaws\.com/);
});
