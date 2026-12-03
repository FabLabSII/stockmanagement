#!/usr/bin/env python3
"""
FabStock SII — Pont Bambu Lab → Supabase (Raspberry Pi au FabLab)

Tourne en permanence sur un Raspberry Pi branché au réseau du lycée :
  • se connecte en MQTT local (port 8883, TLS) à chaque imprimante en mode LAN ;
  • écrit leur statut dans la table Supabase `printer_status` (HTTPS 443) ;
  • rafraîchit chaque ligne au moins toutes les HEARTBEAT_S secondes : si `updated_at`
    vieillit, FabStock sait que le pont est hors ligne ;
  • lit dès son démarrage le fichier .3mf de chaque impression (FTPS local, port 990) : vignette du
    plateau (stockage Supabase print-thumbnails), objets, titre, filament prévu ;
  • photographie le plateau pendant chaque impression (caméra, RTSPS local port 322, ffmpeg) et archive
    la dernière image à la fin : stockage Supabase print-photos, avec les photos ajoutées dans FabStock.

Aucun compte ni token Bambu : seulement l'IP et le code d'accès affichés sur l'imprimante.

Configuration : variables d'environnement (fichier /etc/fabstock-bridge.env via systemd)
    BAMBU_SERIAL_1, BAMBU_NAME_1, BAMBU_IP_1, BAMBU_ACCESS_CODE_1   (puis _2, _3…)
    SUPABASE_URL, puis l'accès à Supabase :
      SUPABASE_BRIDGE_EMAIL, SUPABASE_BRIDGE_PASSWORD, SUPABASE_ANON_KEY   compte du pont, accès limité (conseillé)
      ou SUPABASE_SERVICE_KEY                                            clé service_role, accès complet
    POLL_S=30           demande de statut complet à chaque imprimante
    STALE_S=90          sans message depuis ce délai → imprimante OFFLINE
    HEARTBEAT_S=60      ré-écriture minimale même sans changement
    CODE_POLL_S=60      relecture des codes d'accès saisis par les Admin dans FabStock (table
                        printer_access_codes) : un nouveau code y remplace celui de ce fichier
    COMMAND_POLL_S=5    lecture des commandes envoyées par les Admin depuis FabStock (table
                        printer_commands : pause, reprise, arrêt, éclairage)
    COMMAND_TTL_S=120   une commande plus ancienne (pont indisponible entre-temps) expire sans être exécutée
    HTTPS_PROXY=...     si le réseau du lycée impose un proxy (lu par requests)
    EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, EMAILJS_PUBLIC_KEY, EMAILJS_PRIVATE_KEY
                        mail en fin / échec d'impression (vides : notifications désactivées)
    CAMERA_PHOTO=1      photo réelle du plateau en fin d'impression (caméra, option « LAN Only Liveview »
                        de l'imprimante, ffmpeg requis) ; 0 pour la désactiver. Prise pendant l'impression,
                        au début d'une couche (au plus toutes les CAMERA_INTERVAL_S=120 s, et aux deux
                        dernières couches) : la dernière est archivée à la fin
    NOTIFY_ROLES=Admin  rôles prévenus (séparés par des virgules), ainsi que la personne qui a réservé
                        l'imprimante (NOTIFY_RESERVER=0 pour ne pas la prévenir). Les Admin transfèrent
                        ensuite le mail depuis FabStock à d'autres personnes s'ils le souhaitent.

Usage :
    python3 bambu_bridge.py            # service permanent
    python3 bambu_bridge.py --check    # diagnostic réseau et configuration, puis quitte
    python3 bambu_bridge.py --check --env /etc/fabstock-bridge.env
    python3 bambu_bridge.py --test-email --env /etc/fabstock-bridge.env   # mail d'essai aux admins
    python3 bambu_bridge.py --test-photo --env /etc/fabstock-bridge.env   # photo d'essai → /tmp/fabstock-photo-*.jpg
"""

import ftplib
import io
import json
import os
import re
import shutil
import signal
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime, timezone, timedelta
from urllib.parse import quote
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
COMMAND_POLL_S = int(os.environ.get("COMMAND_POLL_S", "5"))  # commandes envoyées depuis FabStock
COMMAND_TTL_S = int(os.environ.get("COMMAND_TTL_S", "120"))
ACK_WAIT_S = 20   # délai d'attente de l'accusé de réception de l'imprimante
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
CONTROL_COMMANDS = ("pause", "resume", "stop", "light_on", "light_off")
# Fichier .3mf de l'impression lu dès le démarrage (vignette, objets) : nouvel essai chaque minute
# tant qu'il n'est pas lisible (impression Cloud encore en téléchargement…), 10 essais au plus
FILE_RETRY_S = 60
FILE_MAX_TRIES = 10
# Photo réelle du plateau à la fin de chaque impression (caméra de l'imprimante, flux local RTSPS)
CAMERA_PHOTO = os.environ.get("CAMERA_PHOTO", "1") != "0"
CAMERA_PORT = int(os.environ.get("BAMBU_CAMERA_PORT", "322"))
# Photos prises PENDANT l'impression, au début d'une couche : à la fin, la X1C descend le plateau tout en bas
# (G-code de fin) avant d'annoncer FINISH, la pièce sort alors du champ de la caméra
CAMERA_INTERVAL_S = float(os.environ.get("CAMERA_INTERVAL_S", "120"))   # au plus une photo toutes les 2 min
CAMERA_LAYER_WINDOW_S = 30   # photo seulement dans les 30 s qui suivent un changement de couche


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
    """Fusionne les rapports MQTT (certains rapports ne contiennent que les champs modifiés) et calcule le statut."""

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
        self.acks: dict[str, dict] = {}   # accusés de réception des commandes : {sequence_id: réponse}
        self.stopped_by: str | None = None  # arrêt demandé depuis FabStock (par qui)
        self.job_slots: dict[str, dict] = {}   # bobines vues pendant l'impression (état au début, « end » à la fin)
        self.job_used: list[str] = []          # emplacements utilisés pendant l'impression
        self.job_span: dict[str, list[int]] = {}   # avancement (%) au début et à la fin de l'utilisation de chaque emplacement
        self.job_percent = 0                   # avancement maximal observé
        self.job_layer: int | None = None      # couche en cours (dernière transmise pendant l'impression)
        self.job_total_layers = 0
        self.layer_changed_at = 0.0            # time.monotonic() du dernier changement de couche
        # Photos de la caméra pendant l'impression : la plus récente est archivée à la fin
        self.job_photo: bytes | None = None
        self.job_photo_at: float | None = None   # heure (epoch) de cette photo
        self.photo_layer: int | None = None      # couche de la dernière photo
        self.photo_last_at, self.photo_busy, self.photo_paused = 0.0, False, False
        # Fichier de l'impression : clé (chemin de la vignette sans extension), contenu publié (vignette,
        # objets…) de l'impression en cours ou de la dernière imprimée, essais de lecture
        self.job_key: str | None = None
        self.job_meta: dict | None = None
        self.file_tries, self.file_next_try, self.file_busy = 0, 0.0, False
        self.lock = threading.Lock()

    def record_ack(self, message: dict) -> bool:
        """Réponse de l'imprimante à une commande FabStock ({"print"|"system": {sequence_id, result…}})."""
        for part in ("print", "system"):
            d = message.get(part)
            if isinstance(d, dict) and d.get("command") in ("pause", "resume", "stop", "ledctrl") \
                    and "result" in d and str(d.get("sequence_id", "")).startswith("fabstock-"):
                with self.lock:
                    self.acks[str(d["sequence_id"])] = d
                return True
        return False

    def pop_ack(self, seq: str) -> dict | None:
        with self.lock:
            return self.acks.pop(seq, None)

    def light(self) -> str | None:
        """Éclairage de la chambre (« on » / « off »), None si l'imprimante n'en signale pas."""
        for led in self.data.get("lights_report") or []:
            if isinstance(led, dict) and led.get("node") == "chamber_light" and led.get("mode") in ("on", "off"):
                return led["mode"]
        return None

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
            merge_report(self.data, report)
            self.last_msg = now
            after = self.data.get("gcode_state")
            if after in ACTIVE_STATES and self.job_started is None:
                self.job_started = wall
                self.job_slots, self.job_used, self.job_span, self.job_percent = {}, [], {}, 0
                # Heure de début donnée par l'imprimante : même clé si le pont redémarre pendant l'impression
                try:
                    start = int(float(self.data.get("gcode_start_time") or 0)) or int(wall)
                except (TypeError, ValueError):
                    start = int(wall)
                self.job_key = f"{re.sub(r'[^A-Za-z0-9]', '', self.serial) or 'imprimante'}/{start}"
                self.job_meta = None
                self.file_tries, self.file_next_try, self.file_busy = 0, 0.0, False
                self.job_layer, self.job_total_layers = None, 0
                self._reset_photos()
            if after == "RUNNING":
                self.photo_paused = False   # reprise : la prochaine pause sera photographiée
            # Couche en cours : lue dans le rapport lui-même (jamais une valeur restée de l'impression précédente)
            if after in ("RUNNING", "PAUSE", "PAUSED"):
                try:
                    if "layer_num" in report:
                        layer = max(0, int(report["layer_num"]))
                        if layer != self.job_layer:
                            self.layer_changed_at = now
                        self.job_layer = layer
                    if "total_layer_num" in report:
                        self.job_total_layers = max(0, int(report["total_layer_num"]))
                except (TypeError, ValueError):
                    pass
            if after in ACTIVE_STATES:
                self._track_job()
            if before in ACTIVE_STATES and after in ("FINISH", "FAILED"):
                self.events.append(self._event(after, wall))
                self.job_started = None
                self.stopped_by = None
                self.job_slots, self.job_used, self.job_span, self.job_percent = {}, [], {}, 0
                self.job_layer, self.job_total_layers = None, 0
                self._reset_photos()

    def _reset_photos(self):
        self.job_photo, self.job_photo_at, self.photo_layer = None, None, None
        self.photo_last_at, self.photo_busy, self.photo_paused = 0.0, False, False

    def photo_request(self, now: float) -> str | None:
        """Photo du plateau à prendre maintenant (clé de l'impression), sinon None. Uniquement pendant
        l'impression, au début d'une couche (le plateau est alors à sa place ; pendant le G-code de fin, l'état
        reste RUNNING mais la couche ne change plus) : au plus toutes les CAMERA_INTERVAL_S, et toujours aux deux
        dernières couches ; une photo à chaque mise en pause."""
        with self.lock:
            state = self.data.get("gcode_state")
            if self.job_started is None or not self.job_key or self.photo_busy:
                return None
            if state in ("PAUSE", "PAUSED"):
                if self.photo_paused:
                    return None
                self.photo_paused = True
            elif state == "RUNNING":
                layer = self.job_layer
                if layer is None or layer == self.photo_layer or now - self.layer_changed_at > CAMERA_LAYER_WINDOW_S:
                    return None
                last_layers = bool(self.job_total_layers) and layer >= self.job_total_layers - 1
                if self.photo_layer is not None and not last_layers and now - self.photo_last_at < CAMERA_INTERVAL_S:
                    return None
                self.photo_layer = layer
            else:
                return None
            self.photo_busy, self.photo_last_at = True, now
            return self.job_key

    def photo_result(self, key: str, image: bytes | None, wall: float | None = None):
        """Photo prise : gardée si l'impression est toujours en cours (sinon le plateau a pu descendre)."""
        with self.lock:
            if key != self.job_key:
                return
            self.photo_busy = False
            if image and self.job_started is not None:
                self.job_photo, self.job_photo_at = image, time.time() if wall is None else wall

    def _track_job(self):
        """Pendant une impression : bobines au début et à la fin, emplacements utilisés, avancement."""
        d = self.data
        try:
            percent = int(d.get("mc_percent", 0) or 0)
        except (TypeError, ValueError):
            percent = 0
        for spool in ams_spools(d):
            slot = spool["slot"]
            snap = {k: v for k, v in spool.items() if k != "active"}
            if slot not in self.job_slots or self.job_slots[slot].get("uuid") != snap.get("uuid"):
                self.job_slots[slot] = dict(snap)   # nouvelle bobine dans cet emplacement : nouveau départ
            self.job_slots[slot]["end"] = snap
            if spool["active"] and d.get("gcode_state") == "RUNNING":
                if slot not in self.job_used:
                    self.job_used.append(slot)
                span = self.job_span.setdefault(slot, [percent, percent])
                span[1] = max(span[1], percent)
        self.job_percent = max(self.job_percent, percent)

    def _event(self, state: str, wall: float) -> dict:
        d = self.data
        error = int(d.get("print_error", 0) or 0)
        kind = "finished" if state == "FINISH" else \
            "cancelled" if error == CANCELLED_ERROR or self.stopped_by else "failed"
        try:  # heure de début fournie par l'imprimante (epoch en secondes), sinon celle observée
            started = float(d.get("gcode_start_time") or 0) or self.job_started
        except (TypeError, ValueError):
            started = self.job_started
        return {
            "kind": kind, "serial": self.serial, "name": self.name,
            "file": clean_job_name(d),
            "started": started, "ended": wall, "error": error,
            **({"stopped_by": self.stopped_by} if self.stopped_by and state != "FINISH" else {}),
            "job": {"slots": {k: dict(v) for k, v in self.job_slots.items()}, "used": list(self.job_used),
                    "span": {k: list(v) for k, v in self.job_span.items()}},
            "percent": 100 if state == "FINISH" else self.job_percent,
            "gcode_file": d.get("gcode_file") or "", "subtask": d.get("subtask_name") or "",
            "key": self.job_key, "meta": self.job_meta,
            "layer": self.job_layer, "total_layers": self.job_total_layers,
            "photo_image": self.job_photo, "photo_at": self.job_photo_at,
            # Objets annulés pendant l'impression (identifiants, depuis l'écran ou Bambu Studio)
            "skipped_ids": [str(i) for i in d.get("s_obj") or [] if isinstance(i, (int, str))],
        }

    def file_request(self, now: float) -> dict | None:
        """Lecture du fichier de l'impression en cours à lancer maintenant (None : rien à faire)."""
        with self.lock:
            d = self.data
            if self.job_started is None or self.job_meta is not None or self.file_busy or not self.job_key \
                    or self.file_tries >= FILE_MAX_TRIES or now < self.file_next_try \
                    or not (d.get("gcode_file") or d.get("subtask_name")):
                return None
            self.file_busy = True
            self.file_tries += 1
            self.file_next_try = now + FILE_RETRY_S
            return {"key": self.job_key, "gcode_file": d.get("gcode_file") or "",
                    "subtask": d.get("subtask_name") or "", "last_try": self.file_tries >= FILE_MAX_TRIES}

    def file_result(self, key: str, meta: dict | None):
        """Résultat d'une lecture du fichier : publié s'il concerne toujours l'impression en cours (ou la dernière)."""
        with self.lock:
            if key != self.job_key:
                return
            self.file_busy = False
            if meta is not None:
                self.job_meta = meta

    def pop_events(self) -> list[dict]:
        with self.lock:
            events, self.events = self.events, []
            return events

    def payload(self, now: float) -> dict | None:
        """Statut à écrire ; None pendant le délai de grâce du démarrage (pas encore de rapport)."""
        with self.lock:
            if self.auth_error:
                return {"serial": self.serial, "name": self.name, "state": AUTH_ERROR_STATE, "percent": 0,
                        "remaining_min": 0, "nozzle_temp": 0, "bed_temp": 0, "job_name": None, "light": None,
                        "ams": None, "job_meta": None, "source": SOURCE}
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
                "light": self.light() if online else None,
                "ams": (ams_spools(d) or None) if online else None,
                "job_meta": self.job_meta if online else None,
                "source": SOURCE,
            }

    def should_push(self, payload: dict, now: float) -> bool:
        return payload != self.last_pushed or now - self.last_push_at >= HEARTBEAT_S


