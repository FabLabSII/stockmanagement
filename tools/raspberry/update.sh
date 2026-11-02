#!/usr/bin/env bash
# FabStock SII — mise à jour automatique du pont (lancée chaque nuit par fabstock-update.timer)
# Récupère la dernière version du dépôt ; réinstalle le pont seulement si quelque chose a changé.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/../.." && pwd)"
INSTALL="${FABSTOCK_INSTALL:-$REPO/tools/raspberry/install.sh}"
OWNER="$(stat -c %U "$REPO")"

# git s'exécute avec le propriétaire du dépôt (évite les fichiers appartenant à root dans le clone)
as_owner() {
  if [[ $EUID -eq 0 && $OWNER != root ]]; then runuser -u "$OWNER" -- "$@"; else "$@"; fi
}

before="$(as_owner git -C "$REPO" rev-parse HEAD)"
if ! as_owner git -C "$REPO" pull --ff-only -q; then
  echo "❌ git pull impossible (pas d'internet, ou fichiers modifiés à la main dans $REPO)" >&2
  exit 1
fi
after="$(as_owner git -C "$REPO" rev-parse HEAD)"

if [[ $before == "$after" ]]; then
  echo "✅ Déjà à jour (${after:0:7})"
  exit 0
fi
echo "⬆️  Mise à jour ${before:0:7} → ${after:0:7}"
as_owner git -C "$REPO" log --oneline "$before..$after" | sed 's/^/   /'
"$INSTALL"
