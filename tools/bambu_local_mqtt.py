#!/usr/bin/env python3
"""
FabStock SII — Connexion Bambu MQTT Local (Option A)
Prérequis : pip install paho-mqtt

Aucun compte Bambu nécessaire — connexion directe à l'imprimante sur le réseau local.

Credentials dans tools/.env.bambu :
    BAMBU_SERIAL=00M09D540901302
    BAMBU_IP=192.168.1.XX         ← Paramètres → Réseau → Adresse IP
    BAMBU_ACCESS_CODE=XXXXXXXX    ← Paramètres → Réseau → Code d'accès (8 car.)
"""

import json
import ssl
import os
import threading
import paho.mqtt.client as mqtt
from datetime import datetime, timedelta
from pathlib import Path

# Chargement automatique de .env.bambu (même dossier que ce script)
_env_file = Path(__file__).parent / ".env.bambu"
if _env_file.exists():
    for _line in _env_file.read_text().splitlines():
        _line = _line.strip()
        if _line and not _line.startswith("#") and "=" in _line:
            _k, _v = _line.split("=", 1)
            os.environ.setdefault(_k.strip(), _v.strip())

# ─── CONFIG ────────────────────────────────────────────────────────────────────
PRINTER_SERIAL  = os.environ.get("BAMBU_SERIAL", "")
PRINTER_IP      = os.environ.get("BAMBU_IP", "")
ACCESS_CODE     = os.environ.get("BAMBU_ACCESS_CODE", "")
MQTT_PORT       = 8883
# ────────────────────────────────────────────────────────────────────────────────

GCODE_STATE_LABELS = {
    "IDLE":    "🟢 Libre",
    "FINISH":  "🟢 Libre (dernière impression terminée)",
    "RUNNING": "🔵 En impression",
    "PAUSED":  "🟡 En pause",
    "FAILED":  "🔴 Erreur / Échec",
    "PREPARE": "⏳ Préparation",
    "SLICING": "⏳ Découpage en cours",
}

# États considérés comme "disponible" pour FabStock
AVAILABLE_STATES = {"IDLE", "FINISH"}


def request_status(client):
    """Demande un snapshot complet de l'état de l'imprimante."""
    client.publish(
        f"device/{PRINTER_SERIAL}/request",
        json.dumps({"pushing": {"sequence_id": "0", "command": "pushall"}}),
        qos=1
    )

def start_polling(client, interval=30):
    """Redemande le statut toutes les `interval` secondes."""
    def poll():
        while True:
            threading.Event().wait(interval)
            request_status(client)
    t = threading.Thread(target=poll, daemon=True)
    t.start()

def on_connect(client, userdata, flags, rc, properties=None):
    codes = {
        0: "Connexion réussie",
        1: "Version MQTT incorrecte",
        2: "Identifiant refusé",
        3: "Serveur indisponible",
        4: "Mauvais code d'accès",
        5: "Non autorisé",
    }
    if rc == 0:
        print(f"✅ Connecté à l'imprimante ({PRINTER_IP})")
        topic = f"device/{PRINTER_SERIAL}/report"
        client.subscribe(topic, qos=0)
        print(f"📡 Abonné : {topic}\n{'─' * 50}")
        request_status(client)
        start_polling(client, interval=30)
    else:
        raise SystemExit(f"❌ Échec connexion (code {rc}) : {codes.get(rc, 'Inconnu')}\n"
                         "→ Vérifiez l'IP et le code d'accès sur l'écran de l'imprimante.")


def on_disconnect(client, userdata, flags, rc=0, properties=None):
    if rc != 0:
        print(f"⚠️  Déconnexion inattendue (code {rc}) — l'imprimante est-elle allumée ?")


