#!/usr/bin/env python3
"""
FabStock SII — Connexion Bambu Cloud MQTT (Option B) — multi-imprimantes
Prérequis : pip install paho-mqtt requests

Usage :
    python bambu_status_test.py

Credentials dans tools/.env.bambu :
    BAMBU_EMAIL=votre@email.com
    BAMBU_PASSWORD=votre_mot_de_passe
    BAMBU_REGION=us

    BAMBU_SERIAL_1=XXXXXXXXXXXX   BAMBU_NAME_1=Bambu X1C 1
    BAMBU_SERIAL_2=YYYYYYYYYYYY   BAMBU_NAME_2=Bambu X1C
    (autant d'imprimantes que nécessaire)

Token mis en cache dans .token_cache — valide ~3 mois, pas de ré-auth nécessaire.
"""

import json
import ssl
import sys
import time
import base64
import os
import getpass
import threading
import requests
import paho.mqtt.client as mqtt
from datetime import datetime, timedelta
from pathlib import Path

# Mode CI : déclenché par GitHub Actions (CI=true) ou via --ci
CI_MODE = bool(os.environ.get("CI")) or "--ci" in sys.argv

# Chargement automatique de .env.bambu (même dossier que ce script)
_env_file = Path(__file__).parent / ".env.bambu"
if _env_file.exists():
    for _line in _env_file.read_text().splitlines():
        _line = _line.strip()
        if _line and not _line.startswith("#") and "=" in _line:
            _k, _v = _line.split("=", 1)
            os.environ.setdefault(_k.strip(), _v.strip())

# ─── CONFIG ────────────────────────────────────────────────────────────────────
BAMBU_EMAIL    = os.environ.get("BAMBU_EMAIL", "")
BAMBU_PASSWORD = os.environ.get("BAMBU_PASSWORD", "")
REGION         = os.environ.get("BAMBU_REGION", "us")

def _load_printers() -> dict[str, str]:
    """Retourne {serial: nom} pour toutes les imprimantes configurées."""
    printers = {}
    i = 1
    while True:
        serial = os.environ.get(f"BAMBU_SERIAL_{i}", "").strip()
        if not serial:
            break
        name = os.environ.get(f"BAMBU_NAME_{i}", f"Imprimante {i}").strip()
        printers[serial] = name
        i += 1
    # Rétrocompatibilité : BAMBU_SERIAL sans numéro
    if not printers:
        s = os.environ.get("BAMBU_SERIAL", "").strip()
        if s:
            printers[s] = "Imprimante"
    return printers

PRINTERS = _load_printers()   # {serial: nom}
# ────────────────────────────────────────────────────────────────────────────────

AUTH_URL    = "https://api.bambulab.com/v1/user-service/user/login"
REFRESH_URL = "https://api.bambulab.com/v1/user-service/user/refreshtoken"
MQTT_HOST   = f"{REGION}.mqtt.bambulab.com"
MQTT_PORT   = 8883

TOKEN_CACHE = Path(__file__).parent / ".token_cache"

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

CI_TIMEOUT = 20  # secondes d'attente MQTT en mode CI


def _push_to_supabase(serial: str, name: str, state: str, print_data: dict = {}):
    """Écrit le statut d'une imprimante dans Supabase (mode CI)."""
    url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    key = os.environ.get("SUPABASE_SERVICE_KEY", "")
    if not url or not key:
        return
    payload = {
        "serial":        serial,
        "name":          name,
        "state":         state,
        "percent":       int(print_data.get("mc_percent", 0)),
        "remaining_min": int(print_data.get("mc_remaining_time", 0)),
        "nozzle_temp":   float(print_data.get("nozzle_temper", 0)),
        "bed_temp":      float(print_data.get("bed_temper", 0)),
        "source":        "cloud",
        "updated_at":    datetime.utcnow().isoformat() + "Z",
    }
    try:
        r = requests.post(
            f"{url}/rest/v1/printer_status",
            json=payload,
            headers={
                "apikey":          key,
                "Authorization":   f"Bearer {key}",
                "Content-Type":    "application/json",
                "Prefer":          "resolution=merge-duplicates",
            },
            timeout=10,
        )
        r.raise_for_status()
        print(f"   ☁️  Supabase ← {name} : {state}")
    except Exception as e:
        print(f"   ⚠️  Supabase push échoué ({name}) : {e}")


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
        headers = {
            "Content-Type": "application/json",
            "User-Agent": "bambu_network_agent/01.09.05.01",
        }
        resp = requests.post(REFRESH_URL, json={"refreshToken": refresh_token},
                             headers=headers, timeout=10)
        if not resp.text.strip():
            return None
        data = resp.json()
        token = data.get("accessToken") or data.get("token")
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

    # 3. Auth complète — impossible en CI (pas de saisie du code de vérification)
    if CI_MODE:
        raise SystemExit(
            "❌ Token Bambu expiré et non renouvelable automatiquement.\n"
            "   → En local : python tools/bambu_status_test.py (email + code reçu par mail),\n"
            "     puis copier le contenu de tools/.token_cache dans le secret GitHub BAMBU_TOKEN_CACHE."
        )
    return authenticate()


