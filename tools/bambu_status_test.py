#!/usr/bin/env python3
"""
FabStock SII — Test de connexion Bambu Cloud (Option B)
Prérequis : pip install paho-mqtt requests

Usage :
    python bambu_status_test.py

Credentials dans tools/.env.bambu (jamais dans ce fichier) :
    BAMBU_EMAIL=votre@email.com
    BAMBU_PASSWORD=votre_mot_de_passe
    BAMBU_SERIAL=XXXXXXXXXXXX
    BAMBU_REGION=us

Token mis en cache dans .token_cache (gitignore) — plus besoin de
se réauthentifier à chaque lancement tant que le token est valide (~30 jours).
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
from pathlib import Path

# ─── CONFIG ────────────────────────────────────────────────────────────────────
BAMBU_EMAIL    = os.environ.get("BAMBU_EMAIL", "")
BAMBU_PASSWORD = os.environ.get("BAMBU_PASSWORD", "")
PRINTER_SERIAL = os.environ.get("BAMBU_SERIAL", "")
REGION         = os.environ.get("BAMBU_REGION", "us")
# ────────────────────────────────────────────────────────────────────────────────

AUTH_URL    = "https://api.bambulab.com/v1/user-service/user/login"
VERIFY_URL  = "https://api.bambulab.com/v1/user-service/user/login/tfa"
REFRESH_URL = "https://api.bambulab.com/v1/user-service/user/refreshtoken"
MQTT_HOST   = f"{REGION}.mqtt.bambulab.com"
MQTT_PORT   = 8883

TOKEN_CACHE = Path(__file__).parent / ".token_cache"

GCODE_STATE_LABELS = {
    "IDLE":    "🟢 Libre",
    "RUNNING": "🔵 En impression",
    "PAUSED":  "🟡 En pause",
    "FINISH":  "✅ Terminée",
    "FAILED":  "🔴 Erreur",
    "PREPARE": "⏳ Préparation",
}


# ─── CACHE TOKEN ──────────────────────────────────────────────────────────────

def save_token(token: str, refresh_token: str, expires_in: int, user_id: str):
    """Sauvegarde le token dans .token_cache."""
    expiry = datetime.now() + timedelta(seconds=expires_in - 300)  # marge 5 min
    cache = {
        "accessToken":   token,
        "refreshToken":  refresh_token,
        "expiresAt":     expiry.isoformat(),
        "userId":        user_id,
    }
    TOKEN_CACHE.write_text(json.dumps(cache, indent=2))
    print(f"   💾 Token mis en cache (valide jusqu'au {expiry.strftime('%d/%m/%Y %H:%M')})")


def load_token() -> tuple[str, str] | None:
    """Charge le token depuis le cache s'il est encore valide. Retourne (token, user_id) ou None."""
    if not TOKEN_CACHE.exists():
        return None
    try:
        cache = json.loads(TOKEN_CACHE.read_text())
        expiry = datetime.fromisoformat(cache["expiresAt"])
        if datetime.now() < expiry:
            remaining = expiry - datetime.now()
            days = remaining.days
            print(f"   ✅ Token en cache valide encore {days} jour(s)")
            return cache["accessToken"], cache["userId"]
        print("   ⏰ Token en cache expiré — réauthentification nécessaire")
        return None
    except Exception:
        return None


def try_refresh(refresh_token: str) -> tuple[str, str] | None:
    """Tente de renouveler le token via le refresh token. Retourne (token, user_id) ou None."""
    try:
        resp = requests.post(REFRESH_URL, json={"refreshToken": refresh_token}, timeout=10)
        data = resp.json()
        token = data.get("accessToken")
        if token:
            _, user_id = _decode_jwt(token)
            save_token(token, data.get("refreshToken", refresh_token),
                       data.get("expiresIn", 2592000), user_id)
            print("   ✅ Token renouvelé via refresh token")
            return token, user_id
    except Exception:
        pass
    return None


# ─── AUTH ─────────────────────────────────────────────────────────────────────

def get_token() -> tuple[str, str]:
    """
    Retourne (access_token, user_id) en utilisant dans l'ordre :
    1. Cache valide
    2. Refresh token
    3. Authentification complète (email + code)
    """
    # 1. Cache valide
    cached = load_token()
    if cached:
        return cached

    # 2. Refresh token
    if TOKEN_CACHE.exists():
        try:
            cache = json.loads(TOKEN_CACHE.read_text())
            refresh_token = cache.get("refreshToken", "")
            if refresh_token:
                print("   🔄 Tentative de renouvellement via refresh token...")
                refreshed = try_refresh(refresh_token)
                if refreshed:
                    return refreshed
        except Exception:
            pass

    # 3. Auth complète
    return authenticate()


