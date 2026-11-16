#!/usr/bin/env bash
# FabStock SII — installation du pont Bambu Lab sur Raspberry Pi (Debian / Raspberry Pi OS)
# Usage : sudo ./install.sh        (relançable sans risque pour mettre à jour)
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
APP_DIR=/opt/fabstock-bridge
ENV_FILE=/etc/fabstock-bridge.env
UNIT=fabstock-bridge.service

if [[ $EUID -ne 0 ]]; then
  echo "❌ À lancer avec sudo : sudo $0" >&2
  exit 1
fi

echo "📦 Dépendances (paquets Debian, pas de pip)…"
PKGS=(python3 python3-paho-mqtt python3-requests)
if dpkg -s "${PKGS[@]}" >/dev/null 2>&1; then
  # Déjà installées : pas d'accès aux dépôts Debian (la mise à jour nocturne n'en dépend pas ;
  # les mises à jour de sécurité passent par unattended-upgrades)
  echo "   ↳ déjà installées"
else
  if ! apt-get update -qq; then
    echo "⚠️  apt-get update impossible (réseau ou dépôts Debian injoignables) : essai avec la liste actuelle" >&2
  fi
  apt-get install -y -qq "${PKGS[@]}" >/dev/null
fi
if ! command -v ffmpeg >/dev/null; then
  # Volontairement non installé ici (paquet volumineux) : à installer à la main si l'on veut la photo
  echo "ℹ️  ffmpeg absent : pas de photo de fin d'impression. Pour l'activer : sudo apt install ffmpeg"
fi

echo "📁 Script → $APP_DIR"
install -d -m 755 "$APP_DIR"
install -m 644 "$HERE/bambu_bridge.py" "$APP_DIR/bambu_bridge.py"

if [[ ! -f $ENV_FILE ]]; then
  echo "📝 Configuration à compléter → $ENV_FILE"
  install -m 600 "$HERE/fabstock-bridge.env.example" "$ENV_FILE"
  FRESH_CONFIG=1
else
  echo "📝 Configuration existante conservée ($ENV_FILE)"
  FRESH_CONFIG=0
  # Mise à jour : ajoute les réglages apparus depuis (notifications), sans toucher aux valeurs existantes
  if ! grep -q '^EMAILJS_SERVICE_ID=' "$ENV_FILE"; then
    echo "📝 Ajout des réglages de notification (vides : à remplir pour les activer)"
    { echo; sed -n '/^# Notifications/,/^#NOTIFY_RESERVER/p' "$HERE/fabstock-bridge.env.example"; } >> "$ENV_FILE"
  fi
fi

echo "📝 Journaux limités à 50 Mo (préserve la carte microSD)"
install -d /etc/systemd/journald.conf.d
cat > /etc/systemd/journald.conf.d/fabstock.conf <<'EOF'
[Journal]
SystemMaxUse=50M
EOF
systemctl restart systemd-journald

echo "⚙️  Service systemd"
install -m 644 "$HERE/$UNIT" "/etc/systemd/system/$UNIT"

echo "🔄 Mise à jour automatique chaque nuit (fabstock-update.timer)"
REPO="$(cd "$HERE/../.." && pwd)"
sed "s#@REPO@#$REPO#" "$HERE/fabstock-update.service" > /etc/systemd/system/fabstock-update.service
install -m 644 "$HERE/fabstock-update.timer" /etc/systemd/system/fabstock-update.timer
chmod +x "$HERE/update.sh" "$HERE/check.sh" "$HERE/install.sh"

systemctl daemon-reload
systemctl enable "$UNIT" >/dev/null
systemctl enable --now fabstock-update.timer >/dev/null

if [[ $FRESH_CONFIG == 1 ]] || grep -q "A_REMPLIR" "$ENV_FILE"; then
  cat <<EOF

✋ Il reste à remplir la configuration :
     sudo nano $ENV_FILE
   puis vérifier et démarrer :
     sudo $HERE/check.sh
     sudo systemctl restart $UNIT
EOF
else
  systemctl restart "$UNIT"
  echo "✅ Pont (re)démarré. Suivre les journaux : journalctl -u $UNIT -f"
fi