# ─── Bobines (AMS) et filament consommé ───────────────────────────────────────

NO_UUID = "0" * 32
FTP_PORT = int(os.environ.get("BAMBU_FTP_PORT", "990"))
MAX_3MF_BYTES = 150 * 1024 * 1024


def merge_report(data: dict, report: dict):
    """Fusionne un rapport MQTT. L'AMS est fusionné bobine par bobine : certains rapports
    ne contiennent que les champs modifiés, il ne faut pas perdre le reste de l'AMS."""
    for key, value in report.items():
        if key == "ams" and isinstance(value, dict) and isinstance(data.get("ams"), dict):
            old = data["ams"]
            merged = {**old, **{k: v for k, v in value.items() if k != "ams"}}
            if isinstance(value.get("ams"), list):
                # Union par identifiant : un rapport partiel ne mentionne que les unités / bobines modifiées
                units = {str(u.get("id")): u for u in old.get("ams") or [] if isinstance(u, dict)}
                for unit in value["ams"]:
                    if not isinstance(unit, dict):
                        continue
                    uid = str(unit.get("id"))
                    before = units.get(uid, {})
                    new_unit = {**before, **unit}
                    if isinstance(unit.get("tray"), list):
                        trays = {str(t.get("id")): t for t in before.get("tray") or [] if isinstance(t, dict)}
                        for t in unit["tray"]:
                            if isinstance(t, dict):
                                tid = str(t.get("id"))
                                # Emplacement vidé : l'imprimante n'envoie plus que son identifiant
                                trays[tid] = t if set(t) <= {"id"} else {**trays.get(tid, {}), **t}
                        new_unit["tray"] = sorted(trays.values(), key=lambda t: int(t.get("id", 0)) if str(t.get("id", "0")).isdigit() else 0)
                    units[uid] = new_unit
                merged["ams"] = sorted(units.values(), key=lambda u: int(u.get("id", 0)) if str(u.get("id", "0")).isdigit() else 0)
            elif "ams" in old:
                merged["ams"] = old["ams"]
            data["ams"] = merged
        elif key == "vt_tray" and isinstance(value, dict) and isinstance(data.get("vt_tray"), dict):
            data["vt_tray"] = {**data["vt_tray"], **value}
        else:
            data[key] = value


def _spool(tray: dict, slot: str, active: bool) -> dict | None:
    kind = (tray.get("tray_type") or "").strip()
    if not kind:
        return None   # emplacement vide
    try:
        remain = int(tray.get("remain", -1))
    except (TypeError, ValueError):
        remain = -1
    try:
        weight = int(float(tray.get("tray_weight") or 0)) or None
    except (TypeError, ValueError):
        weight = None
    uuid = (tray.get("tray_uuid") or "").strip().upper()
    color = (tray.get("tray_color") or "").strip()[:6].upper()
    return {
        "slot": slot, "type": kind, "brand": (tray.get("tray_sub_brands") or "").strip() or None,
        "color": color if re.fullmatch(r"[0-9A-F]{6}", color) else None,
        # 0 = niveau inconnu : support externe, bobine sans puce RFID, ou option AMS « Mise à jour de la
        # capacité restante » désactivée. Les imprimantes envoient alors 0 (ou -1) : jamais une vraie mesure.
        "remain": remain if 0 < remain <= 100 else None,
        "uuid": uuid if uuid and uuid != NO_UUID else None,   # bobine Bambu à puce RFID
        "weight": weight, "active": active,
    }


def active_slot(data: dict) -> str | None:
    """Emplacement en cours d'utilisation : « A1 »…« D4 » (AMS), « Ext » (support externe), None."""
    try:
        now = int((data.get("ams") or {}).get("tray_now", 255))
    except (TypeError, ValueError):
        return None
    if now == 254:
        return "Ext"
    if 0 <= now < 64:
        return f"{chr(65 + now // 4)}{now % 4 + 1}"
    return None


def ams_spools(data: dict) -> list[dict]:
    """Bobines chargées (AMS puis support externe), au format publié dans printer_status.ams."""
    current, out = active_slot(data), []
    for unit in (data.get("ams") or {}).get("ams") or []:
        try:
            letter = chr(65 + int(unit.get("id", 0)))
        except (TypeError, ValueError):
            continue
        for tray in unit.get("tray") or []:
            try:
                slot = f"{letter}{int(tray.get('id', 0)) + 1}"
            except (TypeError, ValueError):
                continue
            spool = _spool(tray, slot, slot == current)
            if spool:
                out.append(spool)
    if isinstance(data.get("vt_tray"), dict):
        spool = _spool(data["vt_tray"], "Ext", current == "Ext")
        if spool:
            out.append(spool)
    return out


