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
    CODE_POLL_S=60      relecture des codes d'accès saisis par les Admin dans FabStock (table
                        printer_access_codes) : un nouveau code y remplace celui de ce fichier
    HTTPS_PROXY=...     si le réseau du lycée impose un proxy (lu par requests)
    EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, EMAILJS_PUBLIC_KEY, EMAILJS_PRIVATE_KEY
                        mail en fin / échec d'impression (vides : notifications désactivées)
    NOTIFY_ROLES=Admin  rôles prévenus (séparés par des virgules), ainsi que la personne qui a réservé
                        l'imprimante (NOTIFY_RESERVER=0 pour ne pas la prévenir). Les Admin transfèrent
                        ensuite le mail depuis FabStock à d'autres personnes s'ils le souhaitent.

Usage :
    python3 bambu_bridge.py            # service permanent
    python3 bambu_bridge.py --check    # diagnostic réseau et configuration, puis quitte
    python3 bambu_bridge.py --check --env /etc/fabstock-bridge.env
    python3 bambu_bridge.py --test-email --env /etc/fabstock-bridge.env   # mail d'essai aux admins
"""

import json
import os
import signal
import socket
import ssl
import sys
import threading
import time
from datetime import datetime, timezone, timedelta
from zoneinfo import ZoneInfo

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
CODE_POLL_S = int(os.environ.get("CODE_POLL_S", "60"))   # relecture des codes d'accès saisis dans FabStock
STALE_S = int(os.environ.get("STALE_S", "90"))
HEARTBEAT_S = int(os.environ.get("HEARTBEAT_S", "60"))
SOURCE = "raspberry"

# Notifications de fin / d'échec d'impression (EmailJS, comme le reste de FabStock)
EMAILJS_API_URL = os.environ.get("EMAILJS_API_URL", "https://api.emailjs.com/api/v1.0/email/send")
NOTIFY_ROLES = {r.strip() for r in os.environ.get("NOTIFY_ROLES", "Admin").split(",") if r.strip()}
NOTIFY_RESERVER = os.environ.get("NOTIFY_RESERVER", "1") != "0"
APP_URL = "https://fablabsii.web.app"
MAIL_FROM_NAME = "FabStock SII Lycée Brassens"  # nom d'expéditeur de tous les mails EmailJS
PARIS = ZoneInfo("Europe/Paris")

ACTIVE_STATES = {"PREPARE", "SLICING", "RUNNING", "PAUSE", "PAUSED"}
# Les imprimantes envoient « PAUSE » ; FabStock attend « PAUSED »
STATE_ALIASES = {"PAUSE": "PAUSED"}
CANCELLED_ERROR = 0x0300400C  # print_error quand l'impression est annulée volontairement
AUTH_REFUSED = (4, 5, 134, 135)  # CONNACK MQTT : identifiants refusés → code d'accès changé
AUTH_ERROR_STATE = "AUTH_ERROR"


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


def clean_job_name(d: dict) -> str:
    """Nom lisible de la pièce : nom de la tâche, sinon nom du fichier sans chemin ni extension."""
    name = (d.get("subtask_name") or d.get("gcode_file") or "").strip()
    name = name.replace("\\", "/").rsplit("/", 1)[-1]
    for ext in (".gcode.3mf", ".3mf", ".gcode", ".stl", ".STL"):
        if name.endswith(ext):
            name = name[: -len(ext)]
            break
    return name.strip()[:120]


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
        self.job_started: float | None = None   # heure (epoch) où l'impression a été vue en cours
        self.events: list[dict] = []
        self.auth_error = False      # l'imprimante refuse le code d'accès
        self.lock = threading.Lock()

    def set_auth_error(self, refused: bool, wall: float | None = None) -> bool:
        """Code d'accès refusé / de nouveau accepté. Renvoie True si l'état change ;
        un refus ajoute un événement « auth » (une seule alerte par incident)."""
        with self.lock:
            if refused == self.auth_error:
                return False
            self.auth_error = refused
            if refused:
                self.events.append({"kind": "auth", "serial": self.serial, "name": self.name,
                                    "file": "", "started": None, "ended": time.time() if wall is None else wall,
                                    "error": 0})
            return True

    def merge(self, report: dict, now: float, wall: float | None = None):
        """Fusionne un rapport ; détecte la fin (FINISH) ou l'échec (FAILED) d'une impression vue en cours."""
        wall = time.time() if wall is None else wall
        with self.lock:
            before = self.data.get("gcode_state")
            self.data.update(report)
            self.last_msg = now
            after = self.data.get("gcode_state")
            if after in ACTIVE_STATES and self.job_started is None:
                self.job_started = wall
            if before in ACTIVE_STATES and after in ("FINISH", "FAILED"):
                self.events.append(self._event(after, wall))
                self.job_started = None

    def _event(self, state: str, wall: float) -> dict:
        d = self.data
        error = int(d.get("print_error", 0) or 0)
        kind = "finished" if state == "FINISH" else "cancelled" if error == CANCELLED_ERROR else "failed"
        try:  # heure de début fournie par l'imprimante (epoch en secondes), sinon celle observée
            started = float(d.get("gcode_start_time") or 0) or self.job_started
        except (TypeError, ValueError):
            started = self.job_started
        return {
            "kind": kind, "serial": self.serial, "name": self.name,
            "file": clean_job_name(d),
            "started": started, "ended": wall, "error": error,
        }

    def pop_events(self) -> list[dict]:
        with self.lock:
            events, self.events = self.events, []
            return events

    def payload(self, now: float) -> dict | None:
        """Statut à écrire ; None pendant le délai de grâce du démarrage (pas encore de rapport)."""
        with self.lock:
            if self.auth_error:
                return {"serial": self.serial, "name": self.name, "state": AUTH_ERROR_STATE, "percent": 0,
                        "remaining_min": 0, "nozzle_temp": 0, "bed_temp": 0, "job_name": None, "source": SOURCE}
            if self.last_msg == 0 and now - self.started < STALE_S:
                return None
            online = self.last_msg > 0 and now - self.last_msg < STALE_S
            d = self.data
            raw = d.get("gcode_state") or "IDLE"
            state = STATE_ALIASES.get(raw, raw) if online else "OFFLINE"
            return {
                "serial": self.serial,
                "name": self.name,
                "state": state,
                "percent": int(d.get("mc_percent", 0) or 0) if online else 0,
                "remaining_min": int(d.get("mc_remaining_time", 0) or 0) if online else 0,
                "nozzle_temp": round(float(d.get("nozzle_temper", 0) or 0), 1) if online else 0,
                "bed_temp": round(float(d.get("bed_temper", 0) or 0), 1) if online else 0,
                "job_name": (clean_job_name(d) or None) if online else None,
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

    job_name_column = True   # passe à False si la migration print_jobs n'est pas encore appliquée
    print_jobs_table = True

    def upsert(self, rows: list[dict]):
        stamp = datetime.now(timezone.utc).isoformat()
        if not self.job_name_column:
            rows = [{k: v for k, v in row.items() if k != "job_name"} for row in rows]
        r = self.session.post(f"{self.url}/rest/v1/printer_status?on_conflict=serial",
                              json=[{**row, "updated_at": stamp} for row in rows], timeout=15)
        if r.status_code == 400 and self.job_name_column and "job_name" in r.text:
            self.job_name_column = False
            log("ℹ️  Colonne printer_status.job_name absente : appliquer la migration "
                "supabase/migrations/20261104120000_print_jobs.sql (nom de la pièce non publié d'ici là)")
            return self.upsert(rows)
        r.raise_for_status()

    def archive_print(self, row: dict):
        """Ajoute une impression à l'archive print_jobs (ignoré si la table n'existe pas encore)."""
        if not self.print_jobs_table:
            return
        r = self.session.post(f"{self.url}/rest/v1/print_jobs", json=row, timeout=15)
        if r.status_code == 404 or (r.status_code == 400 and "print_jobs" in r.text):
            self.print_jobs_table = False
            log("ℹ️  Table print_jobs absente : appliquer la migration supabase/migrations/20261104120000_print_jobs.sql")
            return
        r.raise_for_status()

    access_codes_table = True
    access_codes_retry_at = 0.0
    CODES_RETRY_S = 3600   # table absente : nouvelle vérification toutes les heures (migration appliquée plus tard)

    def access_codes(self, now: float | None = None) -> dict[str, dict]:
        """Codes d'accès saisis dans FabStock : {serial: {access_code, updated_by, updated_at}}."""
        now = time.monotonic() if now is None else now
        if not self.access_codes_table and now < self.access_codes_retry_at:
            return {}
        r = self.session.get(f"{self.url}/rest/v1/printer_access_codes?select=serial,access_code,updated_by,updated_at",
                             timeout=15)
        if r.status_code == 404 or (r.status_code in (400, 401, 403) and "printer_access_codes" in r.text):
            if self.access_codes_table:
                log("ℹ️  Table printer_access_codes absente : appliquer la migration "
                    "supabase/migrations/20261104150000_printer_access_codes.sql (codes saisis dans FabStock "
                    "ignorés ; nouvelle vérification toutes les heures)")
            self.access_codes_table = False
            self.access_codes_retry_at = now + self.CODES_RETRY_S
            return {}
        r.raise_for_status()
        if not self.access_codes_table:
            log("✅ Table printer_access_codes disponible : codes saisis dans FabStock pris en compte")
            self.access_codes_table = True
        return {row["serial"]: row for row in r.json() if row.get("serial") and row.get("access_code")}

    def select_data(self, table: str) -> list[dict]:
        """Tables FabStock (team, machines, reservations…) : une colonne JSON `data` par ligne."""
        r = self.session.get(f"{self.url}/rest/v1/{table}?select=data", timeout=15)
        r.raise_for_status()
        return [row["data"] for row in r.json() if isinstance(row.get("data"), dict)]

    def ping(self):
        r = self.session.get(f"{self.url}/rest/v1/printer_status?select=serial&limit=1", timeout=15)
        r.raise_for_status()


