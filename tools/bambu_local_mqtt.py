#!/usr/bin/env python3
"""
FabStock SII — Connexion Bambu MQTT Local (Option A) — Multi-imprimantes
Prérequis : pip install paho-mqtt

Aucun compte Bambu nécessaire — connexion directe à chaque imprimante sur le réseau local.
Chaque imprimante est son propre broker MQTT : un client par machine.

Credentials dans tools/.env.bambu (non versionné — ne jamais mettre les vraies valeurs ici) :
    BAMBU_SERIAL_1=00M00A000000001
    BAMBU_NAME_1=Bambu A1 (FabLab)
    BAMBU_IP_1=192.168.1.101
    BAMBU_ACCESS_CODE_1=12345678

    BAMBU_SERIAL_2=00M00A000000002
    BAMBU_NAME_2=Bambu X1C (FabLab)
    BAMBU_IP_2=192.168.1.102
    BAMBU_ACCESS_CODE_2=87654321

    # Rétrocompatibilité (1 seule imprimante) :
    BAMBU_SERIAL=...
    BAMBU_IP=...
    BAMBU_ACCESS_CODE=...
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

MQTT_PORT = 8883

GCODE_STATE_LABELS = {
    "IDLE":    "🟢 Libre",
    "FINISH":  "🟢 Libre (dernière impression terminée)",
    "RUNNING": "🔵 En impression",
    "PAUSED":  "🟡 En pause",
    "FAILED":  "🔴 Erreur / Échec",
    "PREPARE": "⏳ Préparation",
    "SLICING": "⏳ Découpage en cours",
}

AVAILABLE_STATES = {"IDLE", "FINISH"}

_printer_states: dict = {}  # serial → dernière print_data reçue
_lock = threading.Lock()


def _load_printers() -> list:
    """Lit BAMBU_SERIAL_N / NAME_N / IP_N / ACCESS_CODE_N depuis l'environnement."""
    printers = []
    n = 1
    while True:
        serial = os.environ.get(f"BAMBU_SERIAL_{n}")
        ip     = os.environ.get(f"BAMBU_IP_{n}")
        code   = os.environ.get(f"BAMBU_ACCESS_CODE_{n}")
        if not serial or not ip or not code:
            break
        name = os.environ.get(f"BAMBU_NAME_{n}", serial)
        printers.append({"serial": serial, "ip": ip, "code": code, "name": name})
        n += 1

    # Rétrocompatibilité : variables sans suffixe
    if not printers:
        serial = os.environ.get("BAMBU_SERIAL", "")
        ip     = os.environ.get("BAMBU_IP", "")
        code   = os.environ.get("BAMBU_ACCESS_CODE", "")
        if serial and ip and code:
            printers.append({"serial": serial, "ip": ip, "code": code, "name": serial})

    return printers


def _request_status(client, serial: str):
    """Envoie une demande pushall à l'imprimante."""
    client.publish(
        f"device/{serial}/request",
        json.dumps({"pushing": {"sequence_id": "0", "command": "pushall"}}),
        qos=1
    )


def _start_polling(client, serial: str, interval: int = 30):
    """Redemande le statut toutes les `interval` secondes."""
    def poll():
        while True:
            threading.Event().wait(interval)
            _request_status(client, serial)
    threading.Thread(target=poll, daemon=True).start()


def _print_dashboard(name: str, serial: str, print_data: dict):
    """Affiche l'état d'une imprimante."""
    state_raw = print_data.get("gcode_state", "")
    if not state_raw:
        return

    now   = datetime.now().strftime("%H:%M:%S")
    label = GCODE_STATE_LABELS.get(state_raw, f"❓ {state_raw}")

    print(f"\n{'═' * 54}")
    print(f"  {name}  ({serial})")
    print(f"  {label}")
    print(f"  Mis à jour : {now}")
    print(f"{'─' * 54}")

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
        print(f"{'─' * 54}")

    nozzle = print_data.get("nozzle_temper", 0)
    bed    = print_data.get("bed_temper", 0)
    if nozzle or bed:
        print(f"  Buse : {nozzle:.0f}°C   Plateau : {bed:.0f}°C")

    if print_data.get("print_error", 0):
        print(f"  ⚠️  Erreur : {print_data['print_error']}")

    print(f"{'═' * 54}")