class ImplicitFTPS(ftplib.FTP_TLS):
    """FTPS implicite (port 990) des imprimantes Bambu, avec réutilisation de la session TLS
    sur le canal de données (exigée par leur serveur)."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._sock = None

    @property
    def sock(self):
        return self._sock

    @sock.setter
    def sock(self, value):
        if value is not None and not isinstance(value, ssl.SSLSocket):
            value = self.context.wrap_socket(value, server_hostname=self.host)
        self._sock = value

    def ntransfercmd(self, cmd, rest=None):
        conn, size = ftplib.FTP.ntransfercmd(self, cmd, rest)
        if self._prot_p:
            conn = self.context.wrap_socket(conn, server_hostname=self.host, session=self.sock.session)
        return conn, size


def file_candidates(gcode_file: str, subtask: str) -> list[str]:
    """Emplacements probables du fichier de l'impression sur la carte de l'imprimante."""
    out = []
    g = (gcode_file or "").strip().replace("\\", "/")
    if g.lower().endswith(".3mf") and not g.startswith("/data/"):
        g = re.sub(r"^/?sdcard/", "/", g)
        out.append(g if g.startswith("/") else "/" + g)
    name = (subtask or "").strip()
    if name:
        base = re.sub(r"(\.gcode)?\.3mf$", "", name, flags=re.I)
        for folder in ("/", "/cache/", "/model/"):
            for ext in (".gcode.3mf", ".3mf"):
                out.append(f"{folder}{base}{ext}")
    return list(dict.fromkeys(out))


def plate_index(gcode_file: str) -> int | None:
    m = re.search(r"plate_(\d+)\.gcode", gcode_file or "")
    return int(m.group(1)) if m else None


def _num(value) -> float | None:
    try:
        n = float(value)
    except (TypeError, ValueError):
        return None
    return n if n == n and n not in (float("inf"), float("-inf")) else None


def _plate_index(pl) -> int | None:
    for md in pl.findall("metadata"):
        if md.get("key") == "index":
            n = _num(md.get("value"))
            return int(n) if n is not None else None
    return None


def _choose_plate(root, plate: int | None):
    """Plateau imprimé : celui du numéro donné, sinon le premier qui a du filament (ou l'unique plateau)."""
    plates = root.findall("plate")
    chosen = next((pl for pl in plates if plate is not None and _plate_index(pl) == plate), None)
    if chosen is None:
        with_filament = [pl for pl in plates if pl.findall("filament")]
        chosen = with_filament[0] if with_filament else (plates[0] if len(plates) == 1 else None)
    return chosen


def clean_object_name(name: str | None) -> str:
    """Nom d'un objet du plateau, sans extension de fichier (« support_moteur.stl » → « support_moteur »)."""
    name = re.sub(r"\.(stl|step|stp|obj|3mf|amf)$", "", (name or "").strip(), flags=re.I)
    return name.strip()[:80]


MAX_OBJECT_GROUPS = 40


def parse_plate(xml_bytes: bytes, plate: int | None = None) -> dict:
    """Plateau imprimé (Metadata/slice_info.config du .3mf) : numéro, filaments (type, couleur, grammes,
    mètres), objets (nom et nombre d'exemplaires), durée et masse prévues par le trancheur."""
    root = ET.fromstring(xml_bytes)
    out = {"index": None, "filaments": [], "objects": [], "object_count": 0, "object_ids": {},
           "prediction_min": None, "weight_g": None}
    chosen = _choose_plate(root, plate)
    if chosen is None:
        return out
    out["index"] = _plate_index(chosen)
    md = {m.get("key"): m.get("value") for m in chosen.findall("metadata")}
    seconds, weight = _num(md.get("prediction")), _num(md.get("weight"))
    out["prediction_min"] = max(1, round(seconds / 60)) if seconds and seconds > 0 else None
    out["weight_g"] = round(weight, 1) if weight and weight > 0 else None
    for f in chosen.findall("filament"):
        grams, meters = _num(f.get("used_g") or 0), _num(f.get("used_m") or 0)
        if grams is None or meters is None or (grams <= 0 and meters <= 0):
            continue
        color = (f.get("color") or "").lstrip("#")[:6].upper()
        fid = _num(f.get("id"))
        out["filaments"].append({**({"id": int(fid)} if fid is not None else {}),
                                 "type": (f.get("type") or "").strip() or None,
                                 "color": color if re.fullmatch(r"[0-9A-F]{6}", color) else None,
                                 "used_g": round(grams, 2), "used_m": round(meters, 2)})
    groups: dict[str, dict] = {}
    for ob in chosen.findall("object"):
        if (ob.get("skipped") or "").strip().lower() == "true":
            continue   # objet écarté dès le tranchage : il n'est pas imprimé
        name = clean_object_name(ob.get("name")) or "Objet"
        out["object_count"] += 1
        if name not in groups:
            if len(groups) >= MAX_OBJECT_GROUPS:
                continue
            groups[name] = {"name": name, "count": 0}
        groups[name]["count"] += 1
        if ob.get("identify_id"):
            out["object_ids"][str(ob.get("identify_id")).strip()] = name
    out["objects"] = list(groups.values())
    return out


def parse_slice_info(xml_bytes: bytes, plate: int | None = None) -> list[dict]:
    """Filaments d'un plateau (Metadata/slice_info.config du .3mf) : type, couleur, grammes, mètres."""
    return parse_plate(xml_bytes, plate)["filaments"]


def parse_model_settings(xml_bytes: bytes, plate: int | None) -> dict:
    """Nom du plateau donné dans Bambu Studio et fichier de sa vignette (Metadata/model_settings.config)."""
    plates = ET.fromstring(xml_bytes).findall("plate")
    for pl in plates:
        md = {m.get("key"): m.get("value") for m in pl.findall("metadata")}
        pid = _num(md.get("plater_id"))
        if (plate is None and len(plates) == 1) or (pid is not None and int(pid) == plate):
            return {"plate_name": (md.get("plater_name") or "").strip()[:80] or None,
                    "thumbnail_file": (md.get("thumbnail_file") or "").strip().lstrip("/") or None,
                    "gcode_file": (md.get("gcode_file") or "").strip().lstrip("/") or None}
    return {}


def parse_project_metadata(stream) -> dict:
    """Titre et auteur du projet (3D/3dmodel.model) : seulement l'en-tête, sans lire les maillages."""
    out = {}
    for event, el in ET.iterparse(stream, events=("start", "end")):
        tag = el.tag.rsplit("}", 1)[-1]
        if event == "start" and tag in ("resources", "build"):
            break
        if event == "end" and tag == "metadata":
            key = {"Title": "title", "Designer": "designer"}.get(el.get("name") or "")
            text = re.sub(r"\s+", " ", el.text or "").strip()[:120]
            if key and text:
                out[key] = text
            el.clear()
    return out


GCODE_E = re.compile(rb"\sE(-?\d*\.?\d+)")
GCODE_TOOL = re.compile(rb"T(\d+)")
GCODE_LAYER = re.compile(rb"M73\s+L(\d+)")
MAX_TOOLS = 64     # T0…T63 : filaments du fichier
UNLOAD_TOOL = 255  # T255 : filament déchargé (fin d'impression)
# T1000, T1100… (G-code de démarrage Bambu) : changements de repère (buse, lidar), pas de filament → ignorés


def parse_gcode_layers(stream) -> dict | None:
    """Filament poussé (mm) par filament (T0, T1… = filaments 1, 2… du fichier) et par couche, d'après le
    G-code du plateau. Couche 0 = démarrage (purge…) ; couches 1…N repérées par « M73 L<n> » (Bambu Studio,
    numéro affiché et transmis par l'imprimante), sinon par « ; CHANGE_LAYER ». Rétractions comprises
    (elles s'annulent avec le retour du filament). Renvoie {"layers": [{outil: mm}, …], "count": N} ou None."""
    relative, last_e = True, 0.0
    tool, seen_tool = None, False
    by_m73: list[dict] = [{}]
    by_cl: list[dict] = [{}]
    cur = by_m73[0]
    for raw in stream:
        if raw.startswith(b";"):
            if raw.startswith(b"; CHANGE_LAYER"):
                by_cl.append({})
            continue
        line = raw.split(b";", 1)[0].strip()
        if not line:
            continue
        first = line[:1]
        if first == b"G":
            if b"E" not in line:
                continue
            cmd = line.split(None, 1)[0]
            m = GCODE_E.search(line)
            if not m:
                continue
            e = float(m.group(1))
            if cmd == b"G92":
                last_e = e
                continue
            if cmd not in (b"G1", b"G0", b"G2", b"G3"):
                continue
            if relative:
                d = e
            else:
                d, last_e = e - last_e, e
            if d:
                key = tool if tool is not None else -1
                cur[key] = cur.get(key, 0.0) + d
                seg = by_cl[-1]
                seg[key] = seg.get(key, 0.0) + d
        elif first == b"M":
            cmd = line.split(None, 1)[0]
            if cmd == b"M83":
                relative = True
            elif cmd == b"M82":
                relative = False
            elif cmd == b"M73":
                m = GCODE_LAYER.match(line)
                if m:
                    n = int(m.group(1))
                    while len(by_m73) <= n:
                        by_m73.append({})
                    cur = by_m73[n]
        elif first == b"T":
            m = GCODE_TOOL.match(line)
            if m:
                n = int(m.group(1))
                if n < MAX_TOOLS:
                    tool, seen_tool = n, True
                elif n == UNLOAD_TOOL:
                    tool = None
    table = by_m73 if len(by_m73) > 1 else by_cl if len(by_cl) > 1 else None
    if table is None:
        return None
    # Aucun changement de filament : tout est au filament 1 ; sinon, ce qui précède le premier est écarté
    layers = [{(0 if k == -1 else k): v for k, v in seg.items()} if not seen_tool
              else {k: v for k, v in seg.items() if k != -1} for seg in table]
    if not any(v > 0 for seg in layers for v in seg.values()):
        return None
    return {"layers": layers, "count": len(layers) - 1}


def gcode_consumption(gcode: dict | None, filaments: list[dict], layer: int | None,
                      total_layers: int = 0) -> tuple[list[dict], str] | None:
    """Impression arrêtée pendant la couche `layer` : filament réellement poussé jusque-là (couches finies,
    plus la moitié de la couche en cours), filament par filament, converti avec les grammes et mètres prévus
    par le trancheur. Renvoie (filaments consommés, provenance) ou None si le calcul n'est pas sûr
    (G-code absent, autre nombre de couches que l'impression, filaments non numérotés)."""
    if not gcode or not filaments or layer is None or layer < 0:
        return None
    count, layers = gcode["count"], gcode["layers"]
    if total_layers and abs(total_layers - count) > 1:
        return None   # le G-code lu n'est pas celui de cette impression
    out = []
    for f in filaments:
        if f.get("id") is None:
            return None
        t = int(f["id"]) - 1
        total = sum(seg.get(t, 0.0) for seg in layers)
        if total <= 0:
            return None   # filament prévu mais jamais poussé dans ce G-code : numérotation inattendue
        done = total if layer > count else \
            sum(seg.get(t, 0.0) for seg in layers[:layer]) + 0.5 * layers[layer].get(t, 0.0)
        frac = min(1.0, max(0.0, done / total))
        grams = round(f["used_g"] * frac, 2)
        if grams >= 0.05:
            out.append({**f, "used_g": grams, "used_m": round(f["used_m"] * frac, 2)})
    return out, f"gcode (couche {min(layer, count)}/{count})"


PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
THUMB_MAX_BYTES = 1_900_000   # limite du stockage print-thumbnails : 2 Mo


def read_3mf(source, plate: int | None) -> dict:
    """Contenu utile du .3mf d'une impression (octets ou fichier ouvert) : filaments, objets, titre, plateau,
    vignette (PNG) et filament poussé couche par couche (G-code).
    Seul slice_info.config est indispensable ; le reste est facultatif (fichier d'un autre trancheur…)."""
    with zipfile.ZipFile(io.BytesIO(source) if isinstance(source, (bytes, bytearray)) else source) as z:
        names = set(z.namelist())
        info = parse_plate(z.read("Metadata/slice_info.config") if "Metadata/slice_info.config" in names
                           else b"<config/>", plate)
        idx = info["index"] or plate
        settings, project, thumb = {}, {}, None
        if "Metadata/model_settings.config" in names:
            try:
                settings = parse_model_settings(z.read("Metadata/model_settings.config"), idx)
            except (ET.ParseError, zipfile.BadZipFile, OSError, ValueError):
                settings = {}
        if "3D/3dmodel.model" in names:
            try:
                with z.open("3D/3dmodel.model") as f:
                    project = parse_project_metadata(f)
            except (ET.ParseError, zipfile.BadZipFile, OSError, ValueError):
                project = {}
        n = idx or 1
        for cand in dict.fromkeys(c for c in (settings.get("thumbnail_file"), f"Metadata/plate_{n}.png",
                                              f"Metadata/plate_{n}_small.png") if c):
            if cand not in names or not 0 < z.getinfo(cand).file_size <= THUMB_MAX_BYTES:
                continue
            try:
                data = z.read(cand)
            except (zipfile.BadZipFile, OSError):
                continue
            if data.startswith(PNG_MAGIC):
                thumb = data
                break
        gcode = None
        for cand in dict.fromkeys(c for c in (settings.get("gcode_file"), f"Metadata/plate_{n}.gcode") if c):
            if cand in names:
                try:
                    with z.open(cand) as f:
                        gcode = parse_gcode_layers(io.BufferedReader(f, 1 << 20))
                except (zipfile.BadZipFile, OSError, ValueError):
                    gcode = None
                break
    meta = {"objects": info["objects"] or None, "object_count": info["object_count"] or None,
            "title": project.get("title"), "designer": project.get("designer"),
            "plate": idx, "plate_name": settings.get("plate_name"),
            "prediction_min": info["prediction_min"], "weight_g": info["weight_g"]}
    return {"filaments": info["filaments"], "meta": {k: v for k, v in meta.items() if v is not None},
            "object_ids": info["object_ids"], "thumb": thumb, "gcode": gcode}


def read_3mf_usage(blob: bytes, plate: int | None) -> list[dict]:
    return read_3mf(blob, plate)["filaments"]


def fetch_job_file(ip: str, code: str, gcode_file: str, subtask: str,
                   ftp_factory=None, timeout: float = 20) -> tuple[dict | None, str | None]:
    """Télécharge le .3mf de l'impression (FTPS local) et le lit (voir read_3mf).
    Renvoie (contenu, chemin du fichier) ; (None, None) si le fichier est introuvable."""
    if ftp_factory is None:
        def ftp_factory():
            ctx = ssl.create_default_context()
            ctx.check_hostname = False
            ctx.verify_mode = ssl.CERT_NONE
            ftp = ImplicitFTPS(context=ctx, timeout=timeout)
            ftp.connect(ip, FTP_PORT)
            ftp.login("bblp", code)
            ftp.prot_p()
            return ftp
    candidates = file_candidates(gcode_file, subtask)
    if not candidates:
        return None, None
    ftp = ftp_factory()
    try:
        # Si aucun chemin attendu n'existe, cherche le .3mf le plus proche du nom de la pièce
        base = re.sub(r"(\.gcode)?\.3mf$", "", (subtask or "").strip(), flags=re.I).lower()
        if base:
            for folder in ("/", "/cache"):
                try:
                    names = ftp.nlst(folder)
                except ftplib.all_errors:
                    continue
                for n in names:
                    leaf = n.rsplit("/", 1)[-1]
                    if leaf.lower().endswith(".3mf") and leaf.lower().startswith(base):
                        path = n if n.startswith("/") else f"{folder.rstrip('/')}/{leaf}"
                        if path not in candidates:
                            candidates.append(path)
        for path in candidates:
            # Au-delà de 16 Mo, le fichier passe sur le disque (/tmp privé du service) : mémoire limitée à 150 Mo
            with tempfile.SpooledTemporaryFile(max_size=16 * 1024 * 1024) as buf:
                try:
                    def sink(chunk):
                        if buf.tell() + len(chunk) > MAX_3MF_BYTES:
                            raise RuntimeError("fichier trop volumineux")
                        buf.write(chunk)
                    ftp.retrbinary(f"RETR {path}", sink)
                except (*ftplib.all_errors, RuntimeError):
                    continue
                buf.seek(0)
                try:
                    return read_3mf(buf, plate_index(gcode_file)), path
                except (zipfile.BadZipFile, ET.ParseError):
                    continue   # fichier encore en cours d'écriture, ou autre fichier du même nom
        return None, None
    finally:
        try:
            ftp.quit()
        except ftplib.all_errors:
            pass


def fetch_file_usage(ip: str, code: str, gcode_file: str, subtask: str,
                     ftp_factory=None, timeout: float = 20) -> tuple[list[dict], str | None]:
    """Consommation prévue par le trancheur : ([filaments], chemin du fichier) ; ([], None) si introuvable."""
    content, path = fetch_job_file(ip, code, gcode_file, subtask, ftp_factory=ftp_factory, timeout=timeout)
    return (content["filaments"] if content else []), path


def with_skipped(meta: dict | None, object_ids: dict, skipped_ids: list[str]) -> dict | None:
    """Objets annulés pendant l'impression (sur l'écran ou dans Bambu Studio) : comptés objet par objet."""
    if not meta or not meta.get("objects") or not object_ids or not skipped_ids:
        return meta
    counts: dict[str, int] = {}
    for i in skipped_ids:
        name = object_ids.get(str(i))
        if name:
            counts[name] = counts.get(name, 0) + 1
    if not counts:
        return meta
    return {**meta, "objects": [{**o, "skipped": min(o["count"], counts[o["name"]])} if o["name"] in counts else o
                                for o in meta["objects"]]}


def format_objects(meta: dict | None) -> str | None:
    """« Objets : roue ×4 · axe (1 annulé) » pour le mail et le journal."""
    objs = (meta or {}).get("objects") or []
    if not objs:
        return None
    parts = []
    for o in objs:
        s = o["name"] + (f" ×{o['count']}" if o.get("count", 1) > 1 else "")
        if o.get("skipped"):
            s += f" ({o['skipped']} annulé{'s' if o['skipped'] > 1 else ''})"
        parts.append(s)
    extra = (meta.get("object_count") or 0) - sum(o.get("count", 1) for o in objs)
    if extra > 0:
        parts.append(f"+ {extra} autre{'s' if extra > 1 else ''}")
    return "Objets : " + " · ".join(parts)


def filament_usage(job: dict, file_usage: list[dict], ratio: float, source: str | None = None) -> list[dict]:
    """Bobines utilisées par une impression et grammes consommés.
    job : {"slots": {emplacement: {bobine au début, "end": bobine à la fin}}, "used": [emplacements actifs]}
    Priorité : fichier de l'impression (grammes déjà calculés d'après le G-code si `source` est donnée, sinon au
    prorata de l'avancement) ; sinon baisse du % des bobines RFID."""
    file_source = source or ("fichier" if ratio >= 0.999 else f"fichier ({round(ratio * 100)} %)")
    slots, used, span = job.get("slots") or {}, list(job.get("used") or []), job.get("span") or {}
    # Emplacement sélectionné un instant seulement (au démarrage, l'AMS a encore l'ancienne bobine
    # avant de charger la bonne) : écarté dès qu'un autre emplacement a réellement servi
    progressed = lambda sl: (span.get(sl, [0, 0])[1] - span.get(sl, [0, 0])[0]) >= 1
    if any(progressed(sl) for sl in used):
        used = [sl for sl in used if progressed(sl)]
    entries = []
    for slot in used:
        start = slots.get(slot) or {}
        end = start.get("end") or start
        e = {k: start.get(k) for k in ("slot", "type", "brand", "color", "uuid", "weight")}
        e.update({"remain_start": start.get("remain"), "remain_end": end.get("remain"),
                  "used_g": None, "used_m": None, "source": None})
        entries.append(e)

    remaining = list(file_usage)
    def take(entry):
        if not remaining:
            return None
        same = lambda f: (f["type"] or "").upper() == (entry.get("type") or "").upper()
        exact = [f for f in remaining if same(f) and f["color"] and f["color"] == entry.get("color")]
        pick = (exact or [f for f in remaining if same(f)] or ([remaining[0]] if len(remaining) == 1 == len(entries) else []))
        if not pick:
            return None
        remaining.remove(pick[0])
        return pick[0]

    pairs = [(e, take(e)) for e in entries]
    # Un seul filament du fichier et une seule bobine restants (couleur différente) : ce sont les mêmes
    left = [k for k, (_, f) in enumerate(pairs) if f is None]
    if len(remaining) == 1 and len(left) == 1:
        pairs[left[0]] = (pairs[left[0]][0], remaining.pop())
    if file_usage:   # le fichier fait foi : une bobine qu'il ne mentionne pas n'a pas servi
        pairs = [(e, f) for e, f in pairs if f is not None]
    entries = []
    for e, f in pairs:
        if f:
            e["used_g"] = round(f["used_g"] * ratio, 1)
            e["used_m"] = round(f["used_m"] * ratio, 2)
            e["source"] = file_source
        elif e["remain_start"] is not None and e["remain_end"] is not None and e["weight"] \
                and e["remain_start"] >= e["remain_end"]:
            e["used_g"] = round((e["remain_start"] - e["remain_end"]) * e["weight"] / 100, 1)
            e["source"] = "ams"
        entries.append(e)
    # Filaments du fichier sans bobine reconnue (support externe non signalé, bobine retirée…)
    for f in remaining:
        entries.append({"slot": None, "type": f["type"], "brand": None, "color": f["color"], "uuid": None,
                        "weight": None, "remain_start": None, "remain_end": None,
                        "used_g": round(f["used_g"] * ratio, 1), "used_m": round(f["used_m"] * ratio, 2),
                        "source": file_source})
    return entries


# Couleur d'une bobine (RRGGBB) → nom usuel (même table que services/filamentStock.ts)
COLOR_NAMES = [
    ("noir", 0, 0, 0), ("blanc", 255, 255, 255), ("gris", 128, 128, 128), ("gris", 190, 190, 190),
    ("rouge", 200, 30, 30), ("rouge", 255, 0, 0), ("orange", 255, 120, 20), ("jaune", 245, 225, 40),
    ("vert", 0, 170, 70), ("vert", 60, 120, 40), ("bleu", 10, 50, 170), ("bleu", 40, 120, 220),
    ("cyan", 0, 180, 210), ("violet", 110, 60, 180), ("rose", 245, 100, 150), ("rose", 250, 190, 205),
    ("marron", 120, 80, 50), ("beige", 230, 210, 180), ("or", 210, 170, 70), ("argent", 170, 175, 180),
]


def color_name(hex_color: str | None) -> str | None:
    if not hex_color or not re.fullmatch(r"[0-9A-Fa-f]{6}", hex_color):
        return None
    r, g, b = (int(hex_color[i:i + 2], 16) for i in (0, 2, 4))
    return min(COLOR_NAMES, key=lambda c: (r - c[1]) ** 2 + (g - c[2]) ** 2 + (b - c[3]) ** 2)[0]


def spool_label(e: dict) -> str:
    """« PLA Basic bleu (A2) » : matière, couleur, emplacement de l'AMS."""
    parts = [e.get("brand") or e.get("type") or "Filament", color_name(e.get("color"))]
    label = " ".join(x for x in parts if x)
    return f"{label} ({e['slot']})" if e.get("slot") else label


def format_filaments(entries: list[dict]) -> str | None:
    parts = []
    for e in entries:
        what = spool_label(e)
        grams = f"{e['used_g']:.1f} g".replace(".", ",") if e.get("used_g") is not None else "quantité à saisir"
        approx = "≈ " if e.get("source") == "ams" else ""
        parts.append(f"{what} : {approx}{grams}")
    layer = next((m.group(1) for e in entries if (m := re.search(r"^gcode \(couche (\d+/\d+)\)", e.get("source") or ""))), None)
    note = f" (filament poussé jusqu'à la couche {layer}, d'après le G-code)" if layer else ""
    return "Filament : " + " · ".join(parts) + note if parts else None


# ─── Supabase ─────────────────────────────────────────────────────────────────

class AccountSession(requests.Session):
    """Session Supabase du compte du pont (accès limité, voir la migration 20261203120000_bridge_account.sql) :
    connexion par adresse et mot de passe, session renouvelée 5 min avant son expiration (1 h), nouvelle
    tentative après un refus pour jeton expiré. Après un échec de connexion, nouvel essai au plus une fois par
    minute (limites de Supabase Auth)."""
    RENEW_MARGIN_S = 300
    RETRY_S = 60
    EXPIRED = re.compile(r'jwt|"exp"|claim timestamp|token', re.I)

    def __init__(self, url: str, anon_key: str, email: str, password: str,
                 clock=time.monotonic, token_post=None):
        super().__init__()
        self.url, self.anon_key, self.email, self.password = url.rstrip("/"), anon_key, email, password
        self.clock = clock
        self.token_post = token_post or (lambda url, **kw: requests.post(url, **kw))
        self.access_token: str | None = None
        self.refresh_token: str | None = None
        self.expires_at = self.retry_at = 0.0
        self.last_error: requests.RequestException | None = None
        self.lock = threading.Lock()
        self.headers["apikey"] = anon_key

    def _grant(self, grant: str, body: dict):
        r = self.token_post(f"{self.url}/auth/v1/token?grant_type={grant}", json=body, timeout=15,
                            headers={"apikey": self.anon_key, "Content-Type": "application/json"})
        if r.status_code != 200:
            try:
                d = r.json()
                detail = d.get("error_description") or d.get("msg") or d.get("message") or r.text
            except ValueError:
                detail = r.text
            raise requests.HTTPError(f"connexion du compte du pont refusée ({r.status_code}) : {str(detail)[:200]}",
                                     response=r)
        d = r.json()
        self.access_token = d["access_token"]
        self.refresh_token = d.get("refresh_token") or self.refresh_token
        self.expires_at = self.clock() + float(d.get("expires_in") or 3600)
        self.headers["Authorization"] = f"Bearer {self.access_token}"

    def ensure(self, force: bool = False):
        """Jeton valable pour les requêtes à venir (connexion ou renouvellement si besoin)."""
        with self.lock:
            now = self.clock()
            if not force and self.access_token and now < self.expires_at - self.RENEW_MARGIN_S:
                return
            if self.last_error is not None and now < self.retry_at:
                raise self.last_error
            try:
                if self.refresh_token:
                    try:
                        self._grant("refresh_token", {"refresh_token": self.refresh_token})
                        self._connected()
                        return
                    except requests.HTTPError:
                        self.refresh_token = None   # session révoquée ou expirée : nouvelle connexion
                self._grant("password", {"email": self.email, "password": self.password})
                self._connected()
            except requests.RequestException as e:
                if self.last_error is None or str(e) != str(self.last_error):
                    log(f"❌ Compte du pont : {e}")
                self.last_error, self.retry_at = e, now + self.RETRY_S
                raise

    def _connected(self):
        if self.last_error is not None:
            log(f"🔐 Compte du pont de nouveau connecté ({self.email})")
        self.last_error = None

    def request(self, method, url, *args, **kwargs):
        self.ensure()
        r = super().request(method, url, *args, **kwargs)
        # Jeton refusé (horloge du Pi décalée, session révoquée…) : une nouvelle tentative avec un jeton neuf
        if r.status_code in (400, 401, 403) and self.EXPIRED.search(r.text or ""):
            self.ensure(force=True)
            r = super().request(method, url, *args, **kwargs)
        return r


class Supabase:
    print_jobs_table = True
    # Colonnes de printer_status ajoutées par une migration : ignorées tant qu'elle n'est pas appliquée
    OPTIONAL_COLUMNS = {
        "job_name": "20261104120000_print_jobs.sql (nom de la pièce non publié d'ici là)",
        "light": "20261105130000_printer_commands.sql (état de l'éclairage non publié d'ici là)",
        "ams": "20261106120000_filament_usage.sql (bobines non publiées d'ici là)",
        "job_meta": "20261106150000_print_thumbnails.sql (vignette et objets non publiés d'ici là)",
    }
    # Colonnes de print_jobs ajoutées par une migration : ignorées tant qu'elle n'est pas appliquée
    OPTIONAL_JOB_COLUMNS = {
        "filaments": "20261106120000_filament_usage.sql (bobines utilisées non archivées d'ici là)",
        "job_meta": "20261106150000_print_thumbnails.sql (vignette et objets non archivés d'ici là)",
    }
    THUMBS_BUCKET = "print-thumbnails"
    PHOTOS_BUCKET = "print-photos"
    BUCKET_MIGRATIONS = {THUMBS_BUCKET: "20261106150000_print_thumbnails.sql (vignettes non publiées",
                         PHOTOS_BUCKET: "20261104120000_print_jobs.sql (photos de fin d'impression non enregistrées"}
    BUCKET_RETRY_S = 3600

    def __init__(self, url: str, key: str = "", session: requests.Session | None = None):
        """Clé service_role (accès complet), ou `session` : AccountSession du compte du pont (accès limité)."""
        self.url = url.rstrip("/")
        self.session = session or requests.Session()
        if session is None:
            self.session.headers.update({"apikey": key, "Authorization": f"Bearer {key}"})
        self.session.headers["Content-Type"] = "application/json"
        self.mode = ("compte du pont (accès limité)" if isinstance(session, AccountSession)
                     else "clé service_role (accès complet)")
        self.missing_columns: set[str] = set()
        self.missing_job_columns: set[str] = set()
        self.bucket_retry_at: dict[str, float] = {}   # stockage absent : nouvel essai une heure plus tard

    @property
    def filaments_column(self) -> bool:
        return "filaments" not in self.missing_job_columns

    @property
    def job_name_column(self) -> bool:
        return "job_name" not in self.missing_columns

    def upsert(self, rows: list[dict]):
        stamp = datetime.now(timezone.utc).isoformat()
        rows = [{k: v for k, v in row.items() if k not in self.missing_columns} for row in rows]
        r = self.session.post(f"{self.url}/rest/v1/printer_status?on_conflict=serial",
                              json=[{**row, "updated_at": stamp} for row in rows], timeout=15,
                              headers={"Prefer": "resolution=merge-duplicates,return=minimal"})
        if r.status_code == 400:
            missing = next((c for c in self.OPTIONAL_COLUMNS
                            if c not in self.missing_columns and f"'{c}'" in r.text), None)
            if missing:
                self.missing_columns.add(missing)
                log(f"ℹ️  Colonne printer_status.{missing} absente : appliquer la migration "
                    f"supabase/migrations/{self.OPTIONAL_COLUMNS[missing]}")
                return self.upsert(rows)
        r.raise_for_status()

    def archive_print(self, row: dict):
        """Ajoute une impression à l'archive print_jobs (ignoré si la table n'existe pas encore)."""
        if not self.print_jobs_table:
            return
        row = {k: v for k, v in row.items() if k not in self.missing_job_columns}
        # Simple ajout (pas de fusion : le compte du pont n'a pas le droit de modifier l'archive)
        r = self.session.post(f"{self.url}/rest/v1/print_jobs", json=row, timeout=15,
                              headers={"Prefer": "return=minimal"})
        if r.status_code == 400:
            missing = next((c for c in self.OPTIONAL_JOB_COLUMNS
                            if c in row and c not in self.missing_job_columns and f"'{c}'" in r.text), None)
            if missing:
                self.missing_job_columns.add(missing)
                log(f"ℹ️  Colonne print_jobs.{missing} absente : appliquer la migration "
                    f"supabase/migrations/{self.OPTIONAL_JOB_COLUMNS[missing]}")
                return self.archive_print(row)
        if r.status_code == 404 or (r.status_code == 400 and "print_jobs" in r.text):
            self.print_jobs_table = False
            log("ℹ️  Table print_jobs absente : appliquer la migration supabase/migrations/20261104120000_print_jobs.sql")
            return
        r.raise_for_status()

    def upload_file(self, bucket: str, path: str, data: bytes, content_type: str, now: float | None = None) -> bool:
        """Envoie un fichier au stockage Supabase (remplacé s'il existe). Renvoie True s'il est enregistré."""
        now = time.monotonic() if now is None else now
        if now < self.bucket_retry_at.get(bucket, 0.0):
            return False
        r = self.session.post(f"{self.url}/storage/v1/object/{bucket}/{path}", data=data,
                              headers={"Content-Type": content_type, "x-upsert": "true"}, timeout=30)
        if r.ok:
            return True
        if "bucket not found" in r.text.lower():
            self.bucket_retry_at[bucket] = now + self.BUCKET_RETRY_S
            log(f"ℹ️  Stockage {bucket} absent : appliquer la migration supabase/migrations/"
                f"{self.BUCKET_MIGRATIONS.get(bucket, '… (')} ; nouvelle vérification dans une heure)")
            return False
        log(f"⚠️  {path} non enregistré dans {bucket} ({r.status_code}) : {r.text.strip()[:200]}")
        return False

    def upload_thumbnail(self, path: str, png: bytes, now: float | None = None) -> bool:
        """Vignette d'une impression → stockage privé print-thumbnails."""
        return self.upload_file(self.THUMBS_BUCKET, path, png, "image/png", now)

    def upload_photo(self, path: str, jpeg: bytes, now: float | None = None) -> bool:
        """Photo de fin d'impression → stockage privé print-photos (avec les photos ajoutées dans FabStock)."""
        return self.upload_file(self.PHOTOS_BUCKET, path, jpeg, "image/jpeg", now)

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

    commands_table = True
    commands_retry_at = 0.0

    def pending_commands(self, now: float | None = None) -> list[dict]:
        """Commandes envoyées par les Admin depuis FabStock, pas encore prises en charge (plus anciennes d'abord)."""
        now = time.monotonic() if now is None else now
        if not self.commands_table and now < self.commands_retry_at:
            return []
        r = self.session.get(f"{self.url}/rest/v1/printer_commands?status=eq.pending"
                             "&select=id,serial,command,requested_by,requested_at&order=id", timeout=10)
        if r.status_code == 404 or (r.status_code in (400, 401, 403) and "printer_commands" in r.text):
            if self.commands_table:
                log("ℹ️  Table printer_commands absente : appliquer la migration "
                    "supabase/migrations/20261105130000_printer_commands.sql (pilotage depuis FabStock "
                    "désactivé ; nouvelle vérification toutes les heures)")
            self.commands_table = False
            self.commands_retry_at = now + self.CODES_RETRY_S
            return []
        r.raise_for_status()
        if not self.commands_table:
            log("✅ Table printer_commands disponible : pilotage depuis FabStock activé")
            self.commands_table = True
        return [row for row in r.json() if row.get("command") in CONTROL_COMMANDS]

    def update_command(self, command_id: int, status: str, error: str | None = None):
        r = self.session.patch(f"{self.url}/rest/v1/printer_commands?id=eq.{int(command_id)}",
                               json={"status": status, "error": error,
                                     "done_at": datetime.now(timezone.utc).isoformat()}, timeout=10,
                               headers={"Prefer": "return=minimal"})
        r.raise_for_status()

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


def _words(s: str) -> list[str]:
    """Mots en minuscules ; « n°2 », « no2 », « #2 » deviennent « 2 »."""
    return [re.sub(r"^(?:n°|no|#)(\d+)$", r"\1", w) for w in s.lower().replace("(", " ").replace(")", " ").split()]


def name_score(a: str, b: str) -> int:
    """Mots communs entre deux noms ; 0 si leurs numéros d'exemplaire diffèrent (« X1C 1 » ≠ « X1C 2 »)."""
    wa, wb = _words(a), _words(b)
    num = lambda ws: {w for w in ws if w.isdigit()}
    na, nb = num(wa), num(wb)
    if na and nb and not na & nb:
        return 0
    return len(set(wa) & set(wb))


def machine_matches(machine: dict, serial: str, printer_name: str) -> bool:
    """Numéro de série, sinon au moins deux mots en commun (sans conflit de numéro)."""
    if machine.get("serialNumber"):
        return machine["serialNumber"] == serial
    return name_score(f"{machine.get('name', '')} {machine.get('model', '')}", printer_name) >= 2


def best_machines(machines: list[dict], serial: str, printer_name: str) -> set:
    """Fiches Machine de FabStock correspondant à une imprimante (même règle que services/printerMatch.ts) :
    numéro de série identique ; sinon la meilleure correspondance de noms, aucune en cas d'égalité."""
    by_serial = {m.get("id") for m in machines if m.get("serialNumber") == serial}
    if by_serial:
        return by_serial
    scored = [(name_score(f"{m.get('name', '')} {m.get('model', '')}", printer_name), m.get("id"))
              for m in machines if not m.get("serialNumber")]
    best = max((sc for sc, _ in scored), default=0)
    winners = {mid for sc, mid in scored if sc == best}
    return winners if best >= 2 and len(winners) == 1 else set()


def find_reservation(event: dict, machines: list[dict], reservations: list[dict]) -> dict | None:
    """Réservation (non annulée) de cette imprimante qui chevauche l'impression."""
    ended = datetime.fromtimestamp(event["ended"], timezone.utc)
    started = datetime.fromtimestamp(event["started"], timezone.utc) if event.get("started") else ended - timedelta(hours=1)
    ids = best_machines(machines, event["serial"], event["name"])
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
    meta = event.get("meta") or {}
    if meta.get("title") and meta["title"] != event["file"]:
        lines.append(f"Modèle : {meta['title']}")
    if format_objects(meta):
        lines.append(format_objects(meta))
    if event.get("started"):
        minutes = max(0, round((event["ended"] - event["started"]) / 60))
        lines += [f"Début : {fmt(event['started'])}", f"Fin : {fmt(event['ended'])}",
                  f"Durée : {minutes // 60} h {minutes % 60:02d} min"]
    else:
        lines.append(f"Fin : {fmt(event['ended'])}")
    if format_filaments(event.get("filaments") or []):
        lines.append(format_filaments(event["filaments"]))
    if event.get("photo"):
        lines.append("Photo : dernière image de la caméra pendant l'impression, visible dans FabStock "
                     "(Activité machines → fiche de l'impression)")
    if reservation:
        classe = f" ({reservation['reservedClass']})" if reservation.get("reservedClass") else ""
        lines += [f"Réservation : {reservation.get('reservedBy', '')}{classe}",
                  "Transférer à d'autres personnes : FabStock → Activité machines → fiche de l'impression"]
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
        **({"notes": f"Impression arrêtée depuis FabStock par {event['stopped_by']}."} if event.get("stopped_by") else {}),
        **filament_columns(event.get("filaments")),
        **({"job_meta": event["meta"]} if event.get("meta") else {}),
        **({"photos": [event["photo"]]} if event.get("photo") else {}),
    }


