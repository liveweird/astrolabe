# PostgreSQL 19 upgrade

PostgreSQL 19 cannot open a PostgreSQL 18 cluster. The official image detects the older
`/var/lib/postgresql/18/docker` directory and refuses to initialize PostgreSQL 19 beside it. This
runbook stops every writer, takes a custom-format dump, restores it into
`/var/lib/postgresql/19/docker`, and leaves the PostgreSQL 18 directory untouched in the same
volume or PVC.

The commands cover Astrolabe's standard installation with one database and its one owner. Inventory
and migrate any additional databases, roles, extensions, tablespaces or grants separately before
cutover. Keep the backup outside the Docker volume and Kubernetes PVC. Run these commands from the
repository checkout whose three PostgreSQL image pins name PostgreSQL 19.

Run the blocks for your deployment in order in the same dedicated Bash session. The first block
enables fail-fast behavior. Pause at each verification step before starting the application.
Ensure the volume has free space for both clusters and the restored indexes.

## Compose

Choose an explicit private backup path. The dump command writes only the archive to stdout; Docker
and `pg_dump` diagnostics remain on stderr.

```bash
set -euo pipefail
backup_dir="$HOME/.local/share/astrolabe/backups"
install -d -m 700 "$backup_dir"
backup="$backup_dir/astrolabe-pg18-$(date -u +%Y%m%dT%H%M%SZ).dump"
umask 077

docker compose stop app
docker compose exec -T postgres \
  pg_dump --username astrolabe --format=custom --create astrolabe >"$backup"
test -s "$backup"
docker compose exec -T postgres \
  pg_restore --list <"$backup" >/dev/null
docker compose stop postgres
```

The restore helper refuses a populated PostgreSQL 19 target. The PostgreSQL 19 container mounts the
existing `postgres-data` volume, initializes a temporary sibling directory, restores the archive,
stops its temporary socket-only server, then promotes the restored directory atomically.

```bash
docker compose run --rm --no-deps -T --entrypoint sh postgres -ec \
  'mkdir -p /var/lib/postgresql/19; chown postgres:postgres /var/lib/postgresql/19; exec gosu postgres sh -ec "$1"' \
  _ "$(cat scripts/restore-postgres-19.sh)" <"$backup"

docker compose up -d --wait --wait-timeout 120 postgres
docker compose exec -T postgres psql --username astrolabe --dbname astrolabe \
  --set ON_ERROR_STOP=1 --tuples-only --command \
  "SELECT current_setting('server_version'), count(*) FROM flyway_schema_history;"
```

Check that the reported version starts with `19.`, the Flyway history count is nonzero, and the
representative data expected for this installation is present. Start the application only after
those checks pass.

```bash
docker compose up -d --wait --wait-timeout 180 app
curl -fsS http://127.0.0.1:8086/api/v1/ready
```

Before PostgreSQL 19 accepts application writes, rollback means stopping `app` and `postgres`, then
redeploying the preceding Astrolabe release with its PostgreSQL 18 image pin. The untouched
`/var/lib/postgresql/18/docker` directory becomes the active cluster again. Once the PostgreSQL 19
application accepts writes, that directory is stale; a later rollback requires a new migration or
explicit reconciliation.

## Kubernetes

The local manifests use namespace `astrolabe`. Set the context explicitly for every command. Take
the dump while the PostgreSQL 18 pod still runs, after the application pod has stopped.

```bash
set -euo pipefail
kube_context=orbstack
backup_dir="$HOME/.local/share/astrolabe/backups"
install -d -m 700 "$backup_dir"
backup="$backup_dir/astrolabe-k8s-pg18-$(date -u +%Y%m%dT%H%M%SZ).dump"
umask 077

kubectl --context "$kube_context" -n astrolabe scale deployment/app --replicas=0
kubectl --context "$kube_context" -n astrolabe wait --ignore-not-found=true --for=delete pod \
  --selector=io.kompose.service=app --timeout=120s
kubectl --context "$kube_context" -n astrolabe exec deployment/postgres -- \
  sh -ec 'exec pg_dump --username "$POSTGRES_USER" --format=custom --create "$POSTGRES_DB"' >"$backup"
test -s "$backup"
kubectl --context "$kube_context" -n astrolabe exec -i deployment/postgres -- \
  pg_restore --list <"$backup" >/dev/null
kubectl --context "$kube_context" -n astrolabe scale deployment/postgres --replicas=0
kubectl --context "$kube_context" -n astrolabe wait --ignore-not-found=true --for=delete pod \
  --selector=io.kompose.service=postgres --timeout=120s
```