def _make_callbacks(printer: dict):
    """Crée les callbacks MQTT pour une imprimante donnée (closure)."""
    serial = printer["serial"]
    name   = printer["name"]
    ip     = printer["ip"]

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
            print(f"✅ [{name}] Connecté ({ip})")
            topic = f"device/{serial}/report"
            client.subscribe(topic, qos=0)
            print(f"📡 [{name}] Abonné : {topic}")
            _request_status(client, serial)
            _start_polling(client, serial, interval=30)
        else:
            print(f"❌ [{name}] Échec connexion (code {rc}) : {codes.get(rc, 'Inconnu')}\n"
                  f"   → Vérifiez l'IP ({ip}) et le code d'accès sur l'écran de l'imprimante.")

    def on_disconnect(client, userdata, flags, rc=0, properties=None):
        if rc != 0:
            print(f"⚠️  [{name}] Déconnexion inattendue (code {rc}) — imprimante allumée ?")

    def on_message(client, userdata, msg):
        try:
            payload = json.loads(msg.payload.decode("utf-8"))
        except json.JSONDecodeError:
            return
        print_data = payload.get("print", {})
        if not print_data or not print_data.get("gcode_state"):
            return
        with _lock:
            _printer_states[serial] = print_data
        _print_dashboard(name, serial, print_data)

    return on_connect, on_disconnect, on_message


def _connect_printer(printer: dict):
    """Crée et connecte un client MQTT pour une imprimante. Retourne None si hors réseau."""
    serial = printer["serial"]
    ip     = printer["ip"]
    code   = printer["code"]
    name   = printer["name"]

    try:
        client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2,
                             client_id=f"fabstock_{serial}",
                             protocol=mqtt.MQTTv311)
    except AttributeError:
        client = mqtt.Client(client_id=f"fabstock_{serial}",
                             protocol=mqtt.MQTTv311)

    # Authentification locale : username = bblp, password = code d'accès
    client.username_pw_set(username="bblp", password=code)

    # TLS sans vérification (certificat auto-signé Bambu)
    tls_ctx = ssl.create_default_context()
    tls_ctx.check_hostname = False
    tls_ctx.verify_mode    = ssl.CERT_NONE
    client.tls_set_context(tls_ctx)

    on_connect, on_disconnect, on_message = _make_callbacks(printer)
    client.on_connect    = on_connect
    client.on_disconnect = on_disconnect
    client.on_message    = on_message

    print(f"🔌 [{name}] Connexion à {ip}:{MQTT_PORT}...")
    try:
        client.connect(ip, MQTT_PORT, keepalive=60)
    except OSError as e:
        print(f"❌ [{name}] Impossible de joindre {ip} : {e}")
        return None

    return client


def main():
    printers = _load_printers()

    if not printers:
        raise SystemExit(
            "❌ Aucune imprimante trouvée dans .env.bambu.\n"
            "   Ajoutez BAMBU_SERIAL_1, BAMBU_IP_1, BAMBU_ACCESS_CODE_1\n"
            "   (ou BAMBU_SERIAL, BAMBU_IP, BAMBU_ACCESS_CODE pour une seule imprimante)\n"
            "   → Récupérer ces infos sur l'écran de l'imprimante : Paramètres → Réseau"
        )

    print("═" * 54)
    print("  FabStock SII — MQTT Local Bambu")
    print(f"  {len(printers)} imprimante(s) configurée(s)")
    for p in printers:
        print(f"  • {p['name']}  ({p['ip']})")
    print("═" * 54 + "\n")

    clients = []
    for printer in printers:
        client = _connect_printer(printer)
        if client:
            # Chaque imprimante tourne dans son propre thread (broker distinct)
            t = threading.Thread(target=client.loop_forever, daemon=True)
            t.start()
            clients.append(client)

    if not clients:
        raise SystemExit("❌ Aucune imprimante joignable. Vérifiez le réseau.")

    print(f"\n⏳ En attente des données... "
          f"({len(clients)}/{len(printers)} connectée(s)) — Ctrl+C pour quitter\n")
    try:
        threading.Event().wait()  # Bloc jusqu'à Ctrl+C
    except KeyboardInterrupt:
        print("\n👋 Arrêt du script.")
        for c in clients:
            c.disconnect()


if __name__ == "__main__":
    main()