def print_dashboard(print_data: dict):
    """Affiche un tableau de bord clair de l'état de l'imprimante."""
    state_raw = print_data.get("gcode_state", "")
    if not state_raw:
        return

    now   = datetime.now().strftime("%H:%M:%S")
    label = GCODE_STATE_LABELS.get(state_raw, f"❓ {state_raw}")

    print(f"\n{'═' * 50}")
    print(f"  {label}")
    print(f"  Mis à jour : {now}")
    print(f"{'─' * 50}")

    if state_raw == "RUNNING":
        percent   = print_data.get("mc_percent", 0)
        remaining = print_data.get("mc_remaining_time", 0)
        eta       = datetime.now() + timedelta(minutes=remaining)
        layer     = print_data.get("layer_num", "?")
        total_lay = print_data.get("total_layer_num", "?")
        bar_len   = 30
        filled    = int(bar_len * percent / 100)
        bar       = "█" * filled + "░" * (bar_len - filled)
        print(f"  [{bar}] {percent}%")
        print(f"  Couche       : {layer} / {total_lay}")
        print(f"  Fin estimée  : ~{remaining} min (vers {eta.strftime('%H:%M')})")
        print(f"{'─' * 50}")

    nozzle = print_data.get("nozzle_temper", 0)
    bed    = print_data.get("bed_temper", 0)
    if nozzle or bed:
        print(f"  Buse : {nozzle:.0f}°C   Plateau : {bed:.0f}°C")

    if print_data.get("print_error", 0):
        print(f"  ⚠️  Erreur : {print_data['print_error']}")

    print(f"{'═' * 50}")

    # Décommenter pour voir le payload complet :
    # print(f"  JSON brut : {json.dumps(print_data, indent=2)}")


def on_message(client, userdata, msg):
    try:
        payload = json.loads(msg.payload.decode("utf-8"))
    except json.JSONDecodeError:
        return

    print_data = payload.get("print", {})
    if not print_data or not print_data.get("gcode_state"):
        return

    print_dashboard(print_data)


def main():
    print("═" * 50)
    print("  FabStock SII — MQTT Local Bambu")
    print(f"  Imprimante : {PRINTER_SERIAL}")
    print(f"  IP locale  : {PRINTER_IP}")
    print("═" * 50)

    if not PRINTER_IP or not ACCESS_CODE or not PRINTER_SERIAL:
        raise SystemExit(
            "❌ Variables manquantes dans .env.bambu :\n"
            "   BAMBU_IP=192.168.x.x\n"
            "   BAMBU_ACCESS_CODE=XXXXXXXX\n"
            "   BAMBU_SERIAL=XXXXXXXXXXXX\n"
            "→ Récupérer ces infos sur l'écran de l'imprimante : Paramètres → Réseau"
        )

    try:
        client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2,
                             client_id=f"fabstock_{PRINTER_SERIAL}",
                             protocol=mqtt.MQTTv311)
    except AttributeError:
        client = mqtt.Client(client_id=f"fabstock_{PRINTER_SERIAL}",
                             protocol=mqtt.MQTTv311)

    # Authentification locale : username = bblp, password = code d'accès
    client.username_pw_set(username="bblp", password=ACCESS_CODE)

    # TLS sans vérification (cert auto-signé Bambu)
    tls_ctx = ssl.create_default_context()
    tls_ctx.check_hostname = False
    tls_ctx.verify_mode    = ssl.CERT_NONE
    client.tls_set_context(tls_ctx)

    client.on_connect    = on_connect
    client.on_disconnect = on_disconnect
    client.on_message    = on_message

    print(f"\n🔌 Connexion à {PRINTER_IP}:{MQTT_PORT}...")
    try:
        client.connect(PRINTER_IP, MQTT_PORT, keepalive=60)
    except OSError as e:
        raise SystemExit(f"❌ Impossible de joindre l'imprimante : {e}\n"
                         "→ Vérifiez que l'imprimante est allumée et sur le même réseau.")

    print("⏳ En attente des données... (Ctrl+C pour quitter)\n")
    try:
        client.loop_forever()
    except KeyboardInterrupt:
        print("\n👋 Arrêt du script.")
        client.disconnect()


if __name__ == "__main__":
    main()
