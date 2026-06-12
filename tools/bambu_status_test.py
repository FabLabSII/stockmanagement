#!/usr/bin/env python3
"""
FabStock SII — Test de connexion Bambu Cloud (Option B)
Prérequis : pip install paho-mqtt requests

Usage :
    python bambu_status_test.py

Informations requises :
    - Compte Bambu Lab (email + mot de passe — NE FONCTIONNE PAS avec Google/Apple OAuth)
    - Numéro de série de l'imprimante (écran imprimante → Paramètres → Infos)
    - Région : "us" pour Europe/Monde, "cn" pour Chine
"""

import json
import ssl
import time
import base64
import requests
import paho.mqtt.client as mqtt
from datetime import datetime, timedelta

# ─── CONFIG ────────────────────────────────────────────────────────────────────
BAMBU_EMAIL    = "votre@email.com"
BAMBU_PASSWORD = "votre_mot_de_passe"
PRINTER_SERIAL = "XXXXXXXXXXXX"   # ex: 01P00A000000000  (sur l'écran de l'imprimante)
REGION         = "us"             # "us" = Europe/Monde | "cn" = Chine
# ────────────────────────────────────────────────────────────────────────────────

AUTH_URL  = "https://bambulab.com/api/sign-in/form"
MQTT_HOST = f"{REGION}.mqtt.bambulab.com"
MQTT_PORT = 8883

GCODE_STATE_LABELS = {
    "IDLE":    "🟢 Libre",
    "RUNNING": "🔵 En impression",
    "PAUSED":  "🟡 En pause",
    "FINISH":  "✅ Terminée",
    "FAILED":  "🔴 Erreur",
    "PREPARE": "⏳ Préparation",
}


def authenticate() -> tuple[str, str]:
    """Authentification Bambu Cloud → retourne (access_token, user_id)."""
    print("🔐 Authentification en cours...")
    try:
        resp = requests.post(AUTH_URL, json={
            "account":  BAMBU_EMAIL,
            "password": BAMBU_PASSWORD,
            "apiError": ""
        }, timeout=10)
        resp.raise_for_status()
    except requests.HTTPError as e:
        raise SystemExit(f"❌ Erreur HTTP auth : {e}\n"
                         "→ Vérifiez email/mot de passe. Les comptes Google/Apple ne fonctionnent pas ici.")

    data = resp.json()
    token = data.get("accessToken")
    if not token:
        raise SystemExit(f"❌ Token absent dans la réponse : {data}")

    # Décoder le user_id depuis le JWT (payload base64)
    try:
        payload_b64 = token.split(".")[1]
        payload_b64 += "=" * (4 - len(payload_b64) % 4)
        decoded = json.loads(base64.b64decode(payload_b64))
        user_id = decoded.get("preferred_username") or decoded.get("sub", "unknown")
    except Exception:
        user_id = "unknown"

    print(f"✅ Authentifié — utilisateur : {user_id}")
    return token, user_id


def on_connect(client, userdata, flags, rc):
    codes = {
        0: "Connexion réussie",
        1: "Version MQTT incorrecte",
        2: "Identifiant refusé",
        3: "Serveur indisponible",
        4: "Mauvais identifiants (email/mot de passe)",
        5: "Non autorisé",
    }
    if rc == 0:
        print(f"✅ MQTT connecté à {MQTT_HOST}")
        topic = f"device/{PRINTER_SERIAL}/report"
        client.subscribe(topic, qos=0)
        print(f"📡 Abonné au topic : {topic}\n{'─' * 50}")

        # Demande de statut immédiat (pushall)
        client.publish(
            f"device/{PRINTER_SERIAL}/request",
            json.dumps({"pushing": {"sequence_id": "0", "command": "pushall"}}),
            qos=1
        )
    else:
        raise SystemExit(f"❌ Échec MQTT (code {rc}) : {codes.get(rc, 'Inconnu')}")


def on_disconnect(client, userdata, rc):
    if rc != 0:
        print(f"⚠️  Déconnexion inattendue (code {rc}) — tentative de reconnexion...")


def on_message(client, userdata, msg):
    try:
        payload = json.loads(msg.payload.decode("utf-8"))
    except json.JSONDecodeError:
        return

    print_data = payload.get("print", {})
    if not print_data:
        return

    now = datetime.now().strftime("%H:%M:%S")
    state_raw = print_data.get("gcode_state", "")
    state_label = GCODE_STATE_LABELS.get(state_raw, f"❓ {state_raw}")

    print(f"\n[{now}] {state_label}")

    if state_raw == "RUNNING":
        percent   = print_data.get("mc_percent", 0)
        remaining = print_data.get("mc_remaining_time", 0)
        eta = datetime.now() + timedelta(minutes=remaining)
        layer     = print_data.get("layer_num", "?")
        total_lay = print_data.get("total_layer_num", "?")
        print(f"  Progression  : {percent}%")
        print(f"  Couche       : {layer} / {total_lay}")
        print(f"  Fin estimée  : ~{remaining} min (vers {eta.strftime('%H:%M')})")

    nozzle = print_data.get("nozzle_temper", 0)
    bed    = print_data.get("bed_temper", 0)
    if nozzle or bed:
        print(f"  Températures : buse {nozzle:.0f}°C | plateau {bed:.0f}°C")

    error = print_data.get("print_error", 0)
    if error:
        print(f"  ⚠️  Code erreur : {error}")

    # Résumé JSON brut (optionnel — décommenter pour debug)
    # print(f"  Payload brut : {json.dumps(print_data, indent=2)}")


def main():
    if "votre@email.com" in BAMBU_EMAIL or "XXXXX" in PRINTER_SERIAL:
        raise SystemExit("❌ Remplacez BAMBU_EMAIL, BAMBU_PASSWORD et PRINTER_SERIAL dans le script.")

    token, user_id = authenticate()

    client_id = f"bbl_{user_id}_{int(time.time())}"
    client = mqtt.Client(client_id=client_id, protocol=mqtt.MQTTv311)
    client.username_pw_set(username=f"u_{user_id}", password=token)

    # TLS sans vérification de cert (Bambu utilise des certs auto-signés)
    tls_ctx = ssl.create_default_context()
    tls_ctx.check_hostname = False
    tls_ctx.verify_mode = ssl.CERT_NONE
    client.tls_set_context(tls_ctx)

    client.on_connect    = on_connect
    client.on_disconnect = on_disconnect
    client.on_message    = on_message

    print(f"🔌 Connexion à {MQTT_HOST}:{MQTT_PORT}...")
    client.connect(MQTT_HOST, MQTT_PORT, keepalive=60)

    print("⏳ En attente des données... (Ctrl+C pour quitter)\n")
    try:
        client.loop_forever()
    except KeyboardInterrupt:
        print("\n👋 Arrêt du script.")
        client.disconnect()


if __name__ == "__main__":
    main()
