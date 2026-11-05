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
        self.assertIn("Impressions archivées", c["details"])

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


if __name__ == "__main__":
    unittest.main()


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
        sb.session.post = lambda url, json, timeout: (sent.append(json), replies.pop(0))[1]
        sb.upsert([{"serial": "A", "job_name": "x", "light": "on"}])
        self.assertIn("light", sent[0][0])
        self.assertNotIn("light", sent[1][0])
        self.assertIn("job_name", sent[1][0])
        self.assertTrue(sb.job_name_column)