# ─── Notifications ────────────────────────────────────────────────────────────

def parse_dt(value: str) -> datetime | None:
    """Dates FabStock : ISO avec fuseau, ou heure locale sans fuseau (formulaires) → Europe/Paris."""
    try:
        d = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except (AttributeError, ValueError):
        return None
    return d if d.tzinfo else d.replace(tzinfo=PARIS)


def machine_matches(machine: dict, serial: str, printer_name: str) -> bool:
    """Même règle que FabStock : numéro de série, sinon au moins deux mots en commun."""
    if machine.get("serialNumber"):
        return machine["serialNumber"] == serial
    words = lambda s: set(s.lower().replace("(", " ").replace(")", " ").split())
    return len(words(f"{machine.get('name', '')} {machine.get('model', '')}") & words(printer_name)) >= 2


def find_reservation(event: dict, machines: list[dict], reservations: list[dict]) -> dict | None:
    """Réservation (non annulée) de cette imprimante qui chevauche l'impression."""
    ended = datetime.fromtimestamp(event["ended"], timezone.utc)
    started = datetime.fromtimestamp(event["started"], timezone.utc) if event.get("started") else ended - timedelta(hours=1)
    ids = {m.get("id") for m in machines if machine_matches(m, event["serial"], event["name"])}
    for r in reservations:
        start, end = parse_dt(r.get("dateStart", "")), parse_dt(r.get("dateEnd", ""))
        if r.get("machineId") in ids and r.get("status") != "Annulée" and start and end \
                and start <= ended and end >= started:
            return r
    return None


