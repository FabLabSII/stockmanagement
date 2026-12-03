"""Tests du pont : python3 -m unittest tools/raspberry/test_bambu_bridge.py"""
import sys
import unittest
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import bambu_bridge as b  # noqa: E402

T0 = datetime(2026, 11, 3, 14, 0, tzinfo=b.PARIS).timestamp()  # mardi 3 novembre 2026, 14 h à Paris


def printer():
    return b.PrinterState("A1SERIAL", "Bambu A1 (FabLab)", started=0)


class EventDetection(unittest.TestCase):
    def test_fin_d_impression(self):
        p = printer()
        p.merge({"gcode_state": "RUNNING", "subtask_name": "support_moteur", "gcode_start_time": str(int(T0))}, 1, wall=T0 + 60)
        p.merge({"mc_percent": 50}, 2, wall=T0 + 3600)  # rapport partiel (A1) : pas d'événement
        self.assertEqual(p.pop_events(), [])
        p.merge({"gcode_state": "FINISH"}, 3, wall=T0 + 7500)
        [e] = p.pop_events()
        self.assertEqual((e["kind"], e["file"], e["started"], e["ended"]), ("finished", "support_moteur", T0, T0 + 7500))
        p.merge({"gcode_state": "FINISH"}, 4, wall=T0 + 7600)  # répétitions : une seule notification
        self.assertEqual(p.pop_events(), [])

    def test_echec_et_annulation(self):
        p = printer()
        p.merge({"gcode_state": "RUNNING"}, 1, wall=T0)
        p.merge({"gcode_state": "FAILED", "print_error": 0x0500C011}, 2, wall=T0 + 600)
        self.assertEqual(p.pop_events()[0]["kind"], "failed")
        p.merge({"gcode_state": "PREPARE", "print_error": 0}, 3, wall=T0 + 700)
        p.merge({"gcode_state": "FAILED", "print_error": b.CANCELLED_ERROR}, 4, wall=T0 + 800)
        self.assertEqual(p.pop_events()[0]["kind"], "cancelled")

    def test_pas_d_evenement_au_demarrage_du_pont(self):
        p = printer()
        p.merge({"gcode_state": "FINISH"}, 1, wall=T0)
        p.merge({"gcode_state": "FAILED"}, 2, wall=T0)
        self.assertEqual(p.pop_events(), [])

    def test_pause_puis_fin(self):
        p = printer()
        p.merge({"gcode_state": "RUNNING"}, 1, wall=T0)
        p.merge({"gcode_state": "PAUSE"}, 2, wall=T0 + 60)   # vocabulaire réel des imprimantes Bambu
        self.assertEqual(p.payload(3)["state"], "PAUSED")    # vocabulaire FabStock
        p.merge({"gcode_state": "RUNNING"}, 4, wall=T0 + 120)
        p.merge({"gcode_state": "FINISH"}, 5, wall=T0 + 600)
        self.assertEqual([e["kind"] for e in p.pop_events()], ["finished"])

    def test_pause_directement_suivie_d_un_echec(self):
        p = printer()
        p.merge({"gcode_state": "PAUSE"}, 1, wall=T0)
        p.merge({"gcode_state": "FAILED", "print_error": 0x0300800A}, 2, wall=T0 + 60)
        self.assertEqual(p.pop_events()[0]["kind"], "failed")

    def test_heure_de_debut_observee_si_l_imprimante_ne_la_donne_pas(self):
        p = printer()
        p.merge({"gcode_state": "RUNNING"}, 1, wall=T0)
        p.merge({"gcode_state": "FINISH"}, 2, wall=T0 + 120)
        self.assertEqual(p.pop_events()[0]["started"], T0)


TEAM = [
    {"id": "1", "name": "Farid Feiz", "email": "farid@lycee.fr", "role": "Admin"},
    {"id": "2", "name": "Fahd Moutki", "email": "FAHD@lycee.fr", "role": "Admin"},
    {"id": "3", "name": "Léa Martin", "email": "lea@lycee.fr", "role": "Élève"},
    {"id": "4", "name": "Sans Mail", "email": "", "role": "Admin"},
    {"id": "5", "name": "Tom Petit", "email": "tom@lycee.fr", "role": "Stagiaire"},
]
MACHINES = [
    {"id": "m1", "name": "Bambu Lab A1", "model": "A1", "serialNumber": "A1SERIAL"},
    {"id": "m2", "name": "Bambu Lab X1C", "model": "X1 Carbon"},
]
EVENT = {"kind": "finished", "serial": "A1SERIAL", "name": "Bambu A1 (FabLab)", "file": "piece",
         "started": T0, "ended": T0 + 7200, "error": 0}


def reservation(**over):
    r = {"id": "r1", "machineId": "m1", "reservedBy": "léa martin", "reservedClass": "1ère STI2D",
         "dateStart": "2026-11-03T13:30", "dateEnd": "2026-11-03T15:00", "status": "Confirmée"}
    r.update(over)
    return r


class Recipients(unittest.TestCase):
    def emails(self, **kw):
        res = b.find_reservation(EVENT, MACHINES, kw.pop("res", []))
        return sorted(m["email"].lower() for m in b.pick_recipients(EVENT, TEAM, res, **kw))

    def test_admins_avec_email_dedoublonnes(self):
        self.assertEqual(self.emails(roles={"Admin"}), ["fahd@lycee.fr", "farid@lycee.fr"])

    def test_roles_configurables(self):
        self.assertEqual(self.emails(roles={"Stagiaire"}), ["tom@lycee.fr"])

    def test_admins_et_reservant_par_defaut(self):
        self.assertTrue(b.NOTIFY_RESERVER)
        self.assertEqual(self.emails(roles={"Admin"}, res=[reservation()]), ["fahd@lycee.fr", "farid@lycee.fr", "lea@lycee.fr"])

    def test_personne_ayant_reserve(self):
        self.assertIn("lea@lycee.fr", self.emails(roles={"Admin"}, res=[reservation()], include_reserver=True))

    def test_reservation_ignoree(self):
        for r in (reservation(status="Annulée"), reservation(machineId="m2"),
                  reservation(dateStart="2026-11-03T08:00", dateEnd="2026-11-03T10:00")):
            self.assertNotIn("lea@lycee.fr", self.emails(roles={"Admin"}, res=[r], include_reserver=True), r)
        self.assertNotIn("lea@lycee.fr", self.emails(roles={"Admin"}, res=[reservation()], include_reserver=False))

    def test_correspondance_par_nom_sans_numero_de_serie(self):
        x1 = {**EVENT, "serial": "X1SERIAL", "name": "Bambu X1C (FabLab)"}
        res = b.find_reservation(x1, MACHINES, [reservation(machineId="m2")])
        self.assertTrue(b.machine_matches(MACHINES[1], "X1SERIAL", "Bambu X1C (FabLab)"))
        people = b.pick_recipients(x1, TEAM, res, roles=set(), include_reserver=True)
        self.assertEqual([p["email"] for p in people], ["lea@lycee.fr"])

    def test_dates(self):
        self.assertEqual(b.parse_dt("2026-11-03T14:00").utcoffset().total_seconds(), 3600)  # heure d'hiver
        self.assertEqual(b.parse_dt("2026-06-03T14:00").utcoffset().total_seconds(), 7200)  # heure d'été
        self.assertEqual(b.parse_dt("2026-11-03T13:00:00Z").hour, 13)
        self.assertIsNone(b.parse_dt(""))


class MailContent(unittest.TestCase):
    def test_fin(self):
        c = b.format_event(EVENT, reservation())
        self.assertEqual(c["subject"], "✅ Impression terminée : piece — Bambu A1 (FabLab)")
        self.assertIn("de la pièce « piece »", c["message"])
        self.assertIn("Pièce : piece", c["details"])
        self.assertIn("Début : 03/11/2026 14:00", c["details"])
        self.assertIn("Durée : 2 h 00 min", c["details"])
        self.assertIn("Réservation : léa martin (1ère STI2D)", c["details"])
        self.assertIn("Activité machines", c["details"])

    def test_echec(self):
        c = b.format_event({**EVENT, "kind": "failed", "error": 0x0500C011, "file": "", "started": None})
        self.assertEqual(c["subject"], "❌ Impression échouée — Bambu A1 (FabLab)")  # sans nom de pièce
        self.assertIn("Code erreur : 0x0500C011", c["details"])
        self.assertNotIn("Durée", c["details"])
        self.assertIn("Réservation : aucune", c["details"])


class JobName(unittest.TestCase):
    def test_nettoyage(self):
        self.assertEqual(b.clean_job_name({"subtask_name": "support_moteur"}), "support_moteur")
        self.assertEqual(b.clean_job_name({"subtask_name": "Boitier v2.gcode.3mf"}), "Boitier v2")
        self.assertEqual(b.clean_job_name({"gcode_file": "/data/Metadata/plate_1.gcode"}), "plate_1")
        self.assertEqual(b.clean_job_name({"gcode_file": "cache\\roue.3mf"}), "roue")
        self.assertEqual(b.clean_job_name({}), "")

    def test_statut_live_porte_le_nom(self):
        p = printer()
        p.merge({"gcode_state": "RUNNING", "subtask_name": "roue.3mf"}, 1, wall=T0)
        self.assertEqual(p.payload(2)["job_name"], "roue")
        self.assertIsNone(p.payload(10_000)["job_name"])  # hors ligne : pas de nom

    def test_ligne_d_archive(self):
        row = b.archive_row({**EVENT, "kind": "failed", "error": 0x0500C011}, reservation())
        self.assertEqual(row["result"], "failed")
        self.assertEqual(row["job_name"], "piece")
        self.assertEqual(row["error_code"], "0x0500C011")
        self.assertEqual((row["reservation_id"], row["reserved_by"]), ("r1", "léa martin"))
        self.assertTrue(row["started_at"].endswith("+00:00") and row["ended_at"] > row["started_at"])
        self.assertIsNone(b.archive_row({**EVENT, "file": "", "started": None}, None)["reservation_id"])


class AccessCode(unittest.TestCase):
    def test_refus_puis_retour(self):
        p = printer()
        self.assertTrue(p.set_auth_error(True, wall=T0))
        self.assertFalse(p.set_auth_error(True, wall=T0 + 60))  # nouvelle tentative refusée : pas de 2e alerte
        [e] = p.pop_events()
        self.assertEqual((e["kind"], e["ended"]), ("auth", T0))
        self.assertEqual(p.payload(0)["state"], "AUTH_ERROR")  # même pendant le délai de grâce
        self.assertTrue(p.set_auth_error(False))
        self.assertEqual(p.pop_events(), [])
        self.assertIsNone(p.payload(0))  # retour au fonctionnement normal

    def test_code_fabstock_applique(self):
        printers = [{"serial": "A", "name": "A1", "code": "11111111"}, {"serial": "X", "name": "X1C", "code": "22222222"}]
        changed = b.apply_access_codes(printers, {"A": {"access_code": "33333333", "updated_by": "Farid"},
                                                  "X": {"access_code": "22222222"}})
        self.assertEqual([p["serial"] for p in changed], ["A"])
        self.assertEqual(printers[0]["code"], "33333333")
        self.assertEqual(b.apply_access_codes(printers, {}), [])

    def test_alerte(self):
        c = b.format_auth({"name": "Bambu A1 (FabLab)", "ended": T0})
        self.assertEqual(c["subject"], "🔑 Code d'accès changé — Bambu A1 (FabLab)")
        self.assertIn("Depuis : 03/11/2026 14:00", c["details"])
        self.assertIn("FabStock → Machines", c["details"])


