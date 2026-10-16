#!/usr/bin/env python3
"""
FabStock SII — Pont Bambu Lab → Supabase (Raspberry Pi au FabLab)

Tourne en permanence sur un Raspberry Pi branché au réseau du lycée :
  • se connecte en MQTT local (port 8883, TLS) à chaque imprimante en mode LAN ;
  • écrit leur statut dans la table Supabase `printer_status` (HTTPS 443) ;
  • rafraîchit chaque ligne au moins toutes les HEARTBEAT_S secondes : si `updated_at`
    vieillit, FabStock sait que le pont est hors ligne.

Aucun compte ni token Bambu : seulement l'IP et le code d'accès affichés sur l'imprimante.

Configuration : variables d'environnement (fichier /etc/fabstock-bridge.env via systemd)
    BAMBU_SERIAL_1, BAMBU_NAME_1, BAMBU_IP_1, BAMBU_ACCESS_CODE_1   (puis _2, _3…)
    SUPABASE_URL, SUPABASE_SERVICE_KEY
    POLL_S=30           demande de statut complet à chaque imprimante
    STALE_S=90          sans message depuis ce délai → imprimante OFFLINE
    HEARTBEAT_S=60      ré-écriture minimale même sans changement
    HTTPS_PROXY=...     si le réseau du lycée impose un proxy (lu par requests)

Usage :
    python3 bambu_bridge.py            # service permanent
    python3 bambu_bridge.py --check    # diagnostic réseau et configuration, puis quitte
    python3 bambu_bridge.py --check --env /etc/fabstock-bridge.env
"""

import json
import os
import signal
import socket
import ssl
import sys
import threading
import time
from datetime import datetime, timezone

import paho.mqtt.client as mqtt
import requests


def load_env_file(path: str):
    """Charge un fichier KEY=VALEUR (même format que l'EnvironmentFile systemd), sans écraser l'existant."""
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            v = v.strip()
            if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
                v = v[1:-1]
            os.environ.setdefault(k.strip(), v)


# --env doit être lu avant les constantes ci-dessous
if "--env" in sys.argv:
    load_env_file(sys.argv[sys.argv.index("--env") + 1])

MQTT_PORT = int(os.environ.get("BAMBU_MQTT_PORT", "8883"))
POLL_S = int(os.environ.get("POLL_S", "30"))
STALE_S = int(os.environ.get("STALE_S", "90"))
HEARTBEAT_S = int(os.environ.get("HEARTBEAT_S", "60"))
SOURCE = "raspberry"


def log(msg: str):
    print(f"{datetime.now().strftime('%H:%M:%S')} {msg}", flush=True)


# ─── Configuration ────────────────────────────────────────────────────────────

def load_printers(env=os.environ) -> list[dict]:
    printers, n = [], 1
    todo = sorted(k for k, v in env.items() if (k.startswith(("BAMBU_", "SUPABASE_"))) and "A_REMPLIR" in v)
    if todo:
        raise SystemExit("❌ Configuration à compléter dans /etc/fabstock-bridge.env : " + ", ".join(todo))
    while env.get(f"BAMBU_SERIAL_{n}"):
        p = {
            "serial": env[f"BAMBU_SERIAL_{n}"].strip(),
            "name": env.get(f"BAMBU_NAME_{n}", f"Imprimante {n}").strip(),
            "ip": env.get(f"BAMBU_IP_{n}", "").strip(),
            "code": env.get(f"BAMBU_ACCESS_CODE_{n}", "").strip(),
        }
        if not p["ip"] or not p["code"]:
            raise SystemExit(f"❌ BAMBU_IP_{n} et BAMBU_ACCESS_CODE_{n} sont requis pour {p['name']}")
        printers.append(p)
        n += 1
    return printers


# ─── État d'une imprimante ────────────────────────────────────────────────────