def authenticate() -> tuple[str, str]:
    email    = BAMBU_EMAIL    or input("Email Bambu : ").strip()
    password = BAMBU_PASSWORD or getpass.getpass("Mot de passe Bambu : ")

    print("\n🔐 Étape 1/2 — Envoi des identifiants...")
    try:
        resp = requests.post(AUTH_URL, json={"account": email, "password": password}, timeout=10)
        resp.raise_for_status()
    except requests.HTTPError as e:
        raise SystemExit(f"❌ Erreur HTTP : {e}\n→ Vérifiez email/mot de passe (comptes Google/Apple non supportés).")

    data = resp.json()

    # Token direct (pas de 2FA)
    if data.get("accessToken"):
        print("✅ Authentification directe")
        token, user_id = _decode_jwt(data["accessToken"])
        save_token(data["accessToken"], data.get("refreshToken", ""),
                   data.get("expiresIn", 2592000), user_id)
        return data["accessToken"], user_id

    # Vérification en deux étapes
    if data.get("loginType") == "verifyCode":
        print("📧 Code de vérification envoyé à votre adresse mail.")
        print("   (vérifiez aussi les spams — expéditeur : noreply@bambulab.com)")
        code = input("   → Entrez le code reçu : ").strip()

        print("\n🔐 Étape 2/2 — Vérification du code...")
        for payload in [
            {"account": email, "code": code},
            {"account": email, "password": password, "code": code},
            {"tfaKey": data.get("tfaKey", ""), "code": code},
        ]:
            try:
                resp2 = requests.post(VERIFY_URL, json=payload, timeout=10)
                data2 = resp2.json()
                print(f"   Réponse ({list(payload.keys())}) : {data2}")
                token_str = data2.get("accessToken") or data2.get("token") or data2.get("access_token")
                if token_str:
                    _, user_id = _decode_jwt(token_str)
                    save_token(token_str, data2.get("refreshToken", ""),
                               data2.get("expiresIn", 2592000), user_id)
                    print("✅ Code accepté — authentification réussie.")
                    return token_str, user_id
            except Exception as e:
                print(f"   ⚠️  Tentative échouée : {e}")

        raise SystemExit("❌ Aucune tentative de vérification n'a retourné de token.")

    raise SystemExit(f"❌ Réponse inattendue : {json.dumps(data, indent=2)}")


def _decode_jwt(token: str) -> tuple[str, str]:
    """Décode le JWT et retourne (token, user_id)."""
    try:
        payload_b64 = token.split(".")[1]
        payload_b64 += "=" * (4 - len(payload_b64) % 4)
        decoded = json.loads(base64.b64decode(payload_b64))
        user_id = (
            decoded.get("preferred_username")
            or decoded.get("username")
            or decoded.get("unique_name")
            or decoded.get("uid")
            or decoded.get("sub")
            or "unknown"
        )
        print(f"   Utilisateur : {user_id}")
        return token, user_id
    except Exception as e:
        print(f"   ⚠️  JWT illisible : {e} — user_id=unknown")
        return token, "unknown"


# ─── MQTT ─────────────────────────────────────────────────────────────────────

def on_connect(client, userdata, flags, rc):
    codes = {0: "OK", 1: "Version incorrecte", 2: "ID refusé",
             3: "Serveur indisponible", 4: "Mauvais identifiants", 5: "Non autorisé"}
    if rc == 0:
        print(f"\n✅ MQTT connecté à {MQTT_HOST}")
        topic = f"device/{PRINTER_SERIAL}/report"
        client.subscribe(topic, qos=0)
        print(f"📡 Abonné : {topic}\n{'─' * 50}")
        client.publish(
            f"device/{PRINTER_SERIAL}/request",
            json.dumps({"pushing": {"sequence_id": "0", "command": "pushall"}}),
            qos=1
        )
    else:
        # Token invalide → supprimer le cache et demander ré-auth
        if rc == 5 and TOKEN_CACHE.exists():
            TOKEN_CACHE.unlink()
            raise SystemExit(f"❌ MQTT refusé (code 5) — cache supprimé. Relancez le script.")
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

    state_raw = print_data.get("gcode_state", "")
    if not state_raw:
        return

    now = datetime.now().strftime("%H:%M:%S")
    print(f"\n[{now}] {GCODE_STATE_LABELS.get(state_raw, f'❓ {state_raw}')}")

    if state_raw == "RUNNING":
        percent   = print_data.get("mc_percent", 0)
        remaining = print_data.get("mc_remaining_time", 0)
        eta       = datetime.now() + timedelta(minutes=remaining)
        print(f"  Progression  : {percent}%")
        print(f"  Couche       : {print_data.get('layer_num','?')} / {print_data.get('total_layer_num','?')}")
        print(f"  Fin estimée  : ~{remaining} min (vers {eta.strftime('%H:%M')})")

    nozzle = print_data.get("nozzle_temper", 0)
    bed    = print_data.get("bed_temper", 0)
    if nozzle or bed:
        print(f"  Températures : buse {nozzle:.0f}°C | plateau {bed:.0f}°C")

    if print_data.get("print_error", 0):
        print(f"  ⚠️  Erreur : {print_data['print_error']}")

    # Décommenter pour debug :
    # print(f"  JSON brut : {json.dumps(print_data, indent=2)}")


# ─── MAIN ─────────────────────────────────────────────────────────────────────

def main():
    print("═" * 50)
    print("  FabStock SII — Connexion Bambu Cloud")
    print(f"  Imprimante : {PRINTER_SERIAL}")
    print("═" * 50)

    token, user_id = get_token()

    client_id = f"bbl_{user_id}_{int(time.time())}"
    try:
        client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION1,
                             client_id=client_id, protocol=mqtt.MQTTv311)
    except AttributeError:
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