class AccessCodesTable(unittest.TestCase):
    def test_table_absente_puis_creee(self):
        class R:
            def __init__(self, code, body): self.status_code, self._b = code, body
            text = property(lambda self: str(self._b))
            def json(self): return self._b
            def raise_for_status(self): pass
        sb = b.Supabase("http://x", "k")
        calls = []
        replies = [R(404, "printer_access_codes absente"), R(200, [{"serial": "A", "access_code": "12345678"}])]
        sb.session.get = lambda *a, **k: (calls.append(1), replies.pop(0))[1]
        self.assertEqual(sb.access_codes(now=0), {})
        self.assertEqual(sb.access_codes(now=60), {})           # pas de nouvelle requête avant une heure
        self.assertEqual(len(calls), 1)
        self.assertEqual(sb.access_codes(now=3601)["A"]["access_code"], "12345678")  # migration appliquée entre-temps
        self.assertTrue(sb.access_codes_table)


class SenderName(unittest.TestCase):
    def test_nom_expediteur(self):
        sent = []
        class R:
            status_code = 200
        b.requests.post, old = (lambda url, json, timeout: (sent.append(json), R())[1]), b.requests.post
        try:
            n = b.Notifier(None, env={"EMAILJS_SERVICE_ID": "s", "EMAILJS_TEMPLATE_ID": "t", "EMAILJS_PUBLIC_KEY": "p"})
            n.send({"name": "Farid", "email": "f@l.fr"}, {"subject": "x", "message": "m", "details": "d"})
        finally:
            b.requests.post = old
        self.assertEqual(sent[0]["template_params"]["from_name"], "FabStock SII Lycée Brassens")


class FakeClient:
    def __init__(self, connected=True): self.sent, self.connected = [], connected
    def publish(self, topic, payload, qos=0): self.sent.append((topic, __import__("json").loads(payload)))
    def is_connected(self): return self.connected


class FakeSupabase:
    def __init__(self, rows): self.rows, self.updates = rows, []
    def pending_commands(self, now=None):
        rows, self.rows = self.rows, []
        return rows
    def update_command(self, cid, status, error=None): self.updates.append((cid, status, error))


def iso(ts): return datetime.fromtimestamp(ts, b.timezone.utc).isoformat()


def commander(state_report, rows, connected=True):
    p = printer()
    if state_report:
        p.merge(state_report, 1, wall=T0)
    client, sb = FakeClient(connected), FakeSupabase(rows)
    c = b.Commander(sb, {p.serial: p}, {p.serial: client}, [{"serial": p.serial, "name": p.name}])
    return c, p, client, sb


def cmd(cid, command, ago=5):
    return {"id": cid, "serial": "A1SERIAL", "command": command, "requested_by": "Farid", "requested_at": iso(T0 - ago)}


class Commands(unittest.TestCase):
    def test_messages_mqtt(self):
        self.assertEqual(b.build_command("pause", "s1"), {"print": {"sequence_id": "s1", "command": "pause", "param": ""}})
        light = b.build_command("light_off", "s2")["system"]
        self.assertEqual((light["command"], light["led_node"], light["led_mode"]), ("ledctrl", "chamber_light", "off"))

    def test_pause_transmise_puis_confirmee(self):
        c, p, client, sb = commander({"gcode_state": "RUNNING"}, [cmd(7, "pause")])
        c.poll(2, wall=T0)
        topic, msg = client.sent[0]
        self.assertEqual(topic, "device/A1SERIAL/request")
        self.assertEqual(msg["print"], {"sequence_id": "fabstock-7", "command": "pause", "param": ""})
        self.assertEqual(client.sent[1][1]["pushing"]["command"], "pushall")
        self.assertEqual(sb.updates, [(7, "sent", None)])
        # Réponse de l'imprimante sur le topic report
        self.assertTrue(p.record_ack({"print": {"command": "pause", "sequence_id": "fabstock-7", "result": "success"}}))
        c.poll(3, wall=T0)
        self.assertEqual(sb.updates[-1], (7, "done", None))

    def test_refus_de_l_imprimante(self):
        c, p, client, sb = commander({"gcode_state": "RUNNING"}, [cmd(8, "stop")])
        c.poll(2, wall=T0)
        self.assertEqual(p.stopped_by, "Farid")
        p.record_ack({"print": {"command": "stop", "sequence_id": "fabstock-8", "result": "fail", "reason": "84033543"}})
        c.poll(3, wall=T0)
        cid, status, err = sb.updates[-1]
        self.assertEqual((cid, status), (8, "failed"))
        self.assertIn("84033543", err)
        self.assertIsNone(p.stopped_by)

    def test_sans_accuse_de_reception(self):
        c, p, client, sb = commander({"gcode_state": "RUNNING"}, [cmd(9, "light_on")])
        c.poll(2, wall=T0)
        c.poll(2 + b.ACK_WAIT_S, wall=T0)
        self.assertEqual(sb.updates, [(9, "sent", None)])   # reste « transmise »
        self.assertEqual(c.waiting, {})

    def test_refus_selon_l_etat(self):
        c, p, client, sb = commander({"gcode_state": "IDLE"}, [cmd(1, "pause"), cmd(2, "resume"), cmd(3, "stop"), cmd(4, "light_on")])
        c.poll(2, wall=T0)
        self.assertEqual([u[1] for u in sb.updates], ["failed", "failed", "failed", "sent"])
        self.assertEqual(len([m for _, m in client.sent if "system" in m]), 1)

    def test_imprimante_hors_ligne_ou_non_connectee(self):
        c, p, client, sb = commander(None, [cmd(1, "light_on")])
        c.poll(10_000, wall=T0)
        self.assertEqual(sb.updates[0][1:], ("failed", "Imprimante non connectée au pont FabLab"))
        c, p, client, sb = commander({"gcode_state": "RUNNING"}, [cmd(2, "pause")], connected=False)
        c.poll(2, wall=T0)
        self.assertEqual(sb.updates[0][1], "failed")
        self.assertEqual(client.sent, [])

    def test_commande_perimee_jamais_executee(self):
        c, p, client, sb = commander({"gcode_state": "RUNNING"}, [cmd(5, "stop", ago=b.COMMAND_TTL_S + 60)])
        c.poll(2, wall=T0)
        self.assertEqual(sb.updates[0][1], "expired")
        self.assertEqual(client.sent, [])
        self.assertIsNone(p.stopped_by)

    def test_arret_fabstock_archive_comme_annulation(self):
        c, p, client, sb = commander({"gcode_state": "RUNNING", "subtask_name": "roue"}, [cmd(6, "stop")])
        c.poll(2, wall=T0)
        p.merge({"gcode_state": "FAILED", "print_error": 0x0500C011}, 3, wall=T0 + 10)
        [e] = p.pop_events()
        self.assertEqual((e["kind"], e["stopped_by"]), ("cancelled", "Farid"))   # pas de mail d'échec
        self.assertEqual(b.archive_row(e, None)["notes"], "Impression arrêtée depuis FabStock par Farid.")
        self.assertIsNone(p.stopped_by)

    def test_eclairage_publie(self):
        p = printer()
        p.merge({"gcode_state": "IDLE", "lights_report": [{"node": "chamber_light", "mode": "on"}]}, 1, wall=T0)
        self.assertEqual(p.payload(2)["light"], "on")
        q = printer(); q.merge({"gcode_state": "IDLE"}, 1, wall=T0)
        self.assertIsNone(q.payload(2)["light"])      # imprimante sans éclairage signalé

    def test_messages_etrangers_ignores(self):
        p = printer()
        self.assertFalse(p.record_ack({"print": {"command": "pause", "sequence_id": "0", "result": "success"}}))
        self.assertFalse(p.record_ack({"print": {"command": "push_status", "gcode_state": "RUNNING"}}))


class OptionalColumns(unittest.TestCase):
    def test_colonne_light_absente(self):
        class R:
            def __init__(self, code, text=""): self.status_code, self.text = code, text
            def raise_for_status(self): pass
        sb = b.Supabase("http://x", "k")
        sent, replies = [], [R(400, "Could not find the 'light' column of 'printer_status' in the schema cache"), R(201)]
        sb.session.post = lambda url, json, timeout, headers=None: (sent.append(json), replies.pop(0))[1]
        sb.upsert([{"serial": "A", "job_name": "x", "light": "on"}])
        self.assertIn("light", sent[0][0])
        self.assertNotIn("light", sent[1][0])
        self.assertIn("job_name", sent[1][0])
        self.assertTrue(sb.job_name_column)


def ams_report(remain0=80, remain1=-1, tray_now="0", uuid0="A1B2C3D4E5F60718293A4B5C6D7E8F90"):
    """Rapport AMS au format Bambu : A1 = PLA Basic rouge RFID, A2 = PETG d'une autre marque (sans RFID)."""
    return {"ams": {"tray_now": tray_now, "ams": [{"id": "0", "humidity": "4", "tray": [
        {"id": "0", "tray_type": "PLA", "tray_sub_brands": "PLA Basic", "tray_color": "C12E1FFF",
         "tray_weight": "1000", "remain": remain0, "tray_uuid": uuid0},
        {"id": "1", "tray_type": "PETG", "tray_sub_brands": "", "tray_color": "FFFFFFFF",
         "tray_weight": "1000", "remain": remain1, "tray_uuid": "0" * 32},
        {"id": "2"}, {"id": "3", "tray_type": ""}]}]}}


def make_3mf(filaments, plates=None):
    plates = plates or [(1, filaments)]
    xml = "<config>" + "".join(
        f'<plate><metadata key="index" value="{i}"/>' +
        "".join(f'<filament id="{n}" type="{t}" color="#{c}" used_m="{m}" used_g="{g}"/>' for n, (t, c, g, m) in enumerate(fs, 1)) +
        "</plate>" for i, fs in plates) + "</config>"
    buf = __import__("io").BytesIO()
    with __import__("zipfile").ZipFile(buf, "w") as z:
        z.writestr("Metadata/slice_info.config", xml)
        z.writestr("Metadata/plate_1.gcode", "G28")
    return buf.getvalue()