class PrinterState:
    """Fusionne les rapports MQTT (l'A1 n'envoie que les champs modifiés) et calcule le statut."""

    def __init__(self, serial: str, name: str, started: float):
        self.serial, self.name = serial, name
        self.started = started
        self.data: dict = {}
        self.last_msg = 0.0          # time.monotonic() du dernier rapport
        self.last_pushed: dict | None = None
        self.last_push_at = 0.0
        self.lock = threading.Lock()

    def merge(self, report: dict, now: float):
        with self.lock:
            self.data.update(report)
            self.last_msg = now

    def payload(self, now: float) -> dict | None:
        """Statut à écrire ; None pendant le délai de grâce du démarrage (pas encore de rapport)."""
        with self.lock:
            if self.last_msg == 0 and now - self.started < STALE_S:
                return None
            online = self.last_msg > 0 and now - self.last_msg < STALE_S
            d = self.data
            state = (d.get("gcode_state") or "IDLE") if online else "OFFLINE"
            return {
                "serial": self.serial,
                "name": self.name,
                "state": state,
                "percent": int(d.get("mc_percent", 0) or 0) if online else 0,
                "remaining_min": int(d.get("mc_remaining_time", 0) or 0) if online else 0,
                "nozzle_temp": round(float(d.get("nozzle_temper", 0) or 0), 1) if online else 0,
                "bed_temp": round(float(d.get("bed_temper", 0) or 0), 1) if online else 0,
                "source": SOURCE,
            }

    def should_push(self, payload: dict, now: float) -> bool:
        return payload != self.last_pushed or now - self.last_push_at >= HEARTBEAT_S


# ─── Supabase ─────────────────────────────────────────────────────────────────

class Supabase:
    def __init__(self, url: str, key: str):
        self.url = url.rstrip("/")
        self.session = requests.Session()
        self.session.headers.update({
            "apikey": key,
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
            "Prefer": "resolution=merge-duplicates,return=minimal",
        })

    def upsert(self, rows: list[dict]):
        stamp = datetime.now(timezone.utc).isoformat()
        r = self.session.post(f"{self.url}/rest/v1/printer_status?on_conflict=serial",
                              json=[{**row, "updated_at": stamp} for row in rows], timeout=15)
        r.raise_for_status()

    def ping(self):
        r = self.session.get(f"{self.url}/rest/v1/printer_status?select=serial&limit=1", timeout=15)
        r.raise_for_status()


# ─── MQTT ─────────────────────────────────────────────────────────────────────

def make_client(printer: dict, state: PrinterState) -> mqtt.Client:
    serial, name = printer["serial"], printer["name"]
    try:  # paho-mqtt 2.x
        client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=f"fabstock_{serial}",
                             protocol=mqtt.MQTTv311)
    except AttributeError:  # paho-mqtt 1.x
        client = mqtt.Client(client_id=f"fabstock_{serial}", protocol=mqtt.MQTTv311)

    client.username_pw_set("bblp", printer["code"])
    # Certificat auto-signé de l'imprimante : chiffrement sans vérification d'identité
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    client.tls_set_context(ctx)
    client.reconnect_delay_set(min_delay=2, max_delay=60)

    def on_connect(c, userdata, flags, rc, properties=None):
        rc = getattr(rc, "value", rc)
        if rc == 0:
            log(f"✅ [{name}] connecté ({printer['ip']})")
            c.subscribe(f"device/{serial}/report", qos=0)
            request_pushall(c, serial)
        else:
            hint = " — code d'accès incorrect ?" if rc in (4, 5, 134, 135) else ""
            log(f"❌ [{name}] connexion refusée (code {rc}){hint}")

    def on_disconnect(c, userdata, *args):
        log(f"⚠️  [{name}] déconnecté — nouvelle tentative automatique")

    def on_message(c, userdata, msg):
        try:
            report = json.loads(msg.payload.decode("utf-8")).get("print")
        except (ValueError, UnicodeDecodeError, AttributeError):
            return
        if isinstance(report, dict):
            state.merge(report, time.monotonic())

    client.on_connect, client.on_disconnect, client.on_message = on_connect, on_disconnect, on_message
    return client


