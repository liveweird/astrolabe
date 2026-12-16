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
  '.["registry-mirrors"] = ([$mirror] + ((.["registry-mirrors"] // []) | map(select(. != $mirror))))' \
  > "$updated_config"

sudo dockerd --validate --config-file "$updated_config"
sudo install -D -m 0600 "$updated_config" "$daemon_config"
sudo systemctl restart docker
docker info --format '{{json .RegistryConfig.Mirrors}}' | jq -e --arg mirror "$mirror" '.[0] == $mirror' >/dev/null