class FakeFTP:
    def __init__(self, files, listing=None): self.files, self.listing, self.calls = files, listing or {}, []
    def nlst(self, folder): return self.listing.get(folder, [])
    def retrbinary(self, cmd, cb):
        path = cmd[5:]; self.calls.append(path)
        if path not in self.files:
            raise b.ftplib.error_perm("550 introuvable")
        cb(self.files[path])
    def quit(self): pass


class Spools(unittest.TestCase):
    def test_bobines_publiees(self):
        p = printer()
        p.merge({"gcode_state": "IDLE", **ams_report()}, 1, wall=T0)
        ams = p.payload(2)["ams"]
        self.assertEqual([s["slot"] for s in ams], ["A1", "A2"])          # emplacements vides ignorés
        self.assertEqual(ams[0], {"slot": "A1", "type": "PLA", "brand": "PLA Basic", "color": "C12E1F", "remain": 80,
                                  "uuid": "A1B2C3D4E5F60718293A4B5C6D7E8F90", "weight": 1000, "active": True})
        self.assertEqual((ams[1]["remain"], ams[1]["uuid"], ams[1]["brand"]), (None, None, None))   # bobine sans RFID
        self.assertIsNone(p.payload(10_000)["ams"])                       # hors ligne

    def test_rapport_partiel_ne_perd_pas_l_ams(self):
        p = printer()
        p.merge({"gcode_state": "IDLE", **ams_report()}, 1, wall=T0)
        p.merge({"ams": {"tray_now": "1"}}, 2, wall=T0)                   # A1 : seul le champ modifié
        p.merge({"ams": {"ams": [{"id": "0", "tray": [{"id": "0", "remain": 75}]}]}}, 3, wall=T0)
        ams = p.payload(4)["ams"]
        self.assertEqual([(s["slot"], s["remain"], s["active"]) for s in ams], [("A1", 75, False), ("A2", None, True)])
        self.assertEqual(ams[0]["type"], "PLA")

    def test_emplacement_actif(self):
        self.assertEqual(b.active_slot({"ams": {"tray_now": "5"}}), "B2")
        self.assertEqual(b.active_slot({"ams": {"tray_now": "254"}}), "Ext")
        self.assertIsNone(b.active_slot({"ams": {"tray_now": "255"}}))
        self.assertIsNone(b.active_slot({}))

    def test_support_externe(self):
        d = {"ams": {"tray_now": "254"}, "vt_tray": {"id": "254", "tray_type": "TPU", "tray_color": "000000FF", "remain": 0}}
        [s] = b.ams_spools(d)
        self.assertEqual((s["slot"], s["type"], s["active"], s["remain"]), ("Ext", "TPU", True, None))   # jamais mesuré


class FileUsage(unittest.TestCase):
    def test_lecture_du_3mf(self):
        blob = make_3mf([("PLA", "C12E1F", "12.46", "4.18")])
        self.assertEqual(b.read_3mf_usage(blob, None), [{"id": 1, "type": "PLA", "color": "C12E1F", "used_g": 12.46, "used_m": 4.18}])

    def test_plateau_choisi(self):
        blob = make_3mf(None, plates=[(1, [("PLA", "FFFFFF", "5", "1")]), (2, [("PETG", "000000", "30", "10")])])
        self.assertEqual(b.read_3mf_usage(blob, 2)[0]["type"], "PETG")
        self.assertEqual(b.plate_index("/data/Metadata/plate_2.gcode"), 2)

    def test_emplacements_essayes(self):
        c = b.file_candidates("/sdcard/roue.gcode.3mf", "roue")
        self.assertEqual(c[0], "/roue.gcode.3mf")
        self.assertIn("/cache/roue.gcode.3mf", c)
        self.assertNotIn("/data/Metadata/plate_1.gcode", b.file_candidates("/data/Metadata/plate_1.gcode", "roue"))

    def test_telechargement(self):
        ftp = FakeFTP({"/cache/roue.gcode.3mf": make_3mf([("PLA", "C12E1F", "12.4", "4.1")])})
        usage, path = b.fetch_file_usage("ip", "code", "/data/Metadata/plate_1.gcode", "roue", ftp_factory=lambda: ftp)
        self.assertEqual((path, usage[0]["used_g"]), ("/cache/roue.gcode.3mf", 12.4))

    def test_recherche_par_nom(self):
        ftp = FakeFTP({"/cache/roue_v2_PLA.gcode.3mf": make_3mf([("PLA", "C12E1F", "8", "3")])},
                      listing={"/cache": ["roue_v2_PLA.gcode.3mf", "autre.3mf"]})
        usage, path = b.fetch_file_usage("ip", "code", "", "roue_v2", ftp_factory=lambda: ftp)
        self.assertEqual(path, "/cache/roue_v2_PLA.gcode.3mf")

    def test_fichier_introuvable(self):
        self.assertEqual(b.fetch_file_usage("ip", "code", "", "roue", ftp_factory=lambda: FakeFTP({})), ([], None))


def run_job(report_start, report_end, end_state="FINISH", percent=100):
    p = printer()
    p.merge({"gcode_state": "RUNNING", "subtask_name": "roue", "gcode_file": "/cache/roue.gcode.3mf", **report_start}, 1, wall=T0)
    p.merge({"mc_percent": percent, **report_end}, 2, wall=T0 + 3000)
    p.merge({"gcode_state": end_state}, 3, wall=T0 + 3600)
    [e] = p.pop_events()
    return e


class Consumption(unittest.TestCase):
    def test_suivi_pendant_l_impression(self):
        e = run_job(ams_report(remain0=80), ams_report(remain0=78))
        self.assertEqual(e["job"]["used"], ["A1"])
        a1 = e["job"]["slots"]["A1"]
        self.assertEqual((a1["remain"], a1["end"]["remain"]), (80, 78))
        self.assertEqual((e["percent"], e["subtask"], e["gcode_file"]), (100, "roue", "/cache/roue.gcode.3mf"))

    def test_grammes_du_fichier(self):
        e = run_job(ams_report(remain0=80), ams_report(remain0=78))
        [f] = b.filament_usage(e["job"], [{"type": "PLA", "color": "C12E1F", "used_g": 12.46, "used_m": 4.18}], 1.0)
        self.assertEqual((f["slot"], f["used_g"], f["used_m"], f["source"]), ("A1", 12.5, 4.18, "fichier"))
        self.assertEqual((f["remain_start"], f["remain_end"], f["uuid"]), (80, 78, "A1B2C3D4E5F60718293A4B5C6D7E8F90"))

    def test_prorata_en_cas_d_echec(self):
        e = run_job(ams_report(), ams_report(), end_state="FAILED", percent=40)
        self.assertEqual(e["percent"], 40)
        [f] = b.filament_usage(e["job"], [{"type": "PLA", "color": "C12E1F", "used_g": 50.0, "used_m": 16.0}], 0.4)
        self.assertEqual((f["used_g"], f["source"]), (20.0, "fichier (40 %)"))

    def test_sans_fichier_bobine_rfid(self):
        e = run_job(ams_report(remain0=80), ams_report(remain0=77))
        [f] = b.filament_usage(e["job"], [], 1.0)
        self.assertEqual((f["used_g"], f["source"]), (30.0, "ams"))

    def test_sans_fichier_bobine_classic(self):
        e = run_job(ams_report(tray_now="1"), ams_report(tray_now="1"))
        [f] = b.filament_usage(e["job"], [], 1.0)
        self.assertEqual((f["slot"], f["type"], f["used_g"], f["source"]), ("A2", "PETG", None, None))

    def test_deux_couleurs(self):
        e = run_job(ams_report(tray_now="0"), ams_report(tray_now="1"))
        self.assertEqual(e["job"]["used"], ["A1", "A2"])
        usage = [{"type": "PETG", "color": "FFFFFF", "used_g": 5.0, "used_m": 1.0},
                 {"type": "PLA", "color": "C12E1F", "used_g": 20.0, "used_m": 7.0}]
        out = b.filament_usage(e["job"], usage, 1.0)
        self.assertEqual([(f["slot"], f["used_g"]) for f in out], [("A1", 20.0), ("A2", 5.0)])

    def test_bobine_changee_pendant_l_impression(self):
        e = run_job(ams_report(remain0=2), ams_report(remain0=100, uuid0="F" * 32))
        a1 = e["job"]["slots"]["A1"]
        self.assertEqual((a1["uuid"], a1["remain"]), ("F" * 32, 100))   # nouvelle bobine : on repart d'elle

    def test_archive_et_mail(self):
        e = run_job(ams_report(remain0=80), ams_report(remain0=78))
        e["filaments"] = b.filament_usage(e["job"], [{"type": "PLA", "color": "C12E1F", "used_g": 12.46, "used_m": 4.18}], 1.0)
        row = b.archive_row(e, None)
        self.assertEqual((row["filament_g"], row["material"], len(row["filaments"])), (12.5, "PLA rouge", 1))
        self.assertIn("Filament : PLA Basic rouge (A1) : 12,5 g", b.format_event(e)["details"])
        e["filaments"] = [{"slot": "A2", "type": "PETG", "used_g": None, "source": None}]
        row = b.archive_row(e, None)
        self.assertNotIn("filament_g", row)                         # masse inconnue : à saisir dans la fiche
        self.assertIn("PETG (A2) : quantité à saisir", b.format_event(e)["details"])
        self.assertNotIn("filaments", b.archive_row({**EVENT}, None))

    def test_notifier_ne_bloque_jamais(self):
        n = b.Notifier(FakeStorage(), env={})
        n.files = b.JobFiles(None, {"A1SERIAL": {"ip": "192.0.2.1", "code": "x"}}, {})
        b.fetch_job_file, old = (lambda *a, **k: (_ for _ in ()).throw(OSError("refusé"))), b.fetch_job_file
        try:
            e = run_job(ams_report(remain0=80), ams_report(remain0=77))
            self.assertIsNone(n.job_file(e))
            self.assertEqual(n.filaments(e, n.job_file(e))[0]["used_g"], 30.0)      # repli sur les bobines RFID
            n.notify(e)
            self.assertEqual(n.supabase.rows[0]["filament_g"], 30.0)                # archivée quand même
        finally:
            b.fetch_job_file = old


class FilamentsColumn(unittest.TestCase):
    def test_colonne_absente(self):
        class R:
            def __init__(self, code, text=""): self.status_code, self.text = code, text
            def raise_for_status(self): pass
        sb = b.Supabase("http://x", "k")
        sent, replies = [], [R(400, "Could not find the 'filaments' column of 'print_jobs' in the schema cache"), R(201)]
        sb.session.post = lambda url, json, timeout, headers=None: (sent.append(json), replies.pop(0))[1]
        sb.archive_print({"job_name": "roue", "filaments": [], "filament_g": 3})
        self.assertNotIn("filaments", sent[1])
        self.assertEqual(sent[1]["filament_g"], 3)
        self.assertTrue(sb.print_jobs_table)                        # la table, elle, existe