def pick_recipients(event: dict, team: list[dict], reservation: dict | None,
                    roles=NOTIFY_ROLES, include_reserver=NOTIFY_RESERVER) -> list[dict]:
    """Membres des rôles choisis + personne ayant réservé l'imprimante pendant l'impression."""
    out = {}
    for m in team:
        if m.get("role") in roles and "@" in (m.get("email") or ""):
            out[m["email"].lower()] = m
    if include_reserver and reservation:
        who = (reservation.get("reservedBy") or "").strip().lower()
        member = next((m for m in team if (m.get("name") or "").strip().lower() == who), None)
        if member and "@" in (member.get("email") or ""):
            out[member["email"].lower()] = member
    return list(out.values())


def format_event(event: dict, reservation: dict | None = None) -> dict:
    fmt = lambda ts: datetime.fromtimestamp(ts, PARIS).strftime("%d/%m/%Y %H:%M")
    lines = [f"Imprimante : {event['name']}"]
    if event["file"]:
        lines.append(f"Pièce : {event['file']}")
    if event.get("started"):
        minutes = max(0, round((event["ended"] - event["started"]) / 60))
        lines += [f"Début : {fmt(event['started'])}", f"Fin : {fmt(event['ended'])}",
                  f"Durée : {minutes // 60} h {minutes % 60:02d} min"]
    else:
        lines.append(f"Fin : {fmt(event['ended'])}")
    if reservation:
        classe = f" ({reservation['reservedClass']})" if reservation.get("reservedClass") else ""
        lines += [f"Réservation : {reservation.get('reservedBy', '')}{classe}",
                  "Transférer à d'autres personnes : FabStock → Réservations → Impressions archivées"]
    else:
        lines.append("Réservation : aucune — indiquez qui a lancé l'impression dans FabStock, puis transférez-lui ce mail")
    what = f"de la pièce « {event['file']} »" if event["file"] else "en cours"
    piece = f" : {event['file']}" if event["file"] else ""
    if event["kind"] == "finished":
        return {"subject": f"✅ Impression terminée{piece} — {event['name']}",
                "message": f"L'impression {what} est terminée sur {event['name']}. Pensez à retirer la pièce du plateau.",
                "details": "\n".join(lines)}
    lines.append(f"Code erreur : 0x{event['error']:08X}" if event["error"] else "Code erreur : non communiqué")
    return {"subject": f"❌ Impression échouée{piece} — {event['name']}",
            "message": f"L'impression {what} s'est arrêtée sur une erreur sur {event['name']}. Une vérification sur place est nécessaire.",
            "details": "\n".join(lines)}


