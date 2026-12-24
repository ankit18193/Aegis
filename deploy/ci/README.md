# Aegis delivery

[CI](../../.github/workflows/ci.yml) runs on pull requests and pushes to main. It also accepts a manual target, defaulting to `verify-only`. Automatic runs have read-only repository permissions and deploy only to an isolated kind cluster.

## Verification

- Lint, type checks and the database and Kafka tests gate the workspace build and performance checks. Terraform validation, mock plans and release tests run alongside them.
- The image job builds the API and worker for Linux amd64, checks non-root execution and runtime imports, then scans the saved archives with Trivy. A critical finding with an available fix, a critical secret finding or a scanner error blocks artifact upload. This threshold does not cover all vulnerabilities. The checks cover the two runtime images, not the infrastructure containers.
- The [Kubernetes job](../../.github/workflows/kubernetes.yml) requires all three branches of checks to pass. It downloads artifacts from this workflow run, verifies both checksums and Git revision labels, then loads local and commit tags into kind. Checksums detect corruption and do not prove provenance independently.
- The installer starts the stack. The same migration and rollout script used for promotion then updates workers and the API. The smoke test exercises ingress, database persistence, another rolling update, worker scaling, Kafka execution, Grafana and Redis.

## Configure cloud promotion

Cloud promotion updates two **existing** workloads and runs the database migration. No Terraform apply, cluster creation or replacement of backing services occurs. Start with the [AWS guide](../../infra/aws/README.md) for development. Provision staging and production separately with appropriate durability, access controls and capacity. Each cluster must have amd64 capacity, the `aegis` namespace, database Secret, worker StatefulSet, API Deployment and Service, and immutable ECR repositories named after the cluster with `/api` and `/worker` suffixes.

| GitHub environment | Cluster and ECR prefix | Prerequisite                   |
| ------------------ | ---------------------- | ------------------------------ |
| development        | aegis-dev              | Verified kind deployment       |
| staging            | aegis-staging          | Successful development release |
| production         | aegis-production       | Successful staging release     |

1. Create GitHub environments matching the table. Restrict deployment branches to protected main, require reviewers and prevent self-review for sensitive stages. These controls are configured in GitHub, outside the repository. Leave promotion disabled until they are in place.
2. Configure an AWS role per environment using [GitHub OIDC](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-aws). Restrict its trust to the correct repository and environment subject and the STS audience. Give it ECR login, repository inspection and image push/pull for that stage, plus cluster description and EKS access. Scope Kubernetes permissions to reading rollout status, patching the two workloads, creating and watching migration Jobs, and forwarding the API port. A deployment role can run code in the namespace. Treat it as privileged.
3. Set environment variables in GitHub Actions settings. Set `AWS_REGION` and `AEGIS_DEPLOY_ROLE` (full role ARN) for each environment. Set repository variable `AEGIS_DEPLOY_RUNNER` to a trusted ephemeral Linux runner label with access to the EKS endpoints, Docker, AWS CLI, kubectl, jq, curl and Bash. Standard hosted runners cannot reach the default private endpoint without additional networking. Restrict private runners to trusted release workflows.
4. Enable each stage last by setting its environment variable `AEGIS_ENABLED_STAGE` to its exact GitHub environment name. Do not set this variable at repository level.

## Release and recovery

In Actions, select **CI → Run workflow → main** and choose the highest intended target. One manual run builds and verifies the main revision, then promotes the same two archives through each requested stage. Manual runs serialize separately from push runs. Review the commit, migration compatibility and environment before approving. Artifacts expire after two days. Complete approvals within that period.

An existing immutable ECR tag is pulled and checked against the scanned local image ID. A mismatch stops promotion. A failed migration stops workload changes. After migration the worker rolls first, then the API, then a readiness check. A failure stops subsequent stages but may leave a partial rollout. Inspect Jobs, logs and rollout history in the affected namespace. If the schema is backward-compatible, restore the prior known-good images for both workloads using their rollout histories. Otherwise coordinate a forward repair or database recovery first. Kubernetes rollback does not undo database changes.

## Local checks

Run from the repository root in Bash with Node, kubectl, Terraform, GNU coreutils and actionlint.

```bash
actionlint .github/workflows/{ci,kubernetes,promote}.yml
bash deploy/ci/load.test.sh
bash deploy/ci/promote.test.sh
node --test infra/aws/render.test.mjs
terraform -chdir=infra/aws init -backend=false -lockfile=readonly
terraform -chdir=infra/aws test
```

The shell tests stub external commands and intentionally exercise rejection paths. The AWS publication step needs a configured account for live verification.