def _api_post(url: str, payload: dict) -> dict:
    """POST vers l'API Bambu avec les bons headers. Retourne le JSON ou lève SystemExit."""
    headers = {
        "Content-Type": "application/json",
        "User-Agent": "bambu_network_agent/01.09.05.01",
        "Accept": "application/json",
    }
    try:
        r = requests.post(url, json=payload, headers=headers, timeout=15)
    except Exception as e:
        raise SystemExit(f"❌ Connexion impossible : {e}")

    raw = r.text.strip()
    print(f"   HTTP {r.status_code} → {repr(raw[:300])}")

    if not raw:
        raise SystemExit("❌ Réponse vide — serveur Bambu indisponible.")
    if r.status_code == 403 and "Just a moment" in raw:
        raise SystemExit("❌ Bloqué par Cloudflare (403) — essayez depuis un autre réseau ou plus tard.")
    try:
        return r.json()
    except Exception:
        raise SystemExit(f"❌ Réponse non-JSON (HTTP {r.status_code}) : {repr(raw[:200])}")


def authenticate() -> tuple[str, str]:
    email    = BAMBU_EMAIL    or input("Email Bambu : ").strip()
    password = BAMBU_PASSWORD or getpass.getpass("Mot de passe Bambu : ")

    print("\n🔐 Étape 1/2 — Envoi des identifiants...")
    data = _api_post(AUTH_URL, {"account": email, "password": password})

    # Token direct (pas de 2FA)
    token_str = data.get("accessToken") or data.get("token")
    if token_str:
        print("✅ Authentification directe")
        _, user_id = _decode_jwt(token_str)
        if not user_id:
            user_id = _get_user_id(token_str)
        save_token(token_str, data.get("refreshToken", ""),
                   data.get("expiresIn", 2592000), user_id or "unknown")
        return token_str, user_id or "unknown"

    # Vérification par code email
    login_type = data.get("loginType") or data.get("login_type") or ""
    if login_type == "verifyCode" or data.get("needVerify"):
        tfa_key = data.get("tfaKey", "")
        print("📧 Un NOUVEAU code de vérification vient d'être envoyé à votre adresse mail.")
        print("   ⚠️  N'utilisez PAS un ancien code — il est expiré.")
        print("   Expéditeur : noreply@bambulab.com (vérifiez les spams)")
        print("   Attendez l'email avant d'entrer le code...")
        code = input("   → Entrez le nouveau code reçu : ").strip()

        print(f"\n🔐 Étape 2/2 — Vérification du code...")
        payloads = [
            {"account": email, "password": password, "code": code},
            {"account": email, "code": code},
        ]
        if tfa_key:
            payloads.insert(0, {"tfaKey": tfa_key, "code": code})

        for payload in payloads:
            print(f"   Essai avec {list(payload.keys())}...")
            d = _api_post(AUTH_URL, payload)
            t = d.get("accessToken") or d.get("token") or d.get("access_token")
            if t:
                _, user_id = _decode_jwt(t)
                if not user_id:
                    user_id = _get_user_id(t)
                save_token(t, d.get("refreshToken", ""), d.get("expiresIn", 2592000), user_id or "unknown")
                print("✅ Authentification réussie !")
                return t, user_id or "unknown"
            err = d.get("message") or d.get("error") or d.get("code")
            print(f"   ↳ Pas de token : {err or d}")

        raise SystemExit("❌ Aucune tentative de vérification n'a retourné de token.")

    raise SystemExit(f"❌ Réponse inattendue : {json.dumps(data, indent=2)}")


