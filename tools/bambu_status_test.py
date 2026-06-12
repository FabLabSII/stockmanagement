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

Sécurité :
    Renseigner les credentials dans un fichier .env (jamais dans ce fichier) :
        BAMBU_EMAIL=votre@email.com
        BAMBU_PASSWORD=votre_mot_de_passe
        BAMBU_SERIAL=XXXXXXXXXXXX
"""

import json
import ssl
import time
import base64
import os
import getpass
import requests
import paho.mqtt.client as mqtt
from datetime import datetime, timedelta

# ─── CONFIG (priorité : variables d'env > saisie interactive) ─────────────────
BAMBU_EMAIL    = os.environ.get("BAMBU_EMAIL", "")
BAMBU_PASSWORD = os.environ.get("BAMBU_PASSWORD", "")
PRINTER_SERIAL = os.environ.get("BAMBU_SERIAL", "00M09D540901302")
REGION         = os.environ.get("BAMBU_REGION", "us")   # "us" = Europe/Monde | "cn" = Chine
# ────────────────────────────────────────────────────────────────────────────────

AUTH_URL       = "https://bambulab.com/api/sign-in/form"
VERIFY_URL     = "https://bambulab.com/api/sign-in/twoFactor/form"
MQTT_HOST      = f"{REGION}.mqtt.bambulab.com"
MQTT_PORT      = 8883

GCODE_STATE_LABELS = {
    "IDLE":    "🟢 Libre",
    "RUNNING": "🔵 En impression",
    "PAUSED":  "🟡 En pause",
    "FINISH":  "✅ Terminée",
    "FAILED":  "🔴 Erreur",
    "PREPARE": "⏳ Préparation",
}


def authenticate() -> tuple[str, str]:
    """
    Authentification Bambu Cloud en deux étapes :
    1. Email + mot de passe → Bambu envoie un code de vérification par mail
    2. Saisie du code → retourne (access_token, user_id)
    """
    email    = BAMBU_EMAIL    or input("Email Bambu : ").strip()
    password = BAMBU_PASSWORD or getpass.getpass("Mot de passe Bambu : ")

    print("\n🔐 Étape 1/2 — Envoi des identifiants...")
    try:
        resp = requests.post(AUTH_URL, json={
            "account":  email,
            "password": password,
            "apiError": ""
        }, timeout=10)
        resp.raise_for_status()
    except requests.HTTPError as e:
        raise SystemExit(f"❌ Erreur HTTP auth : {e}\n"
                         "→ Vérifiez email/mot de passe. Les comptes Google/Apple ne fonctionnent pas ici.")

    data = resp.json()

    # ── Cas 1 : token direct (pas de 2FA) ─────────────────────────────────────
    if "accessToken" in data:
        print("✅ Authentification directe (pas de vérification en deux étapes)")
        return _extract_token(data["accessToken"])

    # ── Cas 2 : vérification en deux étapes requise ────────────────────────────
    login_type = data.get("loginType", "")
    tfa_key    = data.get("tfaKey", "")

    if login_type == "verifyCode" and tfa_key:
        print("📧 Code de vérification envoyé par Bambu à votre adresse mail.")
        code = input("   → Entrez le code reçu : ").strip()

        print("\n🔐 Étape 2/2 — Vérification du code...")
        try:
            resp2 = requests.post(VERIFY_URL, json={
                "tfaKey": tfa_key,
                "code":   code,
            }, timeout=10)
            resp2.raise_for_status()
        except requests.HTTPError as e:
            raise SystemExit(f"❌ Code invalide ou expiré : {e}")

        data2 = resp2.json()
        if "accessToken" not in data2:
            raise SystemExit(f"❌ Token absent après vérification : {data2}")

        print("✅ Code accepté — authentification réussie.")
        return _extract_token(data2["accessToken"])

    raise SystemExit(f"❌ Réponse inattendue de Bambu : {data}")


def _extract_token(token: str) -> tuple[str, str]:
    """Décode le user_id depuis le JWT et retourne (token, user_id)."""
    try:
        payload_b64 = token.split(".")[1]
        payload_b64 += "=" * (4 - len(payload_b64) % 4)
        decoded = json.loads(base64.b64decode(payload_b64))
        user_id = decoded.get("preferred_username") or decoded.get("sub", "unknown")
    except Exception:
        user_id = "unknown"

    print(f"   Utilisateur identifié : {user_id}")
    return token, user_id


def on_connect(client, userdata, flags, rc):
    codes = {
        0: "Connexion réussie",
        1: "Version MQTT incorrecte",
        2: "Identifiant refusé",
        3: "Serveur indisponible",
        4: "Mauvais identifiants",
        5: "Non autorisé",
    }
    if rc == 0:
        print(f"\n✅ MQTT connecté à {MQTT_HOST}")
        topic = f"device/{PRINTER_SERIAL}/report"
        client.subscribe(topic, qos=0)
        print(f"📡 Abonné au topic : {topic}\n{'─' * 50}")
        # Demande de statut immédiat
        client.publish(
            f"device/{PRINTER_SERIAL}/request",
            json.dumps({"pushing": {"sequence_id": "0", "command": "pushall"}}),
            qos=1
        )
    else:
        raise SystemExit(f"❌ Échec MQTT (code {rc}) : {codes.get(rc, 'Inconnu')}")


def on_disconnect(client, userdata, rc):
    if rc != 0:
        print(f"⚠️  Déconnexion inattendue (code {rc})")


def on_message(client, userdata, msg):
    try:
        payload = json.loads(msg.payload.decode("utf-8"))
    except json.JSONDecodeError:
        return

    print_data = payload.get("print", {})
    if not print_data:
        return

    now       = datetime.now().strftime("%H:%M:%S")
    state_raw = print_data.get("gcode_state", "")
    if not state_raw:
        return

    state_label = GCODE_STATE_LABELS.get(state_raw, f"❓ {state_raw}")
    print(f"\n[{now}] {state_label}")

    if state_raw == "RUNNING":
        percent   = print_data.get("mc_percent", 0)
        remaining = print_data.get("mc_remaining_time", 0)
        eta       = datetime.now() + timedelta(minutes=remaining)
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

    # Décommenter pour voir le payload brut complet :
    # print(f"  JSON brut : {json.dumps(print_data, indent=2)}")


def main():
    print("═" * 50)
    print("  FabStock SII — Connexion Bambu Cloud")
    print(f"  Imprimante : {PRINTER_SERIAL}")
    print("═" * 50)

    token, user_id = authenticate()

    client_id = f"bbl_{user_id}_{int(time.time())}"
    client = mqtt.Client(client_id=client_id, protocol=mqtt.MQTTv311)
    client.username_pw_set(username=f"u_{user_id}", password=token)

    tls_ctx = ssl.create_default_context()
    tls_ctx.check_hostname = False
    tls_ctx.verify_mode    = ssl.CERT_NONE
    client.tls_set_context(tls_ctx)

    client.on_connect    = on_connect
    client.on_disconnect = on_disconnect
    client.on_message    = on_message

    print(f"\n🔌 Connexion MQTT à {MQTT_HOST}:{MQTT_PORT}...")
    client.connect(MQTT_HOST, MQTT_PORT, keepalive=60)

    print("⏳ En attente des données... (Ctrl+C pour quitter)\n")
    try:
        client.loop_forever()
    except KeyboardInterrupt:
        print("\n👋 Arrêt du script.")
        client.disconnect()


if __name__ == "__main__":
    main()