def filament_columns(entries: list[dict] | None) -> dict:
    """Colonnes de print_jobs remplies d'après les bobines : détail, masse totale (si toute connue), matière."""
    if not entries:
        return {}
    out = {"filaments": entries}
    grams = [e.get("used_g") for e in entries]
    if all(g is not None for g in grams):
        out["filament_g"] = round(sum(grams), 1)
    kinds = list(dict.fromkeys(" ".join(x for x in (e.get("type"), color_name(e.get("color"))) if x)
                               for e in entries if e.get("type")))
    if kinds:
        out["material"] = " + ".join(kinds)[:80]   # « PLA bleu », « PLA rouge + PETG blanc »
    return out


class JobFiles:
    """Fichier .3mf de chaque impression, lu une seule fois : dès le démarrage (vignette et objets affichés
    pendant l'impression), sinon à la fin. Donne le filament prévu, les objets, le titre et la vignette,
    envoyée au stockage Supabase print-thumbnails sous le nom <numéro de série>/<heure de début>.png."""
    CACHE_SIZE = 20
    LOG_TEXT = {"start": "nouvel essai chaque minute", "last": "nouvel essai à la fin de l'impression",
                "end": "grammes estimés d'après les bobines RFID"}

    def __init__(self, supabase: "Supabase | None", printers: dict[str, dict], states: dict[str, PrinterState]):
        self.supabase, self.printers, self.states = supabase, printers, states
        self.cache: dict[str, dict] = {}
        self.lock = threading.Lock()
        self.key_locks: dict[str, threading.Lock] = {}
        self.reported: set[str] = set()   # impressions dont l'absence de fichier est déjà dans le journal

    def poll(self, now: float):
        """Pendant une impression : lit son fichier en arrière-plan (un envoi lent ne retarde pas les statuts)."""
        for serial, state in self.states.items():
            req = state.file_request(now)
            if req:
                threading.Thread(target=self.get, daemon=True,
                                 args=(serial, req["key"], req["gcode_file"], req["subtask"], state.name),
                                 kwargs={"when": "last" if req["last_try"] else "start"}).start()

    def get(self, serial: str, key: str | None, gcode_file: str, subtask: str, name: str,
            when: str = "end") -> dict | None:
        """{"filaments", "meta", "object_ids", "path"} de l'impression, ou None (fichier introuvable ou illisible)."""
        if not key:
            return None
        with self.lock:
            key_lock = self.key_locks.setdefault(key, threading.Lock())
        with key_lock:   # lecture au démarrage encore en cours quand l'impression se termine : on l'attend
            result = self.cache.get(key)
            if result is None:
                try:
                    result = self._read(serial, key, gcode_file, subtask, name, when)
                except Exception as e:   # ne jamais bloquer les lectures suivantes
                    log(f"⚠️  [{name}] lecture du fichier de l'impression impossible : {e}")
                    result = None
                if result is not None:
                    with self.lock:
                        self.cache[key] = result
                        while len(self.cache) > self.CACHE_SIZE:
                            old = next(iter(self.cache))
                            del self.cache[old]
                            self.key_locks.pop(old, None)
        state = self.states.get(serial)
        if state:
            state.file_result(key, result["meta"] if result else None)
        return result

    def _read(self, serial: str, key: str, gcode_file: str, subtask: str, name: str, when: str) -> dict | None:
        printer = self.printers.get(serial)
        if not printer or not (gcode_file or subtask):
            return None
        problem = None
        try:
            content, path = fetch_job_file(printer["ip"], printer["code"], gcode_file, subtask)
        except (*ftplib.all_errors, RuntimeError) as e:
            content, path, problem = None, None, f"lecture du fichier de l'impression impossible ({e})"
        if content is None:
            if when != "start" or key not in self.reported:
                self.reported.add(key)
                what = problem or "fichier de l'impression introuvable sur l'imprimante"
                log(f"ℹ️  [{name}] {what} (gcode_file={gcode_file!r}) : {self.LOG_TEXT.get(when, '')}")
            return None
        meta = dict(content["meta"])
        if content.get("thumb") and self.supabase:
            try:
                if self.supabase.upload_thumbnail(f"{key}.png", content["thumb"]):
                    meta["thumb"] = f"{key}.png"
            except requests.RequestException as e:
                log(f"⚠️  [{name}] vignette non enregistrée : {e}")
        objects = format_objects(meta)
        log(f"📄 [{name}] fichier lu : {path} ({len(content['filaments'])} filament(s)"
            f"{', ' + objects.split(' : ', 1)[1] if objects else ''}{', vignette' if meta.get('thumb') else ''}"
            f"{', G-code ' + str(content['gcode']['count']) + ' couches' if content.get('gcode') else ''})")
        return {"filaments": content["filaments"], "meta": meta, "object_ids": content["object_ids"], "path": path,
                "gcode": content.get("gcode")}