def format_auth(event: dict) -> dict:
    """Alerte aux Admin : l'imprimante refuse le code d'accès (régénéré sur son écran)."""
    since = datetime.fromtimestamp(event["ended"], PARIS).strftime("%d/%m/%Y %H:%M")
    return {
        "subject": f"🔑 Code d'accès changé — {event['name']}",
        "message": (f"L'imprimante {event['name']} refuse la connexion du pont FabLab : son code d'accès a été "
                    "régénéré. Son statut en direct et ses notifications de fin d'impression sont interrompus "
                    "jusqu'à la saisie du nouveau code."),
        "details": "\n".join([
            f"Imprimante : {event['name']}",
            f"Depuis : {since}",
            "Étape 1 : sur l'écran de l'imprimante, paramètres réseau (mode LAN) → lire le code d'accès (8 caractères)",
            "Étape 2 : FabStock → Machines → fiche de l'imprimante → « Saisir le code d'accès »",
            "Ensuite : le pont se reconnecte seul, le statut revient en une minute environ",
        ]),
    }


def archive_row(event: dict, reservation: dict | None) -> dict:
    iso = lambda ts: datetime.fromtimestamp(ts, timezone.utc).isoformat() if ts else None
    return {
        "printer_serial": event["serial"], "printer_name": event["name"],
        "job_name": event["file"] or None, "result": event["kind"],
        "started_at": iso(event.get("started")), "ended_at": iso(event["ended"]),
        "error_code": f"0x{event['error']:08X}" if event.get("error") else None,
        "reservation_id": reservation.get("id") if reservation else None,
        "reserved_by": reservation.get("reservedBy") if reservation else None,
    }


