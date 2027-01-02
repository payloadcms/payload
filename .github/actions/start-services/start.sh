#!/usr/bin/env bash
set -euo pipefail

start_services() {
  local profiles=() attempt delay
  if [[ "$STORAGE" == true ]]; then profiles+=(--profile storage); fi
  if [[ "$REDIS" == true ]]; then profiles+=(--profile redis); fi
  case "$DATABASE" in
    mongodb|mongodb-uuid|cosmosdb|documentdb|firestore) profiles+=(--profile mongodb) ;;
    mongodb-atlas) profiles+=(--profile mongodb-atlas) ;;
    postgres*) profiles+=(--profile postgres) ;;
  esac
  if (( ${#profiles[@]} == 0 )); then return; fi

  # Stagger retries when many runners hit the registry at once.
  local compose=(docker compose -f test/docker-compose.yml "${profiles[@]}")
  for attempt in 1 2 3 4 5; do
    if "${compose[@]}" pull; then break; fi
    delay=$((attempt * 10 + RANDOM % 10))
    echo "Pull attempt $attempt failed, retrying in ${delay}s..."
    sleep "$delay"
  done
  "${compose[@]}" up -d --wait
}

if [[ "$INSTALL_DEPENDENCIES" == true ]]; then
  start_services &
  services=$!
  install_status=0
  pnpm install || install_status=$?
  wait "$services"
  exit "$install_status"
else
  start_services
fi