def _decode_jwt(token: str) -> tuple[str, str]:
    """Tente de décoder le JWT pour extraire user_id. Retourne (token, user_id_or_empty)."""
    try:
        parts = token.split(".")
        if len(parts) != 3:
            return token, ""
        payload_b64 = parts[1]
        payload_b64 += "=" * (4 - len(payload_b64) % 4)
        decoded = json.loads(base64.b64decode(payload_b64))
        user_id = (
            decoded.get("preferred_username")
            or decoded.get("username")
            or decoded.get("unique_name")
            or decoded.get("uid")
            or decoded.get("sub")
            or ""
        )
        if user_id:
            print(f"   Utilisateur (JWT) : {user_id}")
        return token, user_id
    except Exception:
        return token, ""


def _get_user_id(token: str) -> str:
    """Récupère le user_id via l'API préférences Bambu (endpoint communautaire)."""
    headers = {
        "Authorization": f"Bearer {token}",
        "User-Agent": "bambu_network_agent/01.09.05.01",
    }
    endpoints = [
        ("https://api.bambulab.com/v1/design-user-service/my/preference", ["uid", "userId", "user_id"]),
        ("https://api.bambulab.com/v1/user-service/my/profile",           ["uid", "userId", "name"]),
    ]
    for url, fields in endpoints:
        try:
            r = requests.get(url, headers=headers, timeout=10)
            print(f"   Profil {url.split('/')[-1]} → HTTP {r.status_code} {repr(r.text[:150])}")
            if r.status_code == 200 and r.text.strip():
                d = r.json()
                for f in fields:
                    uid = d.get(f)
                    if uid:
                        print(f"   ✅ user_id = {uid}")
                        return str(uid)
        except Exception as e:
            print(f"   ⚠️  {url} : {e}")
    return ""


# ─── DEVICE LIST ──────────────────────────────────────────────────────────────

# Suivi du timeout par imprimante : {serial: timestamp_premier_pushall}
_pushall_sent_at:  dict[str, float] = {}
_seen_serials:     set[str]         = set()   # serials ayant reçu un avertissement timeout
_responded_serials: set[str]        = set()   # serials ayant réellement répondu via MQTT
RESPONSE_TIMEOUT = 15  # secondes avant de déclarer une imprimante hors ligne


def _watch_timeouts():
    """Thread : vérifie toutes les 3s si une imprimante n'a pas répondu au pushall."""
    while True:
        threading.Event().wait(3)
        now = time.time()
        for serial, sent_at in list(_pushall_sent_at.items()):
            if serial not in _seen_serials and (now - sent_at) > RESPONSE_TIMEOUT:
                name = PRINTERS.get(serial, serial)
                print(f"\n  ⚫ [{name}] Hors ligne ou cloud désactivé (pas de réponse après {RESPONSE_TIMEOUT}s)")
                print(f"     → Vérifiez : Paramètres → Réseau → Bambu Cloud activé")
                _seen_serials.add(serial)  # n'afficher l'avertissement qu'une fois


# ─── MQTT ─────────────────────────────────────────────────────────────────────

def on_connect(client, userdata, flags, rc, properties=None):
    codes = {0: "OK", 1: "Version incorrecte", 2: "ID refusé",
             3: "Serveur indisponible", 4: "Mauvais identifiants", 5: "Non autorisé"}
    if rc == 0:
        print(f"\n✅ MQTT connecté à {MQTT_HOST}")
        for serial, name in PRINTERS.items():
            topic = f"device/{serial}/report"
            client.subscribe(topic, qos=0)
            print(f"📡 [{name}] Abonné : {topic}")
            client.publish(
                f"device/{serial}/request",
                json.dumps({"pushing": {"sequence_id": "0", "command": "pushall"}}),
                qos=1
            )
            _pushall_sent_at[serial] = time.time()
        print("─" * 50)
    else:
        if rc == 5 and TOKEN_CACHE.exists():
            TOKEN_CACHE.unlink()
            raise SystemExit("❌ MQTT refusé (code 5) — cache supprimé. Relancez le script.")
        raise SystemExit(f"❌ Échec MQTT (code {rc}) : {codes.get(rc, 'Inconnu')}")