# ─── Caméra : photo réelle en fin d'impression ────────────────────────────────

CAMERA_TIMEOUT_S = 40
PHOTO_MAX_BYTES = 4_500_000      # limite du stockage print-photos : 5 Mo
JPEG_MAGIC = b"\xff\xd8\xff"


def camera_url(ip: str, code: str) -> str:
    """Flux vidéo local des X1C (option « LAN Only Liveview » de l'imprimante)."""
    return f"rtsps://bblp:{quote(code, safe='')}@{ip}:{CAMERA_PORT}/streaming/live/1"


def ffmpeg_command(url: str, ffmpeg: str = "ffmpeg") -> list[str]:
    """Une seule image nette (première image clé), 1600 px de large au plus, JPEG sur la sortie standard.
    Un seul fil de décodage : le service est limité à 150 Mo de mémoire, ffmpeg compris."""
    return [ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error",
            "-rtsp_transport", "tcp", "-threads", "1", "-skip_frame", "nokey", "-i", url,
            "-an", "-frames:v", "1", "-vf", "scale='min(1600,iw)':-2", "-q:v", "3", "-f", "mjpeg", "pipe:1"]


class Camera:
    """Photos réelles du plateau pendant l'impression : une image du flux vidéo local de l'imprimante
    (RTSPS, port 322), extraite par ffmpeg, au début d'une couche (voir PrinterState.photo_request). La plus
    récente est archivée à la fin de l'impression. Désactivée par CAMERA_PHOTO=0, ou si ffmpeg n'est pas installé."""

    def __init__(self, printers: dict[str, dict], states: dict | None = None, enabled: bool = CAMERA_PHOTO,
                 run=subprocess.run, which=shutil.which, spawn=None):
        self.printers, self.states = printers, states or {}
        self.enabled, self.run = enabled, run
        self.ffmpeg = which("ffmpeg") if enabled else None
        self.warned: set[str] = set()   # problèmes déjà signalés : une ligne de journal par cause et par imprimante
        self.spawn = spawn or (lambda fn, *args: threading.Thread(target=fn, args=args, daemon=True).start())

    def status(self) -> str:
        if not self.enabled:
            return "désactivée (CAMERA_PHOTO=0)"
        return "activée" if self.ffmpeg else "désactivée : ffmpeg absent (sudo apt install ffmpeg)"

    def _warn(self, key: str, msg: str):
        if key not in self.warned:
            self.warned.add(key)
            log(msg)

    def poll(self, now: float):
        """Prend en arrière-plan les photos demandées par les imprimantes qui impriment."""
        if not self.enabled or not self.ffmpeg:
            return
        for serial, state in self.states.items():
            key = state.photo_request(now)
            if key:
                self.spawn(self._capture, serial, state, key)

    def _capture(self, serial: str, state: PrinterState, key: str):
        image = None
        try:
            image = self.snapshot(serial, state.name)
        except Exception as e:   # ne jamais rester « photo en cours »
            self._warn(f"{serial}:error", f"⚠️  [{state.name}] caméra : {e}")
        finally:
            state.photo_result(key, image)

    def snapshot(self, serial: str, name: str) -> bytes | None:
        """Photo JPEG du plateau maintenant, ou None (caméra inaccessible, ffmpeg absent…)."""
        printer = self.printers.get(serial)
        if not self.enabled or not printer:
            return None
        if not self.ffmpeg:
            self._warn("ffmpeg", "📷 Photo de fin d'impression désactivée : ffmpeg absent (sudo apt install ffmpeg)")
            return None
        code = printer.get("code") or ""
        hide = lambda text: text.replace(quote(code, safe=""), "****").replace(code, "****") if code else text
        try:
            r = self.run(ffmpeg_command(camera_url(printer["ip"], code), self.ffmpeg),
                         capture_output=True, timeout=CAMERA_TIMEOUT_S)
        except subprocess.TimeoutExpired:
            self._warn(f"{serial}:timeout", f"⚠️  [{name}] caméra : aucune image en {CAMERA_TIMEOUT_S} s — option "
                       "« LAN Only Liveview » activée sur l'imprimante ? (signalé une seule fois)")
            return None
        except OSError as e:
            self._warn(f"{serial}:os", f"⚠️  [{name}] caméra : ffmpeg impossible à lancer ({hide(str(e))})")
            return None
        image = r.stdout or b""
        if r.returncode != 0 or not image.startswith(JPEG_MAGIC):
            detail = (r.stderr or b"").decode("utf-8", "replace").strip().splitlines()
            why = hide(detail[-1])[:200] if detail else ("arrêté par le système (mémoire ?)" if r.returncode < 0
                                                         else f"code {r.returncode}")
            self._warn(f"{serial}:fail", f"⚠️  [{name}] caméra inaccessible ({why}) — activer « LAN Only Liveview » "
                       "sur l'écran de l'imprimante (signalé une seule fois)")
            return None
        if len(image) > PHOTO_MAX_BYTES:
            self._warn(f"{serial}:size", f"⚠️  [{name}] photo trop lourde ({len(image) // 1000} Ko) : non enregistrée")
            return None
        # Caméra de nouveau accessible : un futur problème sera de nouveau signalé
        self.warned = {k for k in self.warned if not k.startswith(f"{serial}:")}
        return image