class TwoX1C(unittest.TestCase):
    """Deux imprimantes du même modèle : la réservation doit être celle de la bonne X1C."""
    M = [{"id": "m1", "name": "Bambu X1C 1", "model": "X1 Carbon"}, {"id": "m2", "name": "Bambu X1C 2", "model": "X1 Carbon"}]

    def test_numeros_distincts(self):
        self.assertEqual(b.name_score("Bambu X1C 1", "Bambu X1C 2"), 0)
        self.assertEqual(b.name_score("Bambu X1C n°2", "Bambu X1C 2"), 3)
        self.assertEqual(b.best_machines(self.M, "S1", "Bambu X1C 1"), {"m1"})
        self.assertEqual(b.best_machines(self.M, "S2", "Bambu X1C 2"), {"m2"})

    def test_nom_ambigu_aucune_correspondance(self):
        same = [{"id": "m1", "name": "Bambu X1C"}, {"id": "m2", "name": "Bambu X1C"}]
        self.assertEqual(b.best_machines(same, "S1", "Bambu X1C 1"), set())

    def test_numero_de_serie_prioritaire(self):
        m = [{"id": "m1", "name": "Bambu X1C 2", "serialNumber": "S1"}, {"id": "m2", "name": "Bambu X1C 1"}]
        self.assertEqual(b.best_machines(m, "S1", "Bambu X1C 1"), {"m1"})
        self.assertEqual(b.best_machines(m, "S2", "Bambu X1C 1"), {"m2"})   # m1 est rattachée à une autre imprimante

    def test_reservation_de_la_bonne_imprimante(self):
        res = [reservation(id="r2", machineId="m2")]
        e1 = {**EVENT, "serial": "S1", "name": "Bambu X1C 1"}
        e2 = {**EVENT, "serial": "S2", "name": "Bambu X1C 2"}
        self.assertIsNone(b.find_reservation(e1, self.M, res))
        self.assertEqual(b.find_reservation(e2, self.M, res)["id"], "r2")


class UnknownLevel(unittest.TestCase):
    """Les imprimantes envoient 0 % quand le niveau est inconnu : ce n'est pas une bobine vide."""

    def test_zero_pour_cent_inconnu(self):
        p = printer()
        p.merge({"gcode_state": "IDLE", **ams_report(remain0=0, remain1=0)}, 1, wall=T0)
        self.assertEqual([s["remain"] for s in p.payload(2)["ams"]], [None, None])

    def test_pas_de_zero_gramme_estime(self):
        e = run_job(ams_report(remain0=0), ams_report(remain0=0))
        [f] = b.filament_usage(e["job"], [], 1.0)
        self.assertEqual((f["used_g"], f["source"]), (None, None))      # à saisir, et non « ≈ 0 g »


class StartupSlot(unittest.TestCase):
    """Au démarrage, l'AMS a encore l'ancienne bobine (A1) sélectionnée avant de charger A2."""

    def job(self):
        p = printer()
        p.merge({"gcode_state": "RUNNING", "mc_percent": 0, **ams_report(tray_now="0")}, 1, wall=T0)   # A1 un instant
        p.merge({"mc_percent": 0, **ams_report(tray_now="1")}, 2, wall=T0 + 60)                      # A2 chargée
        p.merge({"mc_percent": 60}, 3, wall=T0 + 1800)
        p.merge({"mc_percent": 100}, 4, wall=T0 + 3000)
        p.merge({"gcode_state": "FINISH"}, 5, wall=T0 + 3600)
        [e] = p.pop_events()
        return e

    def test_une_seule_ligne_avec_le_fichier(self):
        e = self.job()
        self.assertEqual(e["job"]["used"], ["A1", "A2"])
        out = b.filament_usage(e["job"], [{"type": "PETG", "color": "FFFFFF", "used_g": 11.8, "used_m": 3.97}], 1.0)
        self.assertEqual([(f["slot"], f["used_g"]) for f in out], [("A2", 11.8)])

    def test_une_seule_ligne_sans_fichier(self):
        out = b.filament_usage(self.job()["job"], [], 1.0)
        self.assertEqual([f["slot"] for f in out], ["A2"])

    def test_couleur_differente_dans_le_fichier(self):
        # Le fichier annonce un PLA « bleu », la bobine utilisée est un PLA rouge : c'est la même
        p = printer()
        p.merge({"gcode_state": "RUNNING", "mc_percent": 0, **ams_report(tray_now="0")}, 1, wall=T0)
        p.merge({"mc_percent": 100}, 2, wall=T0 + 3000)
        p.merge({"gcode_state": "FINISH"}, 3, wall=T0 + 3600)
        [e] = p.pop_events()
        [f] = b.filament_usage(e["job"], [{"type": "PLA", "color": "0A50C8", "used_g": 5.0, "used_m": 1.7}], 1.0)
        self.assertEqual((f["slot"], f["used_g"], f["color"]), ("A1", 5.0, "C12E1F"))   # couleur de la bobine de l'AMS

    def test_noms_de_couleur(self):
        self.assertEqual([b.color_name(c) for c in ("C12E1F", "000000", "FFFFFF", "0A50C8", "00AE42")],
                         ["rouge", "noir", "blanc", "bleu", "vert"])
        self.assertIsNone(b.color_name(None))
        self.assertEqual(b.spool_label({"type": "PLA", "brand": None, "color": "0A50C8", "slot": "A2"}), "PLA bleu (A2)")


# ─── Fichier de l'impression : vignette, objets, titre ────────────────────────

PNG = b"\x89PNG\r\n\x1a\n" + b"vignette"


def make_job_3mf(objects=(("roue.stl", "101"), ("roue.stl", "102"), ("axe", "103")), plate=1, extra=None,
                 title="Support de téléphone", plate_name="Plateau A", thumbs=None):
    """.3mf tranché au format Bambu Studio : slice_info, model_settings, 3dmodel (en-tête) et vignettes."""
    objs = "".join(f'<object identify_id="{i}" name="{n}" skipped="false" />' for n, i in objects)
    slice_info = (f'<config><header><header_item key="X-BBL-Client-Type" value="slicer"/></header>'
                  f'<plate><metadata key="index" value="{plate}"/><metadata key="prediction" value="2950"/>'
                  f'<metadata key="weight" value="11.83"/>{objs}'
                  f'<filament id="1" tray_info_idx="GFA00" type="PLA" color="#FFFFFF" used_m="3.97" used_g="11.83" />'
                  f'</plate></config>')
    settings = (f'<config><object id="2"><metadata key="name" value="roue"/></object><plate>'
                f'<metadata key="plater_id" value="{plate}"/><metadata key="plater_name" value="{plate_name}"/>'
                f'<metadata key="thumbnail_file" value="Metadata/plate_{plate}.png"/></plate></config>')
    model = ('<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" '
             'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">'
             f'<metadata name="Application">BambuStudio-01.10</metadata><metadata name="Title">{title}</metadata>'
             '<metadata name="Designer">Léa</metadata><resources><object id="1"><mesh>INVALIDE<</mesh></object>'
             '</resources></model>')
    buf = __import__("io").BytesIO()
    with __import__("zipfile").ZipFile(buf, "w") as z:
        z.writestr("Metadata/slice_info.config", slice_info)
        z.writestr("Metadata/model_settings.config", settings)
        z.writestr("3D/3dmodel.model", model)
        for name, data in (thumbs if thumbs is not None else {f"Metadata/plate_{plate}.png": PNG}).items():
            z.writestr(name, data)
        for name, data in (extra or {}).items():
            z.writestr(name, data)
    return buf.getvalue()


class JobFileContent(unittest.TestCase):
    def test_objets_titre_plateau_vignette(self):
        c = b.read_3mf(make_job_3mf(), None)
        self.assertEqual(c["meta"], {"objects": [{"name": "roue", "count": 2}, {"name": "axe", "count": 1}],
                                     "object_count": 3, "title": "Support de téléphone", "designer": "Léa",
                                     "plate": 1, "plate_name": "Plateau A", "prediction_min": 49, "weight_g": 11.8})
        self.assertEqual(c["thumb"], PNG)
        self.assertEqual(c["object_ids"], {"101": "roue", "102": "roue", "103": "axe"})
        self.assertEqual(c["filaments"][0]["used_g"], 11.83)

    def test_vignette_du_bon_plateau(self):
        blob = make_job_3mf(plate=3, thumbs={"Metadata/plate_1.png": PNG + b"1", "Metadata/plate_3.png": PNG + b"3"})
        c = b.read_3mf(blob, 3)
        self.assertEqual((c["thumb"], c["meta"]["plate"]), (PNG + b"3", 3))

    def test_vignette_absente_ou_invalide(self):
        self.assertIsNone(b.read_3mf(make_job_3mf(thumbs={}), None)["thumb"])
        self.assertIsNone(b.read_3mf(make_job_3mf(thumbs={"Metadata/plate_1.png": b"GIF89a"}), None)["thumb"])
        big = {"Metadata/plate_1.png": PNG + b"0" * b.THUMB_MAX_BYTES, "Metadata/plate_1_small.png": PNG + b"s"}
        self.assertEqual(b.read_3mf(make_job_3mf(thumbs=big), None)["thumb"], PNG + b"s")   # trop lourde : la petite

    def test_objets_ecartes_et_noms_nettoyes(self):
        xml = ('<config><plate><metadata key="index" value="1"/>'
               '<object identify_id="1" name="Engrenage.STL" skipped="false"/>'
               '<object identify_id="2" name="test.stl" skipped="true"/>'
               '<object identify_id="3" name="" skipped="false"/></plate></config>').encode()
        p = b.parse_plate(xml)
        self.assertEqual(p["objects"], [{"name": "Engrenage", "count": 1}, {"name": "Objet", "count": 1}])
        self.assertEqual(p["object_count"], 2)

    def test_fichier_minimal(self):
        c = b.read_3mf(make_3mf([("PLA", "C12E1F", "12.46", "4.18")]), None)   # autre trancheur : slice_info seul
        self.assertEqual((c["meta"], c["thumb"], c["filaments"][0]["used_g"]), ({"plate": 1}, None, 12.46))

    def test_fichiers_facultatifs_illisibles(self):
        blob = make_job_3mf(extra={})
        import io, zipfile
        buf = io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(blob)) as src, zipfile.ZipFile(buf, "w") as dst:
            for n in src.namelist():
                dst.writestr(n, b"<config><plate" if n == "Metadata/model_settings.config" else
                             b"<model><metadata" if n == "3D/3dmodel.model" else src.read(n))
        c = b.read_3mf(buf.getvalue(), None)
        self.assertEqual((c["meta"]["objects"][0]["name"], c["thumb"]), ("roue", PNG))
        self.assertNotIn("title", c["meta"])

    def test_objets_annules_pendant_l_impression(self):
        c = b.read_3mf(make_job_3mf(), None)
        meta = b.with_skipped(c["meta"], c["object_ids"], ["102"])
        self.assertEqual(meta["objects"][0], {"name": "roue", "count": 2, "skipped": 1})
        self.assertEqual(b.format_objects(meta), "Objets : roue ×2 (1 annulé) · axe")
        self.assertIs(b.with_skipped(c["meta"], c["object_ids"], []), c["meta"])

    def test_objets_au_dela_de_la_limite(self):
        meta = {"objects": [{"name": "a", "count": 1}], "object_count": 4}
        self.assertEqual(b.format_objects(meta), "Objets : a · + 3 autres")
        self.assertIsNone(b.format_objects({}))


