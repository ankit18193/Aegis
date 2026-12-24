# Phase 19 · AWS development infrastructure

Terraform defines a dedicated VPC, two public and two private subnets across two availability zones, a shared NAT gateway, two private ECR repositories and an EKS Auto Mode cluster. The API, workers, PostgreSQL, Kafka, Redis and telemetry stack use the [Phase 18 installer](../../deploy/k8s/README.md). Terraform owns the AWS infrastructure. Kubernetes owns the workloads and EBS claim.

## Verify without AWS credentials

From the repository root use Terraform 1.12.2, Node 24 and kubectl. Initial setup downloads the provider pinned in the lock file. Tests use a mock provider and a temporary rendering directory.

```bash
terraform -chdir=infra/aws init -backend=false
terraform -chdir=infra/aws fmt -check -recursive
terraform -chdir=infra/aws validate
terraform -chdir=infra/aws test
node --test infra/aws/render.test.mjs
```

## Plan and review

Use a dedicated commercial AWS development account and an authorized, short-lived operator session. The cluster creator receives admin access. The default endpoint is private. Run kubectl and Helm from a connected network or set `TF_VAR_operator_ipv4` to your workstation's public IPv4 address before planning. This enables a single /32 in addition to private access. Use a separate state per environment and region. This example uses local state for one operator. Protect it, back it up and use a locked encrypted remote backend before sharing.

```bash
aws sts get-caller-identity
export TF_VAR_region=us-east-1 TF_VAR_environment=dev
terraform -chdir=infra/aws init
terraform -chdir=infra/aws plan -out=dev.tfplan
terraform -chdir=infra/aws show dev.tfplan
```

Check account, availability, quotas, CIDR overlap, EKS version support and charges first. Applying creates billable resources including EKS, NAT, IPv4, logs and storage. Both zones depend on one NAT gateway. Review the [EKS Auto Mode roles](https://docs.aws.amazon.com/eks/latest/userguide/automode-get-started-cli.html) and [storage requirements](https://docs.aws.amazon.com/eks/latest/userguide/create-storage-class.html).

## Provision and release

Only after reviewing the plan, run the following from a clean checkout in Bash with AWS CLI, Docker Buildx, jq, Helm, kubectl, Node and OpenSSL. Buildx needs both Linux architectures. The registry uses immutable tags, so reuse already published images when retrying a release.

```bash
set -euo pipefail
terraform -chdir=infra/aws apply dev.tfplan
region=$(terraform -chdir=infra/aws output -raw region)
cluster=$(terraform -chdir=infra/aws output -raw cluster_name)
repos=$(terraform -chdir=infra/aws output -json repositories)
tag=$(git rev-parse HEAD)
registry=$(jq -r '.api | split("/")[0]' <<< "$repos")
aws ecr get-login-password --region "$region" | docker login --username AWS --password-stdin "$registry"
for name in api worker; do
  image=$(jq -r --arg name "$name" '.[$name]' <<< "$repos")
  docker buildx build --platform linux/amd64,linux/arm64 --target "$name" -t "$image:$tag" --push .
done
aws eks update-kubeconfig --region "$region" --name "$cluster" --alias "$cluster"
helm repo add traefik https://traefik.github.io/charts
helm upgrade --install traefik traefik/traefik --version 43.3.1 --kube-context "$cluster" --namespace ingress --create-namespace --set service.spec.type=ClusterIP --wait
kubectl --context "$cluster" apply -f https://github.com/kubernetes-sigs/metrics-server/releases/download/v0.8.0/components.yaml
mkdir -p scratch
bundle="scratch/$cluster-$tag"
node infra/aws/render.mjs "$tag" "$bundle" <<< "$repos"
kubectl kustomize "$bundle/deploy/k8s/apps"
kubectl kustomize "$bundle/deploy/k8s/infra"
bash "$bundle/deploy/k8s/install.sh" "$cluster"
kubectl --context "$cluster" -n aegis get pods,pvc,hpa,jobs
kubectl --context "$cluster" -n ingress port-forward svc/traefik 18080:80
```

In another shell run `curl -f -H 'Host: aegis.local' http://localhost:18080/ready`. The gateway stays internal. The installer generates Kubernetes secrets outside Terraform state. The bundle pins the same API image for migrations and serving. PostgreSQL requests encrypted gp3 storage. Kafka, Redis and telemetry remain ephemeral. Keep this development profile isolated.

## Teardown

Back up required data first. Removing the namespace deletes the database claim and its EBS volume. Remove the Aegis namespace and Traefik release on the intended context and wait for managed resources to disappear before destroying EKS. ECR rejects deletion of nonempty repositories. Archive and remove images deliberately. Review `terraform -chdir=infra/aws plan -destroy` and use `terraform -chdir=infra/aws destroy` only for the intended state. Check for retained CloudWatch log groups and residual AWS charges.
