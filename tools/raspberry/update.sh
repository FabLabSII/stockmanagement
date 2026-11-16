#!/usr/bin/env bash
# FabStock SII — mise à jour automatique du pont (lancée chaque nuit par fabstock-update.timer)
# Récupère la dernière version du dépôt ; réinstalle le pont seulement si quelque chose a changé.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/../.." && pwd)"
INSTALL="${FABSTOCK_INSTALL:-$REPO/tools/raspberry/install.sh}"
APP_DIR="${FABSTOCK_APP_DIR:-/opt/fabstock-bridge}"
OWNER="$(stat -c %U "$REPO")"

# git s'exécute avec le propriétaire du dépôt (évite les fichiers appartenant à root dans le clone)
as_owner() {
  if [[ $EUID -eq 0 && $OWNER != root ]]; then runuser -u "$OWNER" -- "$@"; else "$@"; fi
}

main() {
  local before after out changed
  before="$(as_owner git -C "$REPO" rev-parse HEAD)"
  if ! out="$(as_owner git -C "$REPO" pull --ff-only 2>&1)"; then
    echo "❌ git pull impossible (réseau, jeton GitHub expiré, ou fichiers modifiés à la main dans $REPO) :" >&2
    sed 's/^/   /' <<<"$out" >&2
    changed="$(as_owner git -C "$REPO" status --porcelain --untracked-files=no)"
    if [[ -n $changed ]]; then
      echo "   Fichiers modifiés à la main (annuler : git -C $REPO checkout -- <fichier>) :" >&2
      sed 's/^/     /' <<<"$changed" >&2
    fi
    exit 1
  fi
  after="$(as_owner git -C "$REPO" rev-parse HEAD)"

  if [[ $before == "$after" ]]; then
    # Installation précédente interrompue : le code est à jour mais pas le pont installé
    if cmp -s "$REPO/tools/raspberry/bambu_bridge.py" "$APP_DIR/bambu_bridge.py"; then
      echo "✅ Déjà à jour (${after:0:7})"
      exit 0
    fi
    echo "⚠️  Pont installé différent du dépôt (installation précédente interrompue ?) : réinstallation (${after:0:7})"
  else
    echo "⬆️  Mise à jour ${before:0:7} → ${after:0:7}"
    as_owner git -C "$REPO" log --oneline "$before..$after" | sed 's/^/   /'
  fi
  "$INSTALL"
}

# Tout le script est lu avant d'être exécuté : git pull peut remplacer ce fichier sans risque
main "$@"; exit $?