def running(p, wall=T0, **report):
    p.merge({"gcode_state": "RUNNING", "subtask_name": "roue", "gcode_file": "/cache/roue.gcode.3mf", **report}, 1, wall=wall)


class JobFileTracking(unittest.TestCase):
    def test_cle_stable_grace_a_l_heure_de_debut(self):
        p = printer()
        running(p, gcode_start_time="1762430000")
        self.assertEqual(p.job_key, "A1SERIAL/1762430000")
        q = printer()                                   # pont redémarré pendant l'impression
        running(q, wall=T0 + 600, gcode_start_time="1762430000")
        self.assertEqual(q.job_key, p.job_key)
        r = printer()
        running(r)                                      # heure de début inconnue : heure observée
        self.assertEqual(r.job_key, f"A1SERIAL/{int(T0)}")

    def test_essais_espaces_et_limites(self):
        p = printer()
        self.assertIsNone(p.file_request(0))            # aucune impression
        running(p)
        req = p.file_request(100)
        self.assertEqual((req["key"], req["subtask"], req["last_try"]), (p.job_key, "roue", False))
        self.assertIsNone(p.file_request(101))          # lecture en cours
        p.file_result(req["key"], None)
        self.assertIsNone(p.file_request(120))          # nouvel essai une minute plus tard
        tries = 1
        t = 100
        while (r := p.file_request(t := t + b.FILE_RETRY_S)) is not None:
            tries += 1
            p.file_result(r["key"], None)
            last = r
        self.assertEqual((tries, last["last_try"]), (b.FILE_MAX_TRIES, True))

    def test_publie_puis_conserve_comme_derniere_piece(self):
        p = printer()
        running(p)
        req = p.file_request(100)
        p.file_result(req["key"], {"thumb": "k.png", "objects": [{"name": "roue", "count": 2}]})
        self.assertIsNone(p.file_request(1000))         # déjà lu
        self.assertEqual(p.payload(1)["job_meta"]["thumb"], "k.png")
        p.merge({"gcode_state": "FINISH"}, 2, wall=T0 + 60)
        [e] = p.pop_events()
        self.assertEqual((e["key"], e["meta"]["thumb"]), (req["key"], "k.png"))
        self.assertEqual(p.payload(2)["job_meta"]["thumb"], "k.png")   # carte : dernière pièce imprimée
        self.assertIsNone(p.payload(2 + b.STALE_S)["job_meta"])        # hors ligne : rien
        p.merge({"gcode_state": "RUNNING", "subtask_name": "axe"}, 3, wall=T0 + 600)   # nouvelle impression
        self.assertIsNone(p.payload(3)["job_meta"])
        p.file_result(req["key"], {"thumb": "ancienne.png"})          # résultat tardif de l'ancienne : ignoré
        self.assertIsNone(p.payload(3)["job_meta"])

    def test_objets_annules_dans_l_evenement(self):
        p = printer()
        running(p)
        p.merge({"s_obj": [102]}, 2, wall=T0 + 30)
        p.merge({"gcode_state": "FINISH"}, 3, wall=T0 + 60)
        self.assertEqual(p.pop_events()[0]["skipped_ids"], ["102"])


class FakeStorage:
    def __init__(self, ok=True): self.uploads, self.ok, self.rows = [], ok, []
    def upload_thumbnail(self, path, png): self.uploads.append((path, png)); return self.ok
    def archive_print(self, row): self.rows.append(row)
    def select_data(self, table): return []


class JobFilesReader(unittest.TestCase):
    def setUp(self):
        self.calls = []
        self.blob = make_job_3mf()
        def fake(ip, code, gcode_file, subtask, ftp_factory=None, timeout=20):
            self.calls.append(subtask)
            return b.read_3mf(self.blob, None), "/cache/roue.gcode.3mf"
        self.old, b.fetch_job_file = b.fetch_job_file, fake

    def tearDown(self):
        b.fetch_job_file = self.old

    def files(self, storage=None):
        p = printer()
        running(p, gcode_start_time="1762430000")
        storage = storage or FakeStorage()
        return b.JobFiles(storage, {p.serial: {"ip": "ip", "code": "c"}}, {p.serial: p}), p, storage

    def test_lu_une_fois_vignette_envoyee(self):
        files, p, storage = self.files()
        req = p.file_request(100)
        r = files.get(p.serial, req["key"], req["gcode_file"], req["subtask"], p.name, when="start")
        self.assertEqual(storage.uploads, [("A1SERIAL/1762430000.png", PNG)])
        self.assertEqual(r["meta"]["thumb"], "A1SERIAL/1762430000.png")
        self.assertEqual(p.payload(1)["job_meta"]["objects"][0], {"name": "roue", "count": 2})
        files.get(p.serial, req["key"], "", "roue", p.name)                 # fin : depuis le cache
        self.assertEqual((len(self.calls), len(storage.uploads)), (1, 1))

    def test_vignette_refusee_par_le_stockage(self):
        files, p, _ = self.files(FakeStorage(ok=False))
        r = files.get(p.serial, p.job_key, "", "roue", p.name)
        self.assertNotIn("thumb", r["meta"])
        self.assertEqual(r["meta"]["title"], "Support de téléphone")      # le reste est publié quand même

    def test_fichier_introuvable_puis_trouve(self):
        files, p, _ = self.files()
        found = self.blob
        self.blob = None
        b.fetch_job_file = lambda *a, **k: (self.calls.append("x"), (None, None))[1]
        req = p.file_request(100)
        self.assertIsNone(files.get(p.serial, req["key"], "", "roue", p.name, when="start"))
        self.assertIsNone(p.payload(1)["job_meta"])
        self.assertIsNotNone(p.file_request(100 + b.FILE_RETRY_S))          # nouvel essai autorisé
        b.fetch_job_file = lambda *a, **k: (b.read_3mf(found, None), "/cache/roue.gcode.3mf")
        self.assertEqual(files.get(p.serial, req["key"], "", "roue", p.name)["meta"]["plate"], 1)

    def test_erreur_inattendue_ne_bloque_pas(self):
        files, p, _ = self.files()
        b.fetch_job_file = lambda *a, **k: (_ for _ in ()).throw(MemoryError("plus de mémoire"))
        req = p.file_request(100)
        self.assertIsNone(files.get(p.serial, req["key"], "", "roue", p.name, when="start"))
        self.assertIsNotNone(p.file_request(100 + b.FILE_RETRY_S))          # pas resté « en cours »

    def test_lectures_simultanees_un_seul_telechargement(self):
        files, p, _ = self.files()
        import threading, time as _t
        def slow(*a, **k):
            self.calls.append("lent"); _t.sleep(0.2)
            return b.read_3mf(self.blob, None), "/cache/roue.gcode.3mf"
        b.fetch_job_file = slow
        out = []
        th = [threading.Thread(target=lambda: out.append(files.get(p.serial, p.job_key, "", "roue", p.name))) for _ in range(3)]
        [t.start() for t in th]
        [t.join() for t in th]
        self.assertEqual((len(self.calls), len(out)), (1, 3))
        self.assertTrue(all(o is out[0] for o in out))

    def test_fin_d_impression_archive_vignette_objets_et_mail(self):
        files, p, storage = self.files()
        p.merge({"s_obj": [103]}, 2, wall=T0 + 30)
        p.merge({"gcode_state": "FINISH"}, 3, wall=T0 + 3600)
        [e] = p.pop_events()
        n = b.Notifier(storage, env={})
        n.files = files
        n.notify(e)                                                         # lu à la fin (pas lu au démarrage)
        [row] = storage.rows
        self.assertEqual(row["job_meta"]["thumb"], "A1SERIAL/1762430000.png")
        self.assertEqual(row["job_meta"]["objects"][1], {"name": "axe", "count": 1, "skipped": 1})
        self.assertEqual(row["filament_g"], 11.8)
        details = b.format_event(e)["details"]
        self.assertIn("Modèle : Support de téléphone", details)
        self.assertIn("Objets : roue ×2 · axe (1 annulé)", details)
        self.assertEqual(p.payload(4)["job_meta"]["thumb"], "A1SERIAL/1762430000.png")   # carte : dernière pièce

    def test_sans_fichier_archive_quand_meme(self):
        files, p, storage = self.files()
        b.fetch_job_file = lambda *a, **k: (None, None)
        p.merge({"gcode_state": "FINISH"}, 3, wall=T0 + 3600)
        n = b.Notifier(storage, env={})
        n.files = files
        n.notify(p.pop_events()[0])
        self.assertNotIn("job_meta", storage.rows[0])


class ThumbnailStorage(unittest.TestCase):
    class R:
        def __init__(self, code, text=""): self.status_code, self.text, self.ok = code, text, code < 300
        def raise_for_status(self): pass

    def test_envoi_et_stockage_absent(self):
        sb = b.Supabase("http://x", "k")
        sent, replies = [], [self.R(200), self.R(400, '{"statusCode":"404","error":"Bucket not found"}')]
        sb.session.post = lambda url, data, headers, timeout: (sent.append((url, headers)), replies.pop(0))[1]
        self.assertTrue(sb.upload_thumbnail("S/1.png", PNG, now=0))
        self.assertEqual(sent[0], ("http://x/storage/v1/object/print-thumbnails/S/1.png",
                                   {"Content-Type": "image/png", "x-upsert": "true"}))
        self.assertFalse(sb.upload_thumbnail("S/2.png", PNG, now=10))
        self.assertFalse(sb.upload_thumbnail("S/3.png", PNG, now=20))     # pas de nouvel essai avant une heure
        self.assertEqual(len(sent), 2)

    def test_colonne_job_meta_absente(self):
        sb = b.Supabase("http://x", "k")
        sent, replies = [], [self.R(400, "Could not find the 'job_meta' column of 'print_jobs' in the schema cache"), self.R(201)]
        sb.session.post = lambda url, json, timeout, headers=None: (sent.append(json), replies.pop(0))[1]
        sb.archive_print({"job_name": "roue", "filaments": [], "job_meta": {"thumb": "x"}})
        self.assertNotIn("job_meta", sent[1])
        self.assertIn("filaments", sent[1])
        sent2, replies = [], [self.R(400, "Could not find the 'job_meta' column of 'printer_status'"), self.R(201)]
        sb.session.post = lambda url, json, timeout, headers=None: (sent2.append(json), replies.pop(0))[1]
        sb.upsert([{"serial": "A", "job_meta": None, "ams": None}])
        self.assertNotIn("job_meta", sent2[1][0])
        self.assertIn("ams", sent2[1][0])


