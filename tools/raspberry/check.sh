#!/usr/bin/env bash
# FabStock SII — diagnostic du pont : réseau, imprimantes, Supabase (lit /etc/fabstock-bridge.env)
set -euo pipefail
ENV_FILE=/etc/fabstock-bridge.env
if [[ ! -r $ENV_FILE ]]; then echo "❌ $ENV_FILE illisible — lancer avec sudo" >&2; exit 1; fi
echo "── Système"
echo "   IP du Pi      : $(hostname -I | xargs)"
echo "   Heure synchro : $(timedatectl show -p NTPSynchronized --value 2>/dev/null || echo '?')"
echo "   Service       : $(systemctl is-active fabstock-bridge 2>/dev/null || true)"
exec python3 /opt/fabstock-bridge/bambu_bridge.py --check --env "$ENV_FILE"
