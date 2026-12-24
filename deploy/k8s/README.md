# Aegis on Kubernetes

Use this development profile on an isolated, disposable cluster. The [Kubernetes workflow](../../.github/workflows/kubernetes.yml) loads the images scanned by CI, provisions kind, installs the stack and exercises it. It never uses a cloud kubeconfig.

## Run locally

Use Bash, Docker, kind, kubectl, OpenSSL, Helm, curl, jq and GNU timeout. Allow several GB of memory and a default StorageClass. Start in the repository root with a fresh cluster name.

```bash
docker build --target api -t aegis-api:local .
docker build --target worker -t aegis-worker:local .
kind create cluster --name aegis --wait 120s
kind load docker-image aegis-api:local aegis-worker:local --name aegis
kubectl config current-context  # expect kind-aegis
```

Install Metrics Server and the Traefik ingress controller. The kubelet certificate exception below is for disposable kind nodes only. Use trusted certificates on shared clusters.

```bash
kubectl --context kind-aegis apply -f https://github.com/kubernetes-sigs/metrics-server/releases/download/v0.8.0/components.yaml
kubectl --context kind-aegis -n kube-system patch deployment metrics-server --type=json -p='[{"op":"add","path":"/spec/template/spec/containers/0/args/-","value":"--kubelet-insecure-tls"}]'
helm repo add traefik https://traefik.github.io/charts
helm install traefik traefik/traefik --kube-context kind-aegis --namespace ingress --create-namespace --version 43.3.1 --set service.spec.type=ClusterIP --wait
bash deploy/k8s/install.sh kind-aegis
bash deploy/k8s/smoke.sh
```

The installer requires an explicit context. It creates the `aegis` namespace, generates independent database and cache Secrets if absent, provisions the dashboard, then waits for the infrastructure. A short-lived migration Job must complete before the application rollout. Run only one installer at a time. Reapplying preserves the Secrets and PostgreSQL claim. Keep them together when restoring data.

## Verify and operate

The smoke test writes a run through the `aegis.local` ingress, restarts the API and reads the run back. It checks the provisioned Grafana dashboard, authenticated Redis and CPU metrics. It raises the worker autoscaler's minimum to three, sends an assignment to `worker-2`, verifies the matching successful Kafka result and restores the minimum to two. This checks reconciliation without generating a CPU overload.

```bash
kubectl --context kind-aegis -n aegis get pods,svc,ingress,pvc,jobs,hpa
kubectl --context kind-aegis -n aegis top pods
kubectl --context kind-aegis -n aegis logs worker-0
kubectl --context kind-aegis -n aegis port-forward svc/observability 13000:3000
```

Open [Grafana](http://localhost:13000/d/aegis-execution) while forwarding. In another terminal, forward the gateway for API requests.

```bash
kubectl --context kind-aegis -n ingress port-forward svc/traefik 18080:80
# In a separate terminal
curl -H 'Host: aegis.local' http://localhost:18080/ready
```

- The API Deployment keeps one ready replica during updates. Its liveness check is process-only. Readiness queries PostgreSQL and startup requires a database connection.
- The worker StatefulSet uses stable pod names for Kafka topics and consumer groups. Readiness requires group membership. The HPA targets 70% CPU utilization across two to five replicas. Allow five minutes for scale-down stabilization. Dispatchers must target active workers. Assignments for a removed ordinal can wait until it returns. The API's in-process execution path remains separate.
- The runtime ConfigMap sets Kafka and OTLP endpoints. Kustomize hashes configuration changes to trigger a rollout. Restart observability after changing the dashboard mounted via subPath.
- For code updates, build and load unique image tags, update the API and migration Job together and update the worker tag before reinstalling. Reusing a local tag with IfNotPresent can leave old pods running. Inspect rollout history before undoing an application update. Application rollback does not revert schema changes.

## Scope and teardown

PostgreSQL uses a PVC. Kafka, Redis and telemetry storage are ephemeral. Redis is provisioned for development and the runtime does not depend on it. This single-broker profile uses plaintext Kafka and HTTP, with an internal Grafana viewer. Keep it isolated. Production deployment would require authenticated access, TLS, secret management, backups and resilient storage.

Delete only the disposable test cluster when finished. This also destroys its local database volume.

```bash
kind delete cluster --name aegis
```