class Notifier:
    def __init__(self, supabase: Supabase, env=os.environ):
        self.supabase = supabase
        self.service = env.get("EMAILJS_SERVICE_ID", "").strip()
        self.template = env.get("EMAILJS_TEMPLATE_ID", "").strip()
        self.public = env.get("EMAILJS_PUBLIC_KEY", "").strip()
        self.private = env.get("EMAILJS_PRIVATE_KEY", "").strip()
        self.enabled = bool(self.service and self.template and self.public)
        self.files: JobFiles | None = None   # fichier de chaque impression (lu au démarrage, sinon à la fin)
        self.camera: Camera | None = None    # photo réelle du plateau en fin d'impression

    def photo(self, event: dict) -> str | None:
        """Dernière photo prise pendant l'impression, enregistrée dans print-photos : chemin, ou None."""
        image = event.get("photo_image")
        if not image or not event.get("key") or not self.supabase:
            return None
        path = f"camera/{event['key']}.jpg"
        if not self.supabase.upload_photo(path, image):
            return None
        ago = max(0, round(event["ended"] - event["photo_at"])) if event.get("photo_at") else None
        log(f"📷 [{event['name']}] photo enregistrée ({max(1, len(image) // 1000)} Ko, dernière image pendant "
            f"l'impression{f', {ago} s avant la fin' if ago is not None else ''})")
        return path

    def job_file(self, event: dict) -> dict | None:
        if not self.files:
            return None
        return self.files.get(event["serial"], event.get("key"), event.get("gcode_file", ""),
                              event.get("subtask", ""), event["name"], when="end")

    def filaments(self, event: dict, job_file: dict | None = None) -> list[dict]:
        """Bobines utilisées et grammes consommés (fichier de l'impression, sinon % des bobines RFID)."""
        finished = event["kind"] == "finished"
        ratio = 1.0 if finished else max(0, min(100, int(event.get("percent") or 0))) / 100
        file_usage, source = (job_file["filaments"] if job_file else []), None
        if job_file and not finished:
            # Impression arrêtée : filament réellement poussé jusqu'à la couche atteinte (G-code),
            # sinon prorata de l'avancement
            exact = gcode_consumption(job_file.get("gcode"), file_usage, event.get("layer"), event.get("total_layers") or 0)
            if exact is not None:
                file_usage, source = exact
                ratio = 1.0
        entries = filament_usage(event.get("job") or {}, file_usage, ratio, source)
        if entries:
            log(f"🧵 [{event['name']}] {format_filaments(entries)}")
        return entries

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
        try:   # photo d'abord : au plus près de la fin ; jamais bloquante
            event["photo"] = self.photo(event)
        except Exception as e:
            log(f"⚠️  [{event['name']}] photo de fin d'impression impossible : {e}")
        job_file = None
        try:   # ne jamais perdre l'archive ni le mail à cause du fichier ou du calcul du filament
            job_file = self.job_file(event)
            if job_file:
                event["meta"] = with_skipped(job_file["meta"], job_file["object_ids"], event.get("skipped_ids") or [])
        except Exception as e:
            log(f"⚠️  [{event['name']}] lecture du fichier de l'impression impossible : {e}")
        try:
            event["filaments"] = self.filaments(event, job_file)
        except Exception as e:
            log(f"⚠️  [{event['name']}] calcul du filament impossible : {e}")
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
            message = json.loads(msg.payload.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            return
        if not isinstance(message, dict):
            return
        state.record_ack(message)
        report = message.get("print")
        if isinstance(report, dict):
            state.merge(report, time.monotonic())

    client.on_connect, client.on_disconnect, client.on_message = on_connect, on_disconnect, on_message
    return client


def request_pushall(client: mqtt.Client, serial: str):
    client.publish(f"device/{serial}/request",
                   json.dumps({"pushing": {"sequence_id": "0", "command": "pushall"}}), qos=0)


# ─── Commandes envoyées depuis FabStock ────────────────────────────────────────

COMMAND_LABELS = {"pause": "mise en pause", "resume": "reprise", "stop": "arrêt",
                  "light_on": "éclairage allumé", "light_off": "éclairage éteint"}


def build_command(command: str, seq: str) -> dict:
    """Message MQTT Bambu (topic device/<série>/request) correspondant à une commande FabStock."""
    if command in ("pause", "resume", "stop"):
        return {"print": {"sequence_id": seq, "command": command, "param": ""}}
    return {"system": {"sequence_id": seq, "command": "ledctrl", "led_node": "chamber_light",
                       "led_mode": "on" if command == "light_on" else "off",
                       "led_on_time": 500, "led_off_time": 500, "loop_times": 0, "interval_time": 0}}


def refuse_reason(command: str, status: dict | None) -> str | None:
    """Motif de refus selon l'état actuel de l'imprimante, None si la commande peut partir."""
    state = (status or {}).get("state")
    if state in (None, "OFFLINE"):
        return "Imprimante non connectée au pont FabLab"
    if state == AUTH_ERROR_STATE:
        return "Code d'accès refusé par l'imprimante : saisir le nouveau code"
    if command == "pause" and state != "RUNNING":
        return "Aucune impression en cours à mettre en pause"
    if command == "resume" and state != "PAUSED":
        return "L'impression n'est pas en pause"
    if command == "stop" and state not in ("RUNNING", "PAUSED", "PREPARE", "SLICING"):
        return "Aucune impression en cours à arrêter"
    return None


def ack_error(ack: dict) -> str | None:
    """Réponse de l'imprimante : None si acceptée, sinon le motif du refus."""
    if str(ack.get("result", "")).lower() in ("success", "ok"):
        return None
    reason = ack.get("reason") or ack.get("err_code") or ack.get("result")
    return f"Refusée par l'imprimante ({reason}) — mode développeur (LAN) activé ?"


class Commander:
    """Transmet les commandes FabStock aux imprimantes et en suit le résultat dans printer_commands."""

    def __init__(self, supabase: Supabase, states: dict, clients: dict, printers: list[dict]):
        self.supabase, self.states, self.clients = supabase, states, clients
        self.names = {p["serial"]: p["name"] for p in printers}
        self.waiting: dict[str, tuple[dict, float]] = {}   # sequence_id → (commande, échéance)

    def _finish(self, row: dict, status: str, error: str | None = None):
        name = self.names.get(row["serial"], row["serial"])
        label = COMMAND_LABELS.get(row["command"], row["command"])
        log(f"{'✅' if status in ('sent', 'done') else '❌'} [{name}] {label} "
            f"({row.get('requested_by') or '?'}) : {status}{' — ' + error if error else ''}")
        try:
            self.supabase.update_command(row["id"], status, error)
        except requests.RequestException as e:
            log(f"⚠️  Résultat de la commande {row['id']} non enregistré : {e}")

    def poll(self, now: float, wall: float | None = None):
        wall = time.time() if wall is None else wall
        # 1. Réponses des imprimantes aux commandes déjà transmises
        for seq, (row, deadline) in list(self.waiting.items()):
            state = self.states.get(row["serial"])
            ack = state.pop_ack(seq) if state else None
            if ack is not None:
                del self.waiting[seq]
                err = ack_error(ack)
                if err and row["command"] == "stop":
                    with state.lock:
                        state.stopped_by = None   # arrêt refusé : un échec ultérieur reste un échec
                self._finish(row, "failed" if err else "done", err)
            elif now >= deadline:
                del self.waiting[seq]   # pas de réponse : reste « sent » (transmise, sans confirmation)
                log(f"ℹ️  [{self.names.get(row['serial'], row['serial'])}] commande {row['id']} transmise, "
                    "sans accusé de réception")
        # 2. Nouvelles commandes
        try:
            rows = self.supabase.pending_commands(now)
        except requests.RequestException as e:
            log(f"⚠️  Commandes FabStock illisibles : {e}")
            return
        for row in rows:
            requested = parse_dt(row.get("requested_at") or "")
            if not requested or wall - requested.timestamp() > COMMAND_TTL_S:
                self._finish(row, "expired", "Non transmise à temps (pont FabLab indisponible) : renvoyer la commande")
                continue
            serial, client, state = row["serial"], self.clients.get(row["serial"]), self.states.get(row["serial"])
            if not state or not client:
                self._finish(row, "failed", "Imprimante inconnue du pont FabLab")
                continue
            reason = refuse_reason(row["command"], state.payload(now)) or \
                (None if client.is_connected() else "Imprimante non connectée au pont FabLab")
            if reason:
                self._finish(row, "failed", reason)
                continue
            seq = f"fabstock-{row['id']}"
            if row["command"] == "stop":
                with state.lock:
                    state.stopped_by = row.get("requested_by") or "un Admin"
            client.publish(f"device/{serial}/request", json.dumps(build_command(row["command"], seq)), qos=1)
            request_pushall(client, serial)   # nouvel état affiché sans attendre le rapport suivant
            self.waiting[seq] = (row, now + ACK_WAIT_S)
            self._finish(row, "sent")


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

    commander = Commander(supabase, states, clients, printers)
    files = JobFiles(supabase, {p["serial"]: p for p in printers}, states)   # mêmes objets : code d'accès à jour
    camera = Camera({p["serial"]: p for p in printers}, states)
    log(f"📷 Photo de fin d'impression : {camera.status()}")
    if notifier:
        notifier.files, notifier.camera = files, camera
    last_poll, last_codes, last_commands, last_states, last_spools = 0.0, time.monotonic(), 0.0, {}, {}
    try:
        while not stop.is_set():
            now = time.monotonic()
            if now - last_commands >= COMMAND_POLL_S:
                commander.poll(now)
                last_commands = now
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

            files.poll(now)
            camera.poll(now)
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
                # Bobines chargées : une ligne quand elles changent (pas à chaque variation du %)
                spools = tuple((a["slot"], a["type"], a["uuid"]) for a in p.get("ams") or [])
                if spools and spools != last_spools.get(s.serial):
                    last_spools[s.serial] = spools
                    log(f"🧵 [{s.name}] bobines : " + " · ".join(
                        f"{a['slot']} {a['brand'] or a['type']}{' RFID' if a['uuid'] else ''} "
                        f"{str(a['remain']) + ' %' if a['remain'] is not None else 'niveau inconnu'}" for a in p["ams"]))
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
        print("   ❌ SUPABASE_URL, et compte du pont ou SUPABASE_SERVICE_KEY, manquants"); ok = False
    else:
        print(f"   {'🔐' if isinstance(supabase.session, AccountSession) else '⚠️ '} accès : {supabase.mode}")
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
    print("── Caméra (photo de fin d'impression, port %d)" % CAMERA_PORT)
    camera = Camera({p["serial"]: p for p in printers})
    print(f"   {'✅' if camera.enabled and camera.ffmpeg else '⚪'} {camera.status()}")
    for p in printers:
        try:
            socket.create_connection((p["ip"], CAMERA_PORT), timeout=5).close()
            print(f"   ✅ {p['name']} : caméra joignable — essai : python3 bambu_bridge.py --test-photo --env …")
        except OSError:
            print(f"   ⚪ {p['name']} : caméra fermée — activer « LAN Only Liveview » sur l'écran de l'imprimante")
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


def test_photo(printers: list[dict], out_dir: str = "/tmp") -> bool:
    """Prend une photo avec la caméra de chaque imprimante et l'enregistre localement (rien n'est envoyé)."""
    camera = Camera({p["serial"]: p for p in printers})
    if not camera.ffmpeg:
        print(f"❌ Photo impossible : {camera.status()}")
        return False
    ok = True
    for p in printers:
        image = camera.snapshot(p["serial"], p["name"])
        if image:
            path = os.path.join(out_dir, f"fabstock-photo-{re.sub(r'[^A-Za-z0-9]+', '-', p['name']).strip('-')}.jpg")
            with open(path, "wb") as f:
                f.write(image)
            print(f"   ✅ {p['name']} : {path} ({len(image) // 1000} Ko)")
        else:
            print(f"   ❌ {p['name']} : aucune image (voir le message ci-dessus)")
            ok = False
    return ok


def make_supabase(env=os.environ) -> "Supabase | None":
    """Accès à Supabase : compte du pont (SUPABASE_BRIDGE_EMAIL / _PASSWORD + SUPABASE_ANON_KEY, accès limité),
    sinon clé service_role (SUPABASE_SERVICE_KEY, accès complet). None si rien n'est configuré."""
    url = env.get("SUPABASE_URL", "").strip()
    email, password, anon = (env.get(k, "").strip() for k in
                             ("SUPABASE_BRIDGE_EMAIL", "SUPABASE_BRIDGE_PASSWORD", "SUPABASE_ANON_KEY"))
    key = env.get("SUPABASE_SERVICE_KEY", "").strip()
    if not url:
        return None
    if email or password:
        if not (email and password and anon):
            raise SystemExit("❌ Compte du pont incomplet : SUPABASE_BRIDGE_EMAIL, SUPABASE_BRIDGE_PASSWORD "
                             "et SUPABASE_ANON_KEY sont requis ensemble dans /etc/fabstock-bridge.env")
        return Supabase(url, session=AccountSession(url, anon, email, password))
    return Supabase(url, key) if key else None


def main():
    printers = load_printers()
    supabase = make_supabase()

    if "--test-email" in sys.argv:
        if supabase is None:
            raise SystemExit("❌ Accès à Supabase non configuré (SUPABASE_URL et compte du pont ou clé service_role)")
        sys.exit(0 if test_email(supabase) else 1)
    if "--check" in sys.argv:
        sys.exit(0 if check(printers, supabase) else 1)
    if "--test-photo" in sys.argv:
        sys.exit(0 if test_photo(printers) else 1)
    if supabase is None or not printers:
        raise SystemExit("❌ Configuration incomplète — lancez avec --check pour le détail")

    stop = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())
    notifier = Notifier(supabase)
    log(f"🚀 Pont FabStock démarré : {len(printers)} imprimante(s), statut toutes les {POLL_S} s, "
        f"notifications {'activées' if notifier.enabled else 'désactivées'}")
    log(f"{'🔐' if isinstance(supabase.session, AccountSession) else '⚠️ '} Accès à Supabase : {supabase.mode}"
        + ("" if isinstance(supabase.session, AccountSession) else " — préférer le compte du pont (README)"))
    run(printers, supabase, stop, notifier)
    log("👋 Arrêt du pont")


if __name__ == "__main__":
    main()