# ─── Caméra : photo réelle en fin d'impression ────────────────────────────────

JPEG = b"\xff\xd8\xff\xe0" + b"photo"


class Proc:
    def __init__(self, code=0, out=b"", err=b""): self.returncode, self.stdout, self.stderr = code, out, err


def camera(results, enabled=True, ffmpeg="/usr/bin/ffmpeg", states=None):
    """Caméra avec ffmpeg imité : `results` = réponses successives (Proc ou exception)."""
    calls = []
    def run(cmd, capture_output, timeout):
        calls.append(cmd)
        r = results.pop(0)
        if isinstance(r, Exception):
            raise r
        return r
    cam = b.Camera({"A1SERIAL": {"ip": "192.0.2.5", "code": "AB12cd34"}}, states, enabled=enabled, run=run,
                   which=lambda name: ffmpeg, spawn=lambda fn, *args: fn(*args))
    return cam, calls


class CameraSnapshot(unittest.TestCase):
    def test_commande_ffmpeg(self):
        url = b.camera_url("192.0.2.5", "AB12cd34")
        self.assertEqual(url, "rtsps://bblp:AB12cd34@192.0.2.5:322/streaming/live/1")
        cmd = b.ffmpeg_command(url, "/usr/bin/ffmpeg")
        self.assertEqual(cmd[0], "/usr/bin/ffmpeg")
        self.assertLess(cmd.index("-skip_frame"), cmd.index("-i"))          # image clé : photo nette
        self.assertLess(cmd.index("-threads"), cmd.index("-i"))             # un seul fil : mémoire limitée
        self.assertEqual(cmd[cmd.index("-frames:v") + 1], "1")
        self.assertEqual(cmd[-3:], ["-f", "mjpeg", "pipe:1"])
        self.assertIn("%2F", b.camera_url("ip", "a/b"))                     # code d'accès échappé

    def test_photo_prise(self):
        cam, calls = camera([Proc(out=JPEG)])
        self.assertEqual(cam.snapshot("A1SERIAL", "X1C"), JPEG)
        self.assertEqual(calls[0][calls[0].index("-i") + 1], "rtsps://bblp:AB12cd34@192.0.2.5:322/streaming/live/1")

    def test_camera_inaccessible_signalee_une_fois_sans_le_code(self):
        err = b"rtsps://bblp:AB12cd34@192.0.2.5:322/streaming/live/1: Connection refused\n"
        cam, _ = camera([Proc(1, err=err), Proc(1, err=err), Proc(out=JPEG), Proc(1, err=err)])
        logs = []
        old, b.log = b.log, logs.append
        try:
            self.assertIsNone(cam.snapshot("A1SERIAL", "X1C"))
            self.assertIsNone(cam.snapshot("A1SERIAL", "X1C"))
            self.assertEqual(len(logs), 1)                                   # une seule ligne par cause
            self.assertNotIn("AB12cd34", logs[0])                            # code d'accès masqué
            self.assertIn("****", logs[0])
            self.assertIn("LAN Only Liveview", logs[0])
            self.assertEqual(cam.snapshot("A1SERIAL", "X1C"), JPEG)          # de nouveau accessible…
            cam.snapshot("A1SERIAL", "X1C")
            self.assertEqual(len(logs), 2)                                   # … un nouveau problème est signalé
        finally:
            b.log = old

    def test_reponse_qui_n_est_pas_une_image(self):
        cam, _ = camera([Proc(0, out=b"<html>"), Proc(-9), b.subprocess.TimeoutExpired("ffmpeg", 40)])
        self.assertIsNone(cam.snapshot("A1SERIAL", "X1C"))
        logs = []
        old, b.log = b.log, logs.append
        try:
            cam.warned.clear()
            self.assertIsNone(cam.snapshot("A1SERIAL", "X1C"))
            self.assertIn("mémoire", logs[0])                                # tué par la limite du service
            self.assertIsNone(cam.snapshot("A1SERIAL", "X1C"))               # délai dépassé
        finally:
            b.log = old

    def test_photo_trop_lourde(self):
        cam, _ = camera([Proc(out=JPEG + b"0" * b.PHOTO_MAX_BYTES)])
        self.assertIsNone(cam.snapshot("A1SERIAL", "X1C"))

    def test_sans_ffmpeg_ou_desactivee(self):
        cam, calls = camera([], ffmpeg=None)
        self.assertIsNone(cam.snapshot("A1SERIAL", "X1C"))
        self.assertIn("ffmpeg absent", cam.status())
        cam, calls = camera([], enabled=False)
        self.assertIsNone(cam.snapshot("A1SERIAL", "X1C"))
        self.assertEqual((calls, cam.status()), ([], "désactivée (CAMERA_PHOTO=0)"))
        cam, calls = camera([])
        self.assertIsNone(cam.snapshot("INCONNUE", "?"))                    # imprimante non configurée
        self.assertEqual(calls, [])


def printing(layers=50, t=0.0):
    p = printer()
    p.merge({"gcode_state": "PREPARE", "subtask_name": "roue", "gcode_start_time": "1762430000"}, t, wall=T0)
    p.merge({"gcode_state": "RUNNING", "layer_num": 1, "total_layer_num": layers}, t + 1, wall=T0 + 1)
    return p


def layer(p, n, t, **extra):
    p.merge({"layer_num": n, **extra}, t, wall=T0 + t)


class PhotoTiming(unittest.TestCase):
    """Photos prises pendant l'impression, au début d'une couche : jamais pendant la descente du plateau."""

    def take(self, p, t, image=JPEG):
        key = p.photo_request(t)
        if key:
            p.photo_result(key, image, wall=T0 + t)
        return key is not None

    def test_premiere_couche_puis_au_plus_toutes_les_2_minutes(self):
        p = printing()
        self.assertTrue(self.take(p, 2))                       # début de la 1re couche
        self.assertFalse(self.take(p, 10))                     # même couche
        layer(p, 2, 60)
        self.assertFalse(self.take(p, 61))                     # moins de 2 min depuis la précédente
        layer(p, 3, 125)
        self.assertTrue(self.take(p, 126))
        self.assertEqual(p.photo_layer, 3)

    def test_jamais_loin_d_un_changement_de_couche(self):
        p = printing()
        self.take(p, 2)
        layer(p, 2, 60)
        self.assertFalse(self.take(p, 200))                    # 2 min écoulées, mais la couche a commencé il y a 140 s

    def test_deux_dernieres_couches_toujours(self):
        p = printing(layers=10)
        self.take(p, 2)
        layer(p, 9, 20)
        self.assertTrue(self.take(p, 21))                      # avant-dernière couche : même avant 2 min
        layer(p, 10, 40)
        self.assertTrue(self.take(p, 41))                      # dernière couche
        self.assertFalse(self.take(p, 80))                     # G-code de fin : état RUNNING, couche inchangée

    def test_fin_d_impression_derniere_photo_archivee(self):
        p = printing(layers=10)
        self.take(p, 2, b"\xff\xd8\xffcouche1")
        layer(p, 10, 300)
        self.take(p, 301, b"\xff\xd8\xffcouche10")
        p.merge({"gcode_state": "RUNNING", "mc_percent": 100}, 330, wall=T0 + 330)   # descente du plateau
        self.assertIsNone(p.photo_request(331))
        p.merge({"gcode_state": "FINISH"}, 360, wall=T0 + 360)
        [e] = p.pop_events()
        self.assertEqual((e["photo_image"], e["photo_at"]), (b"\xff\xd8\xffcouche10", T0 + 301))
        self.assertIsNone(p.job_photo)                          # oubliée pour l'impression suivante

    def test_photo_arrivee_apres_la_fin_ignoree(self):
        p = printing()
        key = p.photo_request(2)
        p.merge({"gcode_state": "FAILED"}, 3, wall=T0 + 3)
        p.photo_result(key, JPEG, wall=T0 + 4)
        self.assertIsNone(p.job_photo)
        self.assertIsNone(p.pop_events()[0]["photo_image"])

    def test_une_photo_a_chaque_mise_en_pause(self):
        p = printing()
        self.take(p, 2)
        p.merge({"gcode_state": "PAUSE"}, 30, wall=T0 + 30)
        self.assertTrue(self.take(p, 31))                      # pause (détection de « spaghetti »…) : photo
        self.assertFalse(self.take(p, 300))                    # une seule par pause
        p.merge({"gcode_state": "RUNNING", "layer_num": 2}, 400, wall=T0 + 400)
        p.merge({"gcode_state": "PAUSE"}, 500, wall=T0 + 500)
        self.assertTrue(self.take(p, 501))

    def test_une_photo_a_la_fois(self):
        p = printing()
        self.assertIsNotNone(p.photo_request(2))
        layer(p, 2, 200)
        self.assertIsNone(p.photo_request(201))                # la précédente n'est pas encore revenue

    def test_pas_de_photo_hors_impression(self):
        p = printer()
        p.merge({"gcode_state": "IDLE", "layer_num": 5}, 1, wall=T0)
        self.assertIsNone(p.photo_request(2))
        p.merge({"gcode_state": "PREPARE", "subtask_name": "roue"}, 3, wall=T0 + 3)
        self.assertIsNone(p.photo_request(4))                  # préparation : pas encore de couche

    def test_camera_prend_les_photos_demandees(self):
        p = printing()
        cam, calls = camera([Proc(out=JPEG), Proc(1, err=b"refused")], states={"A1SERIAL": p})
        cam.poll(2)
        self.assertEqual((len(calls), p.job_photo), (1, JPEG))
        layer(p, 2, 200)
        cam.poll(201)                                          # échec : la photo précédente est gardée
        self.assertEqual((len(calls), p.job_photo, p.photo_busy), (2, JPEG, False))
        cam2, calls2 = camera([], ffmpeg=None, states={"A1SERIAL": printing()})
        cam2.poll(2)
        self.assertEqual(calls2, [])                           # sans ffmpeg : rien


class FakeStorageWithPhotos(FakeStorage):
    def __init__(self, ok=True, photo_ok=True): super().__init__(ok); self.photos, self.photo_ok = [], photo_ok
    def upload_photo(self, path, jpeg): self.photos.append((path, jpeg)); return self.photo_ok