def on_disconnect(client, userdata, flags, rc=0, properties=None):
    if rc != 0:
        print(f"⚠️  Déconnexion inattendue (code {rc})")


def print_dashboard(serial: str, print_data: dict):
    """Affiche l'état d'une imprimante."""
    state_raw = print_data.get("gcode_state", "")
    if not state_raw:
        return

    name  = PRINTERS.get(serial, serial)
    now   = datetime.now().strftime("%H:%M:%S")
    label = GCODE_STATE_LABELS.get(state_raw, f"❓ {state_raw}")

    print(f"\n{'═' * 50}")
    print(f"  {name}")
    print(f"  {label}  —  {now}")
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
        print(f"  Couche      : {layer} / {total_lay}")
        print(f"  Fin estimée : ~{remaining} min (vers {eta.strftime('%H:%M')})")
        print(f"{'─' * 50}")

    nozzle = print_data.get("nozzle_temper", 0)
    bed    = print_data.get("bed_temper", 0)
    if nozzle or bed:
        print(f"  Buse : {nozzle:.0f}°C   Plateau : {bed:.0f}°C")

    if print_data.get("print_error", 0):
        print(f"  ⚠️  Erreur : {print_data['print_error']}")

    print(f"{'═' * 50}")


def on_message(client, userdata, msg):
    try:
        payload = json.loads(msg.payload.decode("utf-8"))
    except json.JSONDecodeError:
        return

    # Extraire le serial depuis le topic : device/{serial}/report
    parts = msg.topic.split("/")
    serial = parts[1] if len(parts) >= 2 else "?"

    _seen_serials.add(serial)      # pas d'avertissement timeout
    _responded_serials.add(serial) # imprimante a réellement répondu

    print_data = payload.get("print", {})
    if not print_data or not print_data.get("gcode_state"):
        return

    print_dashboard(serial, print_data)
    if CI_MODE:
        _push_to_supabase(serial, PRINTERS.get(serial, serial),
                          print_data.get("gcode_state", "UNKNOWN"), print_data)
    # Décommenter pour debug :
    # print(json.dumps(print_data, indent=2))


# ─── MAIN ─────────────────────────────────────────────────────────────────────

def main():
    if not PRINTERS:
        raise SystemExit(
            "❌ Aucune imprimante configurée dans .env.bambu\n"
            "   Ajoutez : BAMBU_SERIAL_1=XXXX  BAMBU_NAME_1=Mon imprimante"
        )

    print("═" * 50)
    print("  FabStock SII — Connexion Bambu Cloud")
    for serial, name in PRINTERS.items():
        print(f"  • {name} ({serial})")
    print("═" * 50)

    token, user_id = get_token()

    # Thread de surveillance des timeouts
    threading.Thread(target=_watch_timeouts, daemon=True).start()

    client_id = f"bbl_{user_id}_{int(time.time())}"
    try:
        client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2,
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
    try:
        client.connect(MQTT_HOST, MQTT_PORT, keepalive=60)
    except (OSError, TimeoutError) as e:
        raise SystemExit(
            f"❌ Impossible de joindre {MQTT_HOST}:{MQTT_PORT}\n"
            f"   Erreur : {e}\n"
            f"   → Vérifiez votre connexion internet et que le port 8883 n'est pas bloqué.\n"
            f"   → Si vous êtes sur le réseau du FabLab, utilisez bambu_local_mqtt.py à la place."
        )

    if CI_MODE:
        print(f"⏳ Mode CI — attente des données ({CI_TIMEOUT}s)...\n")
        client.loop_start()
        time.sleep(CI_TIMEOUT)
        # Pousser OFFLINE pour les imprimantes qui n'ont pas répondu via MQTT
        for serial, name in PRINTERS.items():
            if serial not in _responded_serials:
                print(f"  ⚫ [{name}] Pas de réponse → OFFLINE")
                _push_to_supabase(serial, name, "OFFLINE")
        client.loop_stop()
        client.disconnect()
        print("\n✅ Mode CI terminé.")
        return

    print("⏳ En attente des données... (Ctrl+C pour quitter)\n")
    try:
        client.loop_forever()
    except KeyboardInterrupt:
        print("\n👋 Arrêt du script.")
        client.disconnect()


if __name__ == "__main__":
    main()