class Notifier:
    def __init__(self, supabase: Supabase, env=os.environ):
        self.supabase = supabase
        self.service = env.get("EMAILJS_SERVICE_ID", "").strip()
        self.template = env.get("EMAILJS_TEMPLATE_ID", "").strip()
        self.public = env.get("EMAILJS_PUBLIC_KEY", "").strip()
        self.private = env.get("EMAILJS_PRIVATE_KEY", "").strip()
        self.enabled = bool(self.service and self.template and self.public)

    def send(self, to: dict, content: dict):
        body = {
            "service_id": self.service, "template_id": self.template, "user_id": self.public,
            "template_params": {"to_name": to.get("name", ""), "to_email": to["email"], "app_url": APP_URL,
                                "from_name": MAIL_FROM_NAME, **content},
        }
        if self.private:
            body["accessToken"] = self.private
        r = requests.post(EMAILJS_API_URL, json=body, timeout=15)
        if r.status_code != 200:
            raise RuntimeError(f"EmailJS {r.status_code} : {r.text.strip()[:200]}")


    def notify(self, event: dict):
        """Fin d'impression : archive dans print_jobs (toujours), puis mails (fin / échec, si EmailJS est configuré).
        Code d'accès refusé : mail aux Admin seulement, rien n'est archivé."""
        if event["kind"] == "auth":
            return self.notify_auth(event)
        label = {"finished": "terminée", "failed": "échouée", "cancelled": "annulée"}[event["kind"]]
        log(f"🔔 [{event['name']}] impression {label}{' : ' + event['file'] if event['file'] else ''}")
        try:
            reservation = find_reservation(event, self.supabase.select_data("machines"),
                                           self.supabase.select_data("reservations"))
        except requests.RequestException as e:
            log(f"⚠️  Réservation introuvable (lecture Supabase) : {e}")
            reservation = None
        try:
            self.supabase.archive_print(archive_row(event, reservation))
        except requests.RequestException as e:
            log(f"⚠️  Impression non archivée : {e}")
        if event["kind"] == "cancelled" or not self.enabled:
            return  # annulation volontaire : personne à prévenir
        try:
            people = pick_recipients(event, self.supabase.select_data("team"), reservation)
        except requests.RequestException as e:
            log(f"⚠️  Notification impossible (lecture de l'équipe) : {e}")
            return
        content = format_event(event, reservation)
        sent = 0
        for person in people:
            try:
                self.send(person, content)
                sent += 1
            except (requests.RequestException, RuntimeError) as e:
                log(f"⚠️  Mail non envoyé à {person.get('name')} : {e}")
        log(f"📧 [{event['name']}] {sent}/{len(people)} notification(s) envoyée(s)")


    def notify_auth(self, event: dict):
        log(f"🔑 [{event['name']}] code d'accès refusé — à saisir dans FabStock → Machines")
        if not self.enabled:
            return
        try:
            people = pick_recipients(event, self.supabase.select_data("team"), None, include_reserver=False)
        except requests.RequestException as e:
            log(f"⚠️  Alerte « code d'accès » impossible (lecture de l'équipe) : {e}")
            return
        content, sent = format_auth(event), 0
        for person in people:
            try:
                self.send(person, content)
                sent += 1
            except (requests.RequestException, RuntimeError) as e:
                log(f"⚠️  Mail non envoyé à {person.get('name')} : {e}")
        log(f"📧 [{event['name']}] alerte « code d'accès » : {sent}/{len(people)} mail(s) envoyé(s)")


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
            if state.set_auth_error(False):
                log(f"🔑 [{name}] nouveau code d'accès accepté")
            c.subscribe(f"device/{serial}/report", qos=0)
            request_pushall(c, serial)
        elif rc in AUTH_REFUSED:
            # Journalisé une seule fois par incident (le client réessaie seul toutes les minutes)
            if state.set_auth_error(True):
                log(f"❌ [{name}] connexion refusée (code {rc}) — code d'accès changé sur l'imprimante ?")
        else:
            log(f"❌ [{name}] connexion refusée (code {rc})")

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

def apply_access_codes(printers: list[dict], codes: dict[str, dict]) -> list[dict]:
    """Remplace le code des imprimantes pour lesquelles un Admin a saisi un nouveau code dans FabStock.
    Renvoie les imprimantes dont le code a changé."""
    changed = []
    for p in printers:
        row = codes.get(p["serial"])
        if row and row["access_code"] != p["code"]:
            p["code"] = row["access_code"]
            changed.append(p)
            log(f"🔑 [{p['name']}] nouveau code d'accès reçu de FabStock"
                f"{' (saisi par ' + row['updated_by'] + ')' if row.get('updated_by') else ''}")
    return changed