class EndPhoto(unittest.TestCase):
    def finished(self, kind="FINISH", photo=JPEG):
        p = printing(layers=10)
        key = p.photo_request(2)
        p.photo_result(key, photo, wall=T0 + 2)
        p.merge({"gcode_state": kind}, 3, wall=T0 + 600)
        return p, p.pop_events()[0]

    def test_photo_archivee_et_annoncee(self):
        storage = FakeStorageWithPhotos()
        _, e = self.finished()
        logs = []
        old, b.log = b.log, logs.append
        try:
            b.Notifier(storage, env={}).notify(e)
        finally:
            b.log = old
        self.assertEqual(storage.photos, [("camera/A1SERIAL/1762430000.jpg", JPEG)])
        self.assertEqual(storage.rows[0]["photos"], ["camera/A1SERIAL/1762430000.jpg"])
        self.assertIn("Photo : dernière image de la caméra pendant l'impression", b.format_event(e)["details"])
        self.assertTrue(any("598 s avant la fin" in line for line in logs), logs)

    def test_photo_aussi_en_cas_d_echec(self):
        storage = FakeStorageWithPhotos()
        _, e = self.finished("FAILED")
        b.Notifier(storage, env={}).notify(e)
        self.assertEqual((storage.rows[0]["result"], len(storage.rows[0]["photos"])), ("failed", 1))

    def test_sans_photo_l_archive_part_quand_meme(self):
        for storage, photo in ((FakeStorageWithPhotos(photo_ok=False), JPEG), (FakeStorageWithPhotos(), None)):
            _, e = self.finished(photo=photo)
            b.Notifier(storage, env={}).notify(e)
            self.assertEqual(len(storage.rows), 1)
            self.assertNotIn("photos", storage.rows[0])
            self.assertNotIn("Photo :", b.format_event(e)["details"])

    def test_pas_de_photo_pour_une_alerte_de_code(self):
        storage = FakeStorageWithPhotos()
        p = printer()
        p.set_auth_error(True, wall=T0)
        b.Notifier(storage, env={}).notify(p.pop_events()[0])
        self.assertEqual((storage.photos, storage.rows), ([], []))

    def test_stockages_independants(self):
        class R:
            def __init__(self, code, text=""): self.status_code, self.text, self.ok = code, text, code < 300
        sb = b.Supabase("http://x", "k")
        sent, replies = [], [R(404, "Bucket not found"), R(200)]
        sb.session.post = lambda url, data, headers, timeout: (sent.append((url, headers["Content-Type"])), replies.pop(0))[1]
        self.assertFalse(sb.upload_thumbnail("S/1.png", PNG, now=0))
        self.assertTrue(sb.upload_photo("camera/S/1.jpg", JPEG, now=1))   # vignettes absentes : photos quand même
        self.assertEqual(sent[1], ("http://x/storage/v1/object/print-photos/camera/S/1.jpg", "image/jpeg"))


# ─── Filament réellement poussé jusqu'à la couche atteinte (G-code) ──────────

def bambu_gcode(layers=10, per_layer=(100.0, 0.0), second_from=None, purge=20.0):
    """G-code au format Bambu Studio : démarrage (chargement T0, purge), couches marquées « ; CHANGE_LAYER »
    puis « M73 L<n> », rétractions, changement de filament (T1) avec purge à partir de la couche `second_from`."""
    out = ["; HEADER_BLOCK_START", f"; total layer number: {layers}", "; HEADER_BLOCK_END",
           "M73 P0 R60", "M83", "M620 S0A", "    T0", "M621 S0A",
           "G92 E0", f"G1 X18 Y1 E{purge} F300 ; ligne de purge"]
    tool = 0
    for n in range(1, layers + 1):
        out += ["; CHANGE_LAYER", f"; Z_HEIGHT: {n * 0.2:.1f}", "G1 E-.8 F1800",
                f"; layer num/total_layer_count: {n}/{layers}", "; update layer progress", f"M73 L{n}",
                f"M991 S0 P{n - 1} ;notify layer change", "G1 E.8 F1800"]
        want = 1 if second_from and n >= second_from else 0
        if want != tool:
            out += ["M620 S1A", "T1", "M621 S1A", "; FLUSH_START", "G1 E30 F300", "; FLUSH_END"]
            tool = want
        amount = per_layer[1] if tool == 1 else per_layer[0]
        for k in range(4):   # quatre segments par couche
            out.append(f"G1 X{k} Y{k} E{amount / 4:.5f} ; WIPE")
        out.append(f"G2 X1 Y1 I1 J0 E0 ; arc sans filament")
    out += ["M620 S255", "T255", "M621 S255", "G1 E-5", "M73 P100 R0"]
    return ("\n".join(out) + "\n").encode()


def lines(blob): return __import__("io").BytesIO(blob)


class GcodeLayers(unittest.TestCase):
    def test_couches_et_purge(self):
        g = b.parse_gcode_layers(lines(bambu_gcode(layers=10)))
        self.assertEqual(g["count"], 10)
        # Rétraction écrite avant « M73 L » : 0,8 mm comptés dans la couche précédente (≈ 2 mg)
        self.assertAlmostEqual(g["layers"][0][0], 20.0, delta=1)     # purge du démarrage
        self.assertAlmostEqual(g["layers"][5][0], 100.0, delta=1)    # rétraction et retour s'annulent
        self.assertNotIn(255, {k for seg in g["layers"] for k in seg})  # déchargement final ignoré

    def test_mode_absolu(self):
        gcode = b"M82\nT0\nG92 E0\nG1 E5\nM73 L1\nG1 X1 E15\nG1 E14.2\nG1 E15\nG92 E0\nM73 L2\nG1 X2 E20\n"
        self.assertEqual(b.parse_gcode_layers(lines(gcode))["layers"], [{0: 5.0}, {0: 10.0}, {0: 20.0}])

    def test_deux_filaments(self):
        g = b.parse_gcode_layers(lines(bambu_gcode(layers=10, per_layer=(100.0, 50.0), second_from=6)))
        self.assertNotIn(1, g["layers"][5])
        self.assertAlmostEqual(g["layers"][6][1], 30.0 + 50.0, delta=1)   # purge du changement + couche
        self.assertAlmostEqual(sum(seg.get(1, 0) for seg in g["layers"]), 30 + 5 * 50, delta=1)

    def test_sans_marqueur_m73(self):
        blob = b"\n".join(l for l in bambu_gcode(layers=3).split(b"\n") if not l.startswith(b"M73 L"))
        g = b.parse_gcode_layers(lines(blob))
        self.assertEqual(g["count"], 3)                               # repli sur « ; CHANGE_LAYER »

    def test_sans_changement_de_filament(self):
        g = b.parse_gcode_layers(lines(b"M83\nG1 E5\nM73 L1\nG1 X1 E2\nM73 L2\nG1 X2 E3\n"))
        self.assertEqual(g["layers"], [{0: 5.0}, {0: 2.0}, {0: 3.0}])

    def test_reperes_bambu_t1000_t1100_ne_changent_pas_le_filament(self):
        # Extraits du G-code de démarrage de la X1C : T1000 (repère de la buse), T1100 (repère du lidar)
        gcode = (b"M83\nM620 S1A\nT1\nM621 S1A\nT1000\nG0 F1200.0 X231 Y15 Z0.2 E0.741\nT1100\n"
                 b"G1 X235 E2\nT1000 ; change to nozzle space\nG1 X18 E15 ; purge\nM73 L1\nG1 X1 E10\n"
                 b"M620 S255\nT255\nM621 S255\nG1 E-5\n")
        g = b.parse_gcode_layers(lines(gcode))
        self.assertAlmostEqual(g["layers"][0][1], 0.741 + 2 + 15)   # calibration et purge : filament 2
        self.assertEqual(g["layers"][1], {1: 10.0})                    # après T255 : plus rien de compté

    def test_rien_d_exploitable(self):
        self.assertIsNone(b.parse_gcode_layers(lines(b"G28\nM104 S200\n")))
        self.assertIsNone(b.parse_gcode_layers(lines(b"M83\nG1 E5\n")))   # aucune couche repérée


class GcodeConsumption(unittest.TestCase):
    FIL = [{"id": 1, "type": "PLA", "color": "FFFFFF", "used_g": 30.0, "used_m": 10.0}]

    def test_arret_a_mi_hauteur(self):
        g = b.parse_gcode_layers(lines(bambu_gcode(layers=10, purge=20.0)))   # 20 + 10 × 100 = 1020 mm
        done, source = b.gcode_consumption(g, self.FIL, 5, 10)
        # purge + couches 1 à 4 + moitié de la 5e = 470 mm sur 1020
        self.assertAlmostEqual(done[0]["used_g"], 30 * 470 / 1020, delta=0.05)
        self.assertEqual(source, "gcode (couche 5/10)")

    def test_multicolore_couleur_jamais_atteinte(self):
        g = b.parse_gcode_layers(lines(bambu_gcode(layers=10, per_layer=(100.0, 50.0), second_from=8)))
        fil = self.FIL + [{"id": 2, "type": "PLA", "color": "0A50C8", "used_g": 4.0, "used_m": 1.3}]
        done, _ = b.gcode_consumption(g, fil, 4, 10)
        self.assertEqual([f["id"] for f in done], [1])               # le bleu n'a pas encore servi : rien
        done, _ = b.gcode_consumption(g, fil, 9, 10)
        blue = next(f for f in done if f["id"] == 2)
        # bleu : purge (30) + couche 8 (50) + moitié de la 9e (25) = 105 sur 30 + 3 × 50 = 180
        self.assertAlmostEqual(blue["used_g"], 4.0 * 105 / 180, delta=0.05)

    def test_echec_pendant_le_demarrage(self):
        g = b.parse_gcode_layers(lines(bambu_gcode(layers=10, purge=20.0)))
        done, _ = b.gcode_consumption(g, self.FIL, 0, 10)
        self.assertAlmostEqual(done[0]["used_g"], 30 * 10 / 1020, delta=0.05)   # moitié de la purge

    def test_derniere_couche_depassee(self):
        g = b.parse_gcode_layers(lines(bambu_gcode(layers=10)))
        self.assertEqual(b.gcode_consumption(g, self.FIL, 11, 10)[0][0]["used_g"], 30.0)

    def test_calcul_refuse_si_pas_sur(self):
        g = b.parse_gcode_layers(lines(bambu_gcode(layers=10)))
        self.assertIsNone(b.gcode_consumption(g, self.FIL, 5, 25))   # autre nombre de couches : autre fichier
        self.assertIsNone(b.gcode_consumption(g, [{**self.FIL[0], "id": None}], 5, 10))
        self.assertIsNone(b.gcode_consumption(g, [{**self.FIL[0], "id": 3}], 5, 10))   # T2 jamais utilisé
        self.assertIsNone(b.gcode_consumption(None, self.FIL, 5, 10))
        self.assertIsNone(b.gcode_consumption(g, self.FIL, None, 10))  # couche jamais transmise


