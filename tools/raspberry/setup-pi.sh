#!/usr/bin/env bash
# FabStock SII — préparation complète du Raspberry Pi (à lancer une fois, relançable sans risque)
#
#   sudo ./setup-pi.sh                         installe tout, SSH avec mot de passe
#   sudo ./setup-pi.sh --ssh-key "ssh-ed25519 AAAA… moi@pc"   + autorise la clé d'un PC
#   sudo ./setup-pi.sh --keys-only             n'accepte plus que les clés SSH (après les avoir testées)
#
# Ce que fait le script :
#   • pont Bambu → Supabase (install.sh) et sa mise à jour automatique chaque nuit ;
#   • SSH activé au démarrage, clés autorisées pour l'utilisateur ;
#   • mises à jour de sécurité automatiques (unattended-upgrades) ;
#   • redémarrage automatique : le Pi redémarre seul s'il se bloque ;
#   • synchronisation de l'heure (indispensable pour HTTPS et MQTT chiffré).
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
SSH_DROPIN=/etc/ssh/sshd_config.d/10-fabstock-cles-uniquement.conf

# Utilisateur à qui ouvrir l'accès SSH : celui qui a lancé sudo (lgbra), pas root
target_user() { echo "${SUDO_USER:-$(stat -c %U "$HERE")}"; }

# Ajoute une clé publique à authorized_keys sans doublon. Usage : add_key <fichier authorized_keys> <clé>
add_key() {
  local file=$1 key=$2
  if [[ ! $key =~ ^(ssh-(ed25519|rsa)|ecdsa-sha2-nistp(256|384|521)|sk-ssh-ed25519@openssh\.com)\ [A-Za-z0-9+/=]+ ]]; then
    echo "❌ Clé SSH invalide (elle doit commencer par ssh-ed25519, ssh-rsa ou ecdsa-…)" >&2
    return 1
  fi
  local body; body="$(awk '{print $2}' <<<"$key")"
  if [[ -f $file ]] && grep -qF -- "$body" "$file"; then
    echo "   ↳ clé déjà autorisée"
    return 0
  fi
  echo "$key" >>"$file"
  echo "   ↳ clé ajoutée"
}

# Nombre de clés valides dans authorized_keys (0 si absent)
count_keys() {
  local n=0
  [[ -f $1 ]] && n="$(grep -cE '^(ssh-|ecdsa-|sk-)' "$1" || true)"
  echo "${n:-0}"
}

main() {
  local args="$*" keys=() keys_only=0
  while [[ $# -gt 0 ]]; do
    case $1 in
      --ssh-key) keys+=("${2:?--ssh-key attend une clé publique entre guillemets}"); shift 2 ;;
      --ssh-key-file) keys+=("$(cat "${2:?--ssh-key-file attend un fichier}")"); shift 2 ;;
      --keys-only) keys_only=1; shift ;;
      -h|--help) sed -n '2,15p' "$0"; exit 0 ;;
      *) echo "❌ Option inconnue : $1 (voir --help)" >&2; exit 1 ;;
    esac
  done
  if [[ $EUID -ne 0 ]]; then
    echo "❌ À lancer avec sudo : sudo $0 $args" >&2; exit 1
  fi

  local user home
  user="$(target_user)"
  home="$(getent passwd "$user" | cut -d: -f6)"

  echo "════ 1/6 Paquets système"
  apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq git openssh-server unattended-upgrades >/dev/null

  echo "════ 2/6 Pont Bambu → Supabase et mise à jour nocturne"
  "$HERE/install.sh"

  echo "════ 3/6 Accès SSH"
  systemctl enable --now ssh >/dev/null
  local ak="$home/.ssh/authorized_keys"
  install -d -m 700 -o "$user" -g "$user" "$home/.ssh"
  for k in "${keys[@]}"; do
    echo " • clé « ${k:0:30}… »"
    add_key "$ak" "$k"
  done
  [[ -f $ak ]] && chown "$user:$user" "$ak" && chmod 600 "$ak"

  if [[ $keys_only == 1 ]]; then
    if [[ $(count_keys "$ak") -eq 0 ]]; then
      echo "❌ --keys-only refusé : aucune clé autorisée pour $user, tu ne pourrais plus te connecter." >&2
      echo "   Ajoute d'abord une clé (--ssh-key ou ssh-copy-id depuis le PC) et teste-la." >&2
      exit 1
    fi
    printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\n' >"$SSH_DROPIN"
    echo " • connexions par mot de passe désactivées (clés uniquement)"
  fi
  sshd -t && systemctl reload ssh
  echo " • $(count_keys "$ak") clé(s) autorisée(s) pour $user ; mot de passe $([[ -f $SSH_DROPIN ]] && echo refusé || echo accepté)"

  echo "════ 4/6 Mises à jour de sécurité automatiques"
  cat >/etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
  systemctl enable --now unattended-upgrades >/dev/null 2>&1 || true

  echo "════ 5/6 Redémarrage automatique et heure"
  if [[ -e /dev/watchdog ]]; then
    install -d /etc/systemd/system.conf.d
    printf '[Manager]\nRuntimeWatchdogSec=15s\nRebootWatchdogSec=2min\n' >/etc/systemd/system.conf.d/10-fabstock-watchdog.conf
    systemctl daemon-reexec
    echo " • redémarrage automatique si le système se bloque plus de 15 s"
  else
    echo " • pas de redémarrage automatique possible : watchdog matériel absent (ignoré)"
  fi
  timedatectl set-ntp true 2>/dev/null || true
  echo " • synchronisation de l'heure : $(timedatectl show -p NTPSynchronized --value 2>/dev/null || echo '?')"

  echo "════ 6/6 Bilan"
  local ip; ip="$(hostname -I | awk '{print $1}')"
  echo " • Pont        : $(systemctl is-active fabstock-bridge || true)"
  echo " • Mise à jour : prochaine le $(systemctl show fabstock-update.timer -p NextElapseUSecRealtime --value 2>/dev/null || echo '?')"
  echo " • SSH         : $(systemctl is-active ssh || true)  →  depuis un PC du FabLab : ssh $user@$ip"
  cat <<EOF

Le Pi est autonome : il redémarre le pont tout seul (coupure, plantage, reboot),
se met à jour chaque nuit depuis GitHub et applique les correctifs de sécurité.

Étapes conseillées :
  1. Depuis le PC : ssh-copy-id $user@$ip   (ou relancer ce script avec --ssh-key "…")
  2. Vérifier que « ssh $user@$ip » entre sans mot de passe
  3. Puis : sudo $0 --keys-only
  4. Demander à l'admin réseau une IP fixe pour ce Pi ($ip)
EOF
  if grep -q "A_REMPLIR" /etc/fabstock-bridge.env 2>/dev/null; then
    echo "  ✋ Configuration du pont à compléter : sudo nano /etc/fabstock-bridge.env"
  fi
}

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then
  main "$@"
fi