def request_pushall(client: mqtt.Client, serial: str):
    client.publish(f"device/{serial}/request",
                   json.dumps({"pushing": {"sequence_id": "0", "command": "pushall"}}), qos=0)


# ─── Boucle principale ────────────────────────────────────────────────────────

def run(printers: list[dict], supabase: Supabase, stop: threading.Event):
    started = time.monotonic()
    states = {p["serial"]: PrinterState(p["serial"], p["name"], started) for p in printers}
    clients = {}
    for p in printers:
        c = make_client(p, states[p["serial"]])
        log(f"🔌 [{p['name']}] connexion à {p['ip']}:{MQTT_PORT}…")
        c.connect_async(p["ip"], MQTT_PORT, keepalive=60)  # réessaie seul si injoignable
        c.loop_start()
        clients[p["serial"]] = c

    last_poll, last_states = 0.0, {}
    try:
        while not stop.is_set():
            now = time.monotonic()
            if now - last_poll >= POLL_S:
                for serial, c in clients.items():
                    if c.is_connected():
                        request_pushall(c, serial)
                last_poll = now

            due = []
            for s in states.values():
                p = s.payload(now)
                if p is None:
                    continue
                if p["state"] != last_states.get(s.serial):
                    log(f"🖨️  [{s.name}] {last_states.get(s.serial, '—')} → {p['state']}")
                    last_states[s.serial] = p["state"]
                if s.should_push(p, now):
                    due.append((s, p))
            if due:
                try:
                    supabase.upsert([p for _, p in due])
                    for s, p in due:
                        s.last_pushed, s.last_push_at = p, now
                except requests.RequestException as e:
                    log(f"⚠️  Supabase injoignable : {e}")
            stop.wait(5)
    finally:
        for c in clients.values():
            c.loop_stop()
            c.disconnect()


# ─── Diagnostic ───────────────────────────────────────────────────────────────

def check(printers: list[dict], supabase: Supabase | None) -> bool:
    ok = True
    print("── Supabase (HTTPS)")
    if supabase is None:
        print("   ❌ SUPABASE_URL / SUPABASE_SERVICE_KEY manquants"); ok = False
    else:
        try:
            supabase.ping(); print(f"   ✅ {supabase.url} joignable, table printer_status accessible")
        except requests.RequestException as e:
            print(f"   ❌ {e}"); ok = False
    print("── Imprimantes (MQTT local, port %d)" % MQTT_PORT)
    if not printers:
        print("   ❌ aucune imprimante configurée (BAMBU_SERIAL_1…)"); ok = False
    for p in printers:
        try:
            socket.create_connection((p["ip"], MQTT_PORT), timeout=5).close()
            print(f"   ✅ {p['name']} ({p['ip']}) joignable")
        except OSError as e:
            print(f"   ❌ {p['name']} ({p['ip']}) injoignable : {e}"); ok = False
    print("── Résultat :", "tout est prêt ✅" if ok else "à corriger ❌")
    return ok


def main():
    printers = load_printers()
    url, key = os.environ.get("SUPABASE_URL", ""), os.environ.get("SUPABASE_SERVICE_KEY", "")
    supabase = Supabase(url, key) if url and key else None

    if "--check" in sys.argv:
        sys.exit(0 if check(printers, supabase) else 1)
    if supabase is None or not printers:
        raise SystemExit("❌ Configuration incomplète — lancez avec --check pour le détail")

    stop = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())
    log(f"🚀 Pont FabStock démarré : {len(printers)} imprimante(s), statut toutes les {POLL_S} s")
    run(printers, supabase, stop)
    log("👋 Arrêt du pont")


if __name__ == "__main__":
    main()