def job_3mf_with_gcode(gcode: bytes, filaments=(("1", "PLA", "FFFFFF", "30", "10"),)):
    fil = "".join(f'<filament id="{i}" type="{t}" color="#{c}" used_g="{g}" used_m="{m}" />' for i, t, c, g, m in filaments)
    buf = __import__("io").BytesIO()
    with __import__("zipfile").ZipFile(buf, "w", __import__("zipfile").ZIP_DEFLATED) as z:
        z.writestr("Metadata/slice_info.config", f'<config><plate><metadata key="index" value="1"/>{fil}</plate></config>')
        z.writestr("Metadata/plate_1.gcode", gcode)
    return buf.getvalue()


class StoppedPrint(unittest.TestCase):
    def setUp(self):
        self.old = b.fetch_job_file

    def tearDown(self):
        b.fetch_job_file = self.old

    def stop_at(self, layer, total=10, kind="FAILED", percent=48, report_layer=True, blob=None):
        blob = blob or job_3mf_with_gcode(bambu_gcode(layers=10, purge=20.0))
        b.fetch_job_file = lambda *a, **k: (b.read_3mf(blob, None), "/cache/roue.gcode.3mf")
        p = printer()
        p.merge({"gcode_state": "PREPARE", "subtask_name": "roue", "layer_num": 120, "total_layer_num": 120}, 1, wall=T0)
        p.merge({"gcode_state": "RUNNING", **({"layer_num": layer, "total_layer_num": total} if report_layer else {}),
                 "mc_percent": percent, **ams_report(tray_now="0")}, 2, wall=T0 + 60)
        p.merge({"gcode_state": kind}, 3, wall=T0 + 600)
        e = p.pop_events()[0]
        storage = FakeStorage()
        n = b.Notifier(storage, env={})
        n.files = b.JobFiles(storage, {p.serial: {"ip": "ip", "code": "c"}}, {p.serial: p})
        n.notify(e)
        return e, storage.rows[0]

    def test_echec_compte_jusqu_a_la_couche_atteinte(self):
        e, row = self.stop_at(5)
        self.assertEqual((e["layer"], e["total_layers"]), (5, 10))
        [f] = row["filaments"]
        self.assertEqual((f["slot"], f["source"]), ("A1", "gcode (couche 5/10)"))
        self.assertAlmostEqual(f["used_g"], 30 * 470 / 1020, delta=0.1)
        self.assertIn("jusqu'à la couche 5/10, d'après le G-code", b.format_event(e)["details"])

    def test_valeur_restee_de_l_impression_precedente_ignoree(self):
        e, row = self.stop_at(5, report_layer=False)        # aucune couche transmise pendant cette impression
        self.assertIsNone(e["layer"])
        self.assertEqual(row["filaments"][0]["source"], "fichier (48 %)")   # repli : prorata de l'avancement

    def test_impression_terminee_grammes_prevus(self):
        e, row = self.stop_at(10, kind="FINISH", percent=100)
        self.assertEqual((row["filaments"][0]["used_g"], row["filaments"][0]["source"]), (30.0, "fichier"))

    def test_autre_fichier_repli_sur_le_prorata(self):
        e, row = self.stop_at(5, total=42)                    # nombre de couches différent du G-code lu
        self.assertEqual(row["filaments"][0]["source"], "fichier (48 %)")

    def test_gros_fichier_passe_par_le_disque(self):
        import io, zipfile, tempfile
        blob = job_3mf_with_gcode(bambu_gcode(layers=10))
        with tempfile.SpooledTemporaryFile(max_size=16) as f:   # débordement sur disque dès 16 octets
            f.write(blob); f.seek(0)
            c = b.read_3mf(f, None)
        self.assertEqual((c["gcode"]["count"], c["filaments"][0]["used_g"]), (10, 30.0))


# ─── Compte du pont (accès limité) ────────────────────────────────────────────

class Resp:
    def __init__(self, code, body=None, text=None):
        self.status_code, self._body = code, body
        self.text = text if text is not None else __import__("json").dumps(body or {})
        self.ok = code < 300
    def json(self):
        if self._body is None:
            raise ValueError("pas de JSON")
        return self._body
    def raise_for_status(self):
        if not self.ok:
            raise b.requests.HTTPError(self.text, response=self)


def token(n, expires=3600):
    return {"access_token": f"jeton{n}", "refresh_token": f"renouvellement{n}", "expires_in": expires}


class Clock:
    def __init__(self): self.t = 1000.0
    def __call__(self): return self.t


def account(replies):
    """Session du compte du pont avec Supabase Auth imité : `replies` = réponses successives."""
    clock, grants = Clock(), []
    def post(url, json, timeout, headers):
        grants.append((url.split("grant_type=")[1], dict(json), headers["apikey"]))
        r = replies.pop(0)
        if isinstance(r, Exception):
            raise r
        return r
    return b.AccountSession("https://x.supabase.co/", "cle-publique", "pont@fabstock.invalid", "secret",
                            clock=clock, token_post=post), clock, grants


class BridgeAccount(unittest.TestCase):
    def setUp(self):
        self.logs = []
        self.old_log, b.log = b.log, self.logs.append

    def tearDown(self):
        b.log = self.old_log

    def test_connexion_puis_meme_jeton(self):
        s, clock, grants = account([Resp(200, token(1))])
        s.ensure()
        self.assertEqual(grants, [("password", {"email": "pont@fabstock.invalid", "password": "secret"}, "cle-publique")])
        self.assertEqual((s.headers["Authorization"], s.headers["apikey"]), ("Bearer jeton1", "cle-publique"))
        clock.t += 3000                                       # 50 min : encore valable
        s.ensure()
        self.assertEqual(len(grants), 1)

    def test_renouvellement_avant_expiration(self):
        s, clock, grants = account([Resp(200, token(1)), Resp(200, token(2))])
        s.ensure()
        clock.t += 3301                                       # moins de 5 min avant l'expiration
        s.ensure()
        self.assertEqual(grants[1][:2], ("refresh_token", {"refresh_token": "renouvellement1"}))
        self.assertEqual(s.headers["Authorization"], "Bearer jeton2")

    def test_session_revoquee_nouvelle_connexion(self):
        s, clock, grants = account([Resp(200, token(1)), Resp(400, {"error_description": "Invalid Refresh Token"}),
                                    Resp(200, token(3))])
        s.ensure()
        clock.t += 3400
        s.ensure()
        self.assertEqual([g[0] for g in grants], ["password", "refresh_token", "password"])
        self.assertEqual(s.headers["Authorization"], "Bearer jeton3")

    def test_mot_de_passe_refuse_pause_d_une_minute(self):
        s, clock, grants = account([Resp(400, {"error": "invalid_grant", "error_description": "Invalid login credentials"}),
                                    Resp(200, token(1))])
        with self.assertRaises(b.requests.HTTPError) as e:
            s.ensure()
        self.assertIn("Invalid login credentials", str(e.exception))
        clock.t += 30
        with self.assertRaises(b.requests.HTTPError):
            s.ensure()                                        # pas de nouvel essai avant une minute
        self.assertEqual(len(grants), 1)
        self.assertEqual(len([l for l in self.logs if "Compte du pont" in l]), 1)   # signalé une fois
        clock.t += 31
        s.ensure()
        self.assertEqual(len(grants), 2)
        self.assertTrue(any("de nouveau connecté" in l for l in self.logs))

    def test_reseau_coupe_pendant_la_connexion(self):
        s, clock, grants = account([b.requests.ConnectionError("pare-feu"), Resp(200, token(1))])
        with self.assertRaises(b.requests.ConnectionError):
            s.ensure()
        clock.t += 61
        s.ensure()
        self.assertEqual(s.headers["Authorization"], "Bearer jeton1")

    def test_jeton_refuse_nouvelle_tentative(self):
        s, clock, grants = account([Resp(200, token(1)), Resp(200, token(2))])
        sent = []
        replies = [Resp(401, {"code": "PGRST303", "message": "JWT expired"}), Resp(201)]
        def fake(self_, method, url, *a, **kw):
            sent.append(self_.headers["Authorization"])
            return replies.pop(0)
        old, b.requests.Session.request = b.requests.Session.request, fake
        try:
            r = s.post("https://x.supabase.co/rest/v1/printer_status", json=[])
        finally:
            b.requests.Session.request = old
        self.assertEqual((r.status_code, sent), (201, ["Bearer jeton1", "Bearer jeton2"]))

    def test_refus_de_securite_sans_nouvelle_tentative(self):
        s, clock, grants = account([Resp(200, token(1))])
        replies = [Resp(403, {"code": "42501", "message": "new row violates row-level security policy"})]
        old, b.requests.Session.request = b.requests.Session.request, lambda self_, m, u, *a, **kw: replies.pop(0)
        try:
            self.assertEqual(s.get("https://x.supabase.co/rest/v1/inventory").status_code, 403)
        finally:
            b.requests.Session.request = old
        self.assertEqual(len(grants), 1)                      # pas de reconnexion pour un refus de droits

    def test_choix_du_mode(self):
        env = {"SUPABASE_URL": "https://x.supabase.co", "SUPABASE_SERVICE_KEY": "service"}
        sb = b.make_supabase(env)
        self.assertEqual((sb.mode, sb.session.headers["Authorization"]), ("clé service_role (accès complet)", "Bearer service"))
        sb = b.make_supabase({**env, "SUPABASE_BRIDGE_EMAIL": "pont@x", "SUPABASE_BRIDGE_PASSWORD": "p",
                              "SUPABASE_ANON_KEY": "publique"})
        self.assertIsInstance(sb.session, b.AccountSession)  # le compte du pont prime sur la clé
        self.assertEqual((sb.mode, sb.session.headers["apikey"]), ("compte du pont (accès limité)", "publique"))
        with self.assertRaises(SystemExit):
            b.make_supabase({**env, "SUPABASE_BRIDGE_EMAIL": "pont@x"})   # incomplet
        self.assertIsNone(b.make_supabase({"SUPABASE_SERVICE_KEY": "service"}))

    def test_fusion_reservee_au_statut(self):
        sb = b.Supabase("http://x", "k")
        self.assertNotIn("Prefer", sb.session.headers)
        sent = []
        sb.session.post = lambda url, json, timeout, headers=None: (sent.append((url.split("/rest/v1/")[1], headers)), Resp(201))[1]
        sb.session.patch = lambda url, json, timeout, headers=None: (sent.append(("patch", headers)), Resp(204))[1]
        sb.upsert([{"serial": "A"}])
        sb.archive_print({"job_name": "roue"})
        sb.update_command(4, "done")
        self.assertEqual(sent, [("printer_status?on_conflict=serial", {"Prefer": "resolution=merge-duplicates,return=minimal"}),
                                ("print_jobs", {"Prefer": "return=minimal"}),
                                ("patch", {"Prefer": "return=minimal"})])


if __name__ == "__main__":
    unittest.main()
