#!/bin/sh
# Run before the first Docker pull on a disposable GitHub-hosted runner.
set -eu

if [ "${GITHUB_ACTIONS:-}" != true ] || [ "${RUNNER_ENVIRONMENT:-}" != github-hosted ]; then
  echo 'The Docker mirror is configured only on GitHub-hosted runners.'
  exit 0
fi

mirror=https://mirror.gcr.io
daemon_config=/etc/docker/daemon.json
updated_config=$(mktemp)
trap 'rm -f "$updated_config"' EXIT

if sudo test -f "$daemon_config"; then
  existing_config=$(sudo cat "$daemon_config")
else
  existing_config='{}'
fi

printf '%s\n' "$existing_config" | jq --arg mirror "$mirror" \
  '.["registry-mirrors"] = ([$mirror] + ((.["registry-mirrors"] // []) | map(select(rtrimstr("/") != $mirror))))' \
  > "$updated_config"

sudo dockerd --validate --config-file "$updated_config"
sudo install -D -m 0600 "$updated_config" "$daemon_config"
sudo systemctl restart docker
if ! docker info --format '{{json .RegistryConfig.Mirrors}}' |
  jq -e --arg mirror "$mirror" '(.[0] // "" | rtrimstr("/")) == $mirror' >/dev/null; then
  echo "Docker did not report $mirror as its first mirror after restart." >&2
  exit 1
fi
echo "Docker Hub mirror active: $mirror"
{
  printf 'ASTROLABE_CI_DOCKER_HUB_PREFIX=%s/\n' "${mirror#https://}"
  printf 'TESTCONTAINERS_HUB_IMAGE_NAME_PREFIX=%s/\n' "${mirror#https://}"
} >> "$GITHUB_ENV"