Create an isolated helper pod with the PostgreSQL 19 image and the existing PVC. Its label does not
match the `postgres` Service, so clients cannot reach the temporary container. Mount the
ReadWriteOnce PVC only after the PostgreSQL 18 pod has terminated.

```bash
kubectl --context "$kube_context" -n astrolabe apply -f - <<'YAML'
apiVersion: v1
kind: Pod
metadata:
  name: astrolabe-postgres-19-restore
  labels:
    app.kubernetes.io/name: astrolabe-postgres-19-restore
spec:
  restartPolicy: Never
  automountServiceAccountToken: false
  securityContext:
    runAsNonRoot: true
    runAsUser: 70
    runAsGroup: 70
    fsGroup: 70
    fsGroupChangePolicy: OnRootMismatch
    seccompProfile:
      type: RuntimeDefault
  containers:
    - name: restore
      image: postgres:19.0-alpine@sha256:5ff02674c0b20dbb699e58729e56619dec69c9f3f691f303b629c0326f552c89
      command: ["sleep", "infinity"]
      env:
        - name: POSTGRES_DB
          value: astrolabe
        - name: POSTGRES_USER
          valueFrom:
            secretKeyRef:
              name: astrolabe-secrets
              key: POSTGRES_USER
        - name: POSTGRES_PASSWORD
          valueFrom:
            secretKeyRef:
              name: astrolabe-secrets
              key: POSTGRES_PASSWORD
      securityContext:
        allowPrivilegeEscalation: false
        capabilities:
          drop: ["ALL"]
      volumeMounts:
        - name: postgres-data
          mountPath: /var/lib/postgresql
  volumes:
    - name: postgres-data
      persistentVolumeClaim:
        claimName: postgres-data
YAML

kubectl --context "$kube_context" -n astrolabe wait \
  --for=condition=Ready pod/astrolabe-postgres-19-restore --timeout=120s
kubectl --context "$kube_context" -n astrolabe exec -i astrolabe-postgres-19-restore -- \
  sh -ec "$(cat scripts/restore-postgres-19.sh)" <"$backup"
kubectl --context "$kube_context" -n astrolabe delete pod astrolabe-postgres-19-restore
```

Apply the PostgreSQL 19 Deployment while the app remains scaled to zero. Verify the database before
starting the application. For the local OrbStack stack, the final `apply-local.sh` call restores the
app replica and applies the complete supported overlay.

```bash
kubectl --context "$kube_context" -n astrolabe apply -f k8s/postgres-deployment.yaml
kubectl --context "$kube_context" -n astrolabe scale deployment/postgres --replicas=1
kubectl --context "$kube_context" -n astrolabe rollout status deployment/postgres --timeout=120s
kubectl --context "$kube_context" -n astrolabe exec deployment/postgres -- \
  sh -ec 'exec psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --set ON_ERROR_STOP=1 --tuples-only \
    --command "SELECT version(), count(*) FROM flyway_schema_history;"'

ASTROLABE_IMAGE_TAG="dev-$(git rev-parse --short=12 HEAD)-$(date +%s)"
docker build -t "astrolabe-app:${ASTROLABE_IMAGE_TAG}" .
./k8s/apply-local.sh "$ASTROLABE_IMAGE_TAG"
kubectl --context "$kube_context" -n astrolabe rollout status deployment/app --timeout=180s
```

Check readiness, sign in, and read representative planning data before reopening normal use. Before
the upgraded application accepts writes, rollback means scaling both Deployments to zero and
redeploying the preceding Astrolabe release's PostgreSQL 18 Deployment and application. The original
PostgreSQL 18 directory remains on the PVC. After PostgreSQL 19 accepts writes, use a deliberate
reverse migration or reconcile the data before returning to PostgreSQL 18.

If the helper pod fails, inspect the restore command's stderr and leave both Deployments scaled to
zero while diagnosing it. The helper cleans up staging after ordinary failures. An abrupt container
exit can leave a `.astrolabe-restore-lock` and a `.restore.*` directory under the PostgreSQL 19
directory. Inspect them and confirm the failed helper and its PostgreSQL process have terminated
before clearing the stale restore lock and staging directory. The PostgreSQL 18 cluster remains
available for rollback.