def run(printers: list[dict], supabase: Supabase, stop: threading.Event, notifier: "Notifier | None" = None):
    started = time.monotonic()
    states = {p["serial"]: PrinterState(p["serial"], p["name"], started) for p in printers}
    clients = {}

    def fetch_codes():
        try:
            return supabase.access_codes()
        except requests.RequestException as e:
            log(f"⚠️  Codes d'accès FabStock illisibles : {e}")
            return {}

    def connect(p):
        c = make_client(p, states[p["serial"]])
        log(f"🔌 [{p['name']}] connexion à {p['ip']}:{MQTT_PORT}…")
        c.connect_async(p["ip"], MQTT_PORT, keepalive=60)  # réessaie seul si injoignable
        c.loop_start()
        clients[p["serial"]] = c

    apply_access_codes(printers, fetch_codes())  # un code saisi dans FabStock prime sur le fichier de configuration
    for p in printers:
        connect(p)

    last_poll, last_codes, last_states = 0.0, time.monotonic(), {}
    try:
        while not stop.is_set():
            now = time.monotonic()
            if now - last_codes >= CODE_POLL_S:
                for p in apply_access_codes(printers, fetch_codes()):
                    old = clients.pop(p["serial"])
                    old.disconnect()
                    old.loop_stop()
                    connect(p)
                last_codes = now
            if now - last_poll >= POLL_S:
                for serial, c in clients.items():
                    if c.is_connected():
                        request_pushall(c, serial)
                last_poll = now

            for s in states.values():
                for event in s.pop_events():
                    if notifier:  # en arrière-plan : un envoi lent ne retarde pas les statuts
                        threading.Thread(target=notifier.notify, args=(event,), daemon=True).start()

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
    print("── Notifications (EmailJS)")
    notifier = Notifier(supabase) if supabase else None
    if not notifier or not notifier.enabled:
        print("   ⚪ désactivées (EMAILJS_SERVICE_ID / TEMPLATE_ID / PUBLIC_KEY non renseignés)")
    else:
        try:
            team = supabase.select_data("team")
            people = [m["name"] for m in team if m.get("role") in NOTIFY_ROLES and "@" in (m.get("email") or "")]
            print(f"   ✅ configurées — destinataires ({', '.join(sorted(NOTIFY_ROLES))}) : {', '.join(people) or 'aucun ❗'}")
            if NOTIFY_RESERVER:
                print("      + la personne qui a réservé l'imprimante pendant l'impression")
        except requests.RequestException as e:
            print(f"   ❌ lecture de l'équipe impossible : {e}"); ok = False
    print("── Résultat :", "tout est prêt ✅" if ok else "à corriger ❌")
    return ok


def test_email(supabase: Supabase) -> bool:
    """Envoie une notification d'exemple aux destinataires configurés (rôles)."""
    notifier = Notifier(supabase)
    if not notifier.enabled:
        print("❌ EmailJS non configuré dans /etc/fabstock-bridge.env"); return False
    now = time.time()
    event = {"kind": "finished", "serial": "TEST", "name": "Imprimante de test", "file": "test_notification.3mf",
             "started": now - 5400, "ended": now, "error": 0}
    people = pick_recipients(event, supabase.select_data("team"), None, include_reserver=False)
    content = format_event(event)
    content["subject"] = "🧪 Test — " + content["subject"]
    ok = bool(people)
    for p in people:
        try:
            notifier.send(p, content); print(f"   ✅ envoyé à {p['name']} <{p['email']}>")
        except (requests.RequestException, RuntimeError) as e:
            print(f"   ❌ {p['name']} : {e}"); ok = False
    if not people:
        print("❌ aucun destinataire : aucun membre de rôle " + ", ".join(sorted(NOTIFY_ROLES)) + " avec un e-mail")
    return ok


def main():
    printers = load_printers()
    url, key = os.environ.get("SUPABASE_URL", ""), os.environ.get("SUPABASE_SERVICE_KEY", "")
    supabase = Supabase(url, key) if url and key else None

    if "--test-email" in sys.argv:
        if supabase is None:
            raise SystemExit("❌ SUPABASE_URL / SUPABASE_SERVICE_KEY manquants")
        sys.exit(0 if test_email(supabase) else 1)
    if "--check" in sys.argv:
        sys.exit(0 if check(printers, supabase) else 1)
    if supabase is None or not printers:
        raise SystemExit("❌ Configuration incomplète — lancez avec --check pour le détail")

    stop = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())
    notifier = Notifier(supabase)
    log(f"🚀 Pont FabStock démarré : {len(printers)} imprimante(s), statut toutes les {POLL_S} s, "
        f"notifications {'activées' if notifier.enabled else 'désactivées'}")
    run(printers, supabase, stop, notifier)
    log("👋 Arrêt du pont")


if __name__ == "__main__":
    main()
