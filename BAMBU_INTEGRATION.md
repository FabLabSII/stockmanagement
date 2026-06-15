# Intégration Bambu Studio ↔ FabStock SII

> Document de réflexion — mis à jour 2026-06-15

---

## Objectif

Afficher en temps réel le statut de l'imprimante 3D Bambu Lab directement dans FabStock :
état (en impression, libre, en erreur…), progression, temps restant. Permettre de bloquer
automatiquement la réservation si la machine est occupée, notifier l'équipe, et à terme
piloter l'imprimante à distance depuis l'interface.

---

## Protocole Bambu Lab — MQTT

Les imprimantes Bambu communiquent via **MQTT** (publish/subscribe, port 8883, TLS).
Chaque imprimante expose un broker MQTT accessible :
- **en local** (même réseau WiFi/Ethernet que l'imprimante)
- **via le cloud Bambu** (API non officielle, reverse-engineerée par la communauté)

### Topics MQTT

| Topic | Direction | Description |
|---|---|---|
| `device/{serial}/report` | Imprimante → Script | État en temps réel |
| `device/{serial}/request` | Script → Imprimante | Commandes de pilotage |

### Données disponibles en temps réel (`gcode_state`)

| État MQTT | Label FabStock | Signification |
|---|---|---|
| `IDLE` | 🟢 Libre | Aucune impression en cours, prête |
| `FINISH` | 🟢 Libre (impression terminée) | Dernière impression achevée, non acquittée |
| `RUNNING` | 🔵 En impression | Impression active |
| `PAUSED` | 🟡 En pause | Impression suspendue |
| `PREPARE` | ⏳ Préparation | Chargement / préchauffage |
| `SLICING` | ⏳ Découpage | Découpage en cours |
| `FAILED` | 🔴 Erreur | Échec d'impression |

> `IDLE` et `FINISH` sont tous deux considérés comme **disponibles** pour la réservation.

### Autres champs temps réel

| Champ MQTT | Description |
|---|---|
| `mc_percent` | Progression en % (0–100) |
| `mc_remaining_time` | Temps restant estimé (minutes) |
| `layer_num` / `total_layer_num` | Couche actuelle / totale |
| `nozzle_temper` | Température buse (°C) |
| `bed_temper` | Température plateau (°C) |
| `print_error` | Code d'erreur si applicable |

---

## Fonctionnalités FabStock — tableau de priorisation

### Phase 1 — Monitoring & Notifications *(priorité haute)*

| Fonctionnalité | Déclencheur | Valeur | Complexité |
|---|---|---|---|
| **Badge statut live** sur carte machine | Temps réel MQTT | Visibilité immédiate | Faible |
| **"Occupée jusqu'à ~14h35"** sur carte machine | `RUNNING` + temps restant | Évite les conflits de réservation | Faible |
| **Bloquer réservation** si machine occupée | `gcode_state ∉ {IDLE, FINISH}` | Cohérence planning | Moyenne |
| **Email admins — impression démarrée** | Transition `→ RUNNING` | Surveillance à distance | Faible |
| **Email équipe — impression terminée** | Transition `→ FINISH` | Libération machine | Faible |
| **Email admins — erreur impression** | Transition `→ FAILED` | Réaction rapide | Faible |
| **Croisement réservation active** | Supabase → qui a réservé | Identifier l'utilisateur dans l'email | Moyenne |

> Tous les emails via **EmailJS** (déjà en place dans FabStock).

---

### Phase 2 — Pilotage à distance *(priorité moyenne)*

| Fonctionnalité | Commande MQTT | Valeur | Risque |
|---|---|---|---|
| **Arrêt d'urgence** depuis FabStock | `{"print": {"command": "stop"}}` | Supervision distante | Faible (irréversible, confirmer avant) |
| **Pause / Reprise** | `{"print": {"command": "pause/resume"}}` | Flexibilité | Moyen (état machine) |
| **Changer vitesse** | `{"print": {"command": "print_speed", "param": "1-4"}}` | Optimisation | Faible |
| **Contrôle éclairage chambre** | `{"system": {"command": "ledctrl", ...}}` | Confort / caméra | Faible |

---

### Phase 3 — Caméra *(priorité basse, phase 2+)*

L'imprimante expose un flux RTSP local (même réseau) :
```
rtsps://{IP_IMPRIMANTE}:322/streaming/live/1
  username : bblp
  password : {code_accès}
```

| Option | Description | Complexité |
|---|---|---|
| **Snapshot proxy** (recommandé) | Script capture une image /30s → Supabase Storage → affichée dans la fiche machine | Moyenne |
| **Flux live HLS** | ffmpeg convertit RTSP → HLS → lecteur dans FabStock | Élevée |
| **Snapshots horodatés** | Historique photo de l'impression en Supabase Storage | Moyenne |

> Via **cloud MQTT** : Bambu envoie parfois des miniatures JPEG en base64 (`ipcam_record`),
> mais non documenté et dépendant du firmware — non recommandé en production.

---

## Ce que MQTT ne permet pas

- **Identifier l'utilisateur** qui a lancé l'impression (MQTT donne l'état machine, pas l'identité) → croiser avec les réservations Supabase
- **Lancer une nouvelle impression** sans upload préalable du `.gcode` via FTP (port 990, credentials identiques au MQTT local)
- **Accès caméra cloud** : protocole propriétaire Bambu, non accessible via MQTT standard

---

## Options d'intégration

### ✅ Option A — Bridge MQTT local → Supabase *(recommandée)*

Un script Python/Node.js tourne en permanence sur un PC ou Raspberry Pi du FabLab.
Il se connecte à l'imprimante via MQTT local et pousse l'état dans Supabase.
FabStock lit via **Supabase Realtime** → mise à jour instantanée sans rechargement.

```
Imprimante Bambu
      │ MQTT local (port 8883, TLS)
      ▼
Script bridge (Python — PC/Raspberry Pi FabLab)
      │ REST API Supabase
      ▼
Supabase — colonne live_status dans table machines
      │ Supabase Realtime
      ▼
FabStock (navigateur) — carte machine mise à jour en direct
      │
      ▼ (si RUNNING/FINISH/FAILED détecté)
EmailJS — notification admins / équipe
```

**Avantages** : temps réel, robuste, pas de dépendance au cloud Bambu, accès caméra RTSP possible.
**Inconvénient** : nécessite un appareil allumé en permanence sur le réseau du FabLab.

**Script** : `tools/bambu_local_mqtt.py`
```bash
source .env.bambu && python tools/bambu_local_mqtt.py
```

---

### Option B — API cloud Bambu (non officielle)

Connexion au broker cloud Bambu depuis n'importe où, sans être sur le réseau local.

**Flux d'authentification (endpoint communautaire) :**
1. `POST https://api.bambulab.com/v1/user-service/user/login` avec email + mot de passe
2. Réponse : `loginType: verifyCode` → code envoyé par email
3. Re-`POST` même endpoint avec email + password + code → `accessToken` (JWT)
4. `GET https://api.bambulab.com/v1/design-user-service/my/preference` → `user_id`
5. Connexion MQTT : username `u_{user_id}`, password `accessToken`
6. Abonnement au topic `device/{serial}/report`

**Avantages** : aucune infrastructure locale requise, fonctionne depuis n'importe où.

**Inconvénients** :
- API **non officielle** — peut casser à chaque mise à jour firmware/cloud Bambu
- Ne fonctionne **pas** avec les comptes Google/Apple OAuth
- Vérification email à chaque nouvelle authentification (token mis en cache ~3 mois)
- Pas d'accès caméra RTSP (réseau cloud uniquement)

**Script** : `tools/bambu_status_test.py`

---

### Option C — Polling via Supabase Edge Function

Une Edge Function Supabase interroge l'API cloud Bambu toutes les X minutes.

**Avantages** : simple, pas de script local.
**Inconvénient** : pas de vrai temps réel — délai selon la fréquence de polling.

---

## Modifications techniques nécessaires

### Base de données Supabase
```sql
ALTER TABLE machines ADD COLUMN live_status jsonb;
-- Exemple de valeur :
-- {
--   "state": "RUNNING",
--   "percent": 74,
--   "remaining_min": 12,
--   "nozzle_temp": 220,
--   "bed_temp": 65,
--   "updated_at": "2026-06-12T14:23:00Z"
-- }
```

### `types.ts` — FabStock
```typescript
interface MachineLiveStatus {
  state: 'IDLE' | 'RUNNING' | 'PAUSED' | 'FINISH' | 'FAILED' | 'PREPARE' | 'SLICING';
  percent?: number;
  remaining_min?: number;
  nozzle_temp?: number;
  bed_temp?: number;
  updated_at: string;
}
// Ajout dans Machine :
liveStatus?: MachineLiveStatus;
```

---

## Prérequis pour démarrer (Option A)

| Élément | Où le trouver |
|---|---|
| Numéro de série | Écran de l'imprimante → Paramètres |
| Code d'accès local | Écran de l'imprimante → Paramètres → Réseau |
| IP locale (fixe recommandée) | Routeur / box — réserver l'IP via DHCP |
| Appareil permanent sur le réseau | PC allumé, Raspberry Pi, NAS… |

---

## Projets de référence communautaires

| Projet | Description |
|---|---|
| [coelacant1/Bambu-Lab-Cloud-API](https://github.com/coelacant1/Bambu-Lab-Cloud-API) | Lib Python complète, auth + MQTT cloud documentés |
| [Doridian/OpenBambuAPI](https://github.com/Doridian/OpenBambuAPI) | Documentation exhaustive du protocole MQTT |
| [greghesp/ha-bambulab](https://github.com/greghesp/ha-bambulab) | Intégration Home Assistant (référence production) |
| [bambu-connect](https://pypi.org/project/bambu-connect/) | Wrapper Python simplifié |

---

## Priorité suggérée

1. **Option A (bridge local)** si un PC/Raspberry Pi est disponible en permanence → temps réel, caméra possible
2. **Phase 1 monitoring + emails** → valeur immédiate, faible complexité
3. **Phase 2 pilotage** → une fois le monitoring stable
4. **Phase 3 caméra** → snapshot proxy comme première étape

---

## Ce qui est implémenté (2026-06-15)

### Architecture déployée : GitHub Actions + MQTT cloud → Supabase → Realtime

```
GitHub Actions (workflow_dispatch)
      │ bambu_status_test.py --ci
      │ MQTT cloud us.mqtt.bambulab.com:8883
      ▼
Table Supabase : printer_status
      │ Supabase Realtime (postgres_changes)
      ▼
FabStock — BambuStatusWidget, MachineList, ReservationPanel
```

**Déclenchement** : Edge Function `trigger-bambu-refresh` → GitHub API `workflow_dispatch`.
Appelée au chargement du Dashboard, toutes les 5 minutes si la page est visible, et au retour sur l'onglet.

### Fonctionnalités FabStock livrées

| Fonctionnalité | Composant | État |
|---|---|---|
| **Bandeau live sous les KPI** | `BambuStatusWidget` dans `Dashboard` | ✅ Livré |
| **Badge statut live sur fiches machines** | `MachineList` | ✅ Livré |
| **Avertissement réservation** si machine en impression | `ReservationPanel` | ✅ Livré |

### Table Supabase `printer_status`

```sql
create table if not exists printer_status (
  serial text primary key,
  name text not null,
  state text not null default 'OFFLINE',
  percent integer default 0,
  remaining_min integer default 0,
  nozzle_temp real default 0,
  bed_temp real default 0,
  source text default 'cloud',
  updated_at timestamptz default now()
);
alter table printer_status enable row level security;
create policy "lecture authentifiée" on printer_status for select to authenticated using (true);
alter publication supabase_realtime add table printer_status;
```

### Blocage actuel

**Port 8883 sortant bloqué sur le réseau FabLab** → les imprimantes ne peuvent pas se connecter
au broker cloud Bambu → elles n'apparaissent jamais en ligne → statut toujours OFFLINE.

**Solution** : demander à l'admin réseau d'ouvrir le port TCP 8883 sortant pour les IPs
des deux imprimantes vers `us.mqtt.bambulab.com`.

**Alternative** : Option A — script `bambu_local_mqtt.py` sur un PC/Raspberry Pi permanent
du FabLab, avec push direct vers Supabase via REST.
