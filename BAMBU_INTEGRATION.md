# Intégration Bambu Studio ↔ FabStock SII

> Document de réflexion — 2026-06-12

---

## Objectif

Afficher en temps réel le statut de l'imprimante 3D Bambu Lab directement dans FabStock :
état (en impression, libre, en erreur…), progression, temps restant. Permettre de bloquer
automatiquement la réservation si la machine est occupée, et notifier l'équipe à la fin d'une impression.

---

## Protocole Bambu Lab — MQTT

Les imprimantes Bambu communiquent via **MQTT** (publish/subscribe, port 8883, TLS).
Chaque imprimante expose un broker MQTT accessible :
- **en local** (même réseau WiFi/Ethernet que l'imprimante)
- **via le cloud Bambu** (API non officielle, reverse-engineerée par la communauté)

### Données disponibles en temps réel

| Champ MQTT         | Description                                      |
|--------------------|--------------------------------------------------|
| `gcode_state`      | `IDLE`, `RUNNING`, `PAUSED`, `FINISH`, `FAILED`  |
| `mc_percent`       | Progression en % (0–100)                         |
| `mc_remaining_time`| Temps restant estimé (minutes)                   |
| `layer_num`        | Couche actuelle                                  |
| `total_layer_num`  | Nombre total de couches                          |
| `nozzle_temper`    | Température buse (°C)                            |
| `bed_temper`       | Température plateau (°C)                         |
| `print_error`      | Code d'erreur si applicable                      |

---

## Options d'intégration

### ✅ Option A — Bridge MQTT local → Supabase *(recommandée)*

Un script Node.js tourne en permanence sur un PC ou Raspberry Pi du FabLab.
Il se connecte à l'imprimante via MQTT local et pousse l'état dans Supabase.
FabStock lit via **Supabase Realtime** → mise à jour instantanée sans rechargement.

```
Imprimante Bambu
      │ MQTT local (port 8883, TLS)
      ▼
Script bridge (Node.js — PC/Raspberry Pi FabLab)
      │ REST API ou Supabase Realtime
      ▼
Supabase — colonne liveStatus dans table machines
      │ Supabase Realtime
      ▼
FabStock (navigateur) — carte machine mise à jour en direct
```

**Avantages** : temps réel, robuste, pas de dépendance au cloud Bambu.
**Inconvénient** : nécessite un appareil allumé en permanence sur le réseau du FabLab.

---

### Option B — API cloud Bambu (non officielle)

L'imprimante pousse en continu son état vers les serveurs Bambu via MQTT cloud.
Un script Python se connecte à ce même broker avec le compte Bambu de l'utilisateur —
**aucun besoin d'être sur le même réseau**.

```
Imprimante Bambu → cloud MQTT (us.mqtt.bambulab.com:8883)
                          ↑
Script Python → authentification + abonnement device/<serial>/report
                          ↓
              Supabase REST → colonne live_status dans machines
```

**Flux d'authentification :**
1. `POST https://bambulab.com/api/sign-in/form` avec email + mot de passe
2. Réponse : `accessToken` (JWT) + `refreshToken`
3. Décoder le `user_id` depuis le JWT (payload base64)
4. Connexion MQTT : username `u_<user_id>`, password `accessToken`
5. Abonnement au topic `device/<serial_number>/report`

**Avantages** : aucune infrastructure locale requise, fonctionne depuis n'importe où.

**Inconvénients** :
- API **non officielle** — peut casser à chaque mise à jour firmware/cloud Bambu
- Ne fonctionne **pas** avec les comptes Google/Apple OAuth (email + mot de passe uniquement)
- Nécessite de stocker les credentials Bambu (à ne jamais mettre dans le code versionné)
- Latence légèrement supérieure à l'option locale

**Script de test** : `tools/bambu_status_test.py`
```bash
pip install paho-mqtt requests
python tools/bambu_status_test.py
```

---

### Option C — Polling via Supabase Edge Function

Une Edge Function Supabase interroge l'API cloud Bambu toutes les X minutes
et met à jour la colonne `liveStatus` en base. FabStock lit les données normalement.

**Avantages** : simple à mettre en place, pas de script local.
**Inconvénient** : pas de vrai temps réel — délai selon la fréquence de polling.

---

## Impact dans FabStock

### Carte machine
- Badge dynamique : `En impression · 74% · ~12 min restantes`
- Couleur de statut synchronisée avec l'état MQTT (vert = libre, bleu = en cours, rouge = erreur)

### Réservations
- Bouton "Réserver" automatiquement grisé si `gcode_state !== 'IDLE'`
- Message d'information : "Machine occupée jusqu'à ~14h35"

### Notifications
- Email broadcast à l'équipe quand l'impression se termine (`FINISH`) et que la machine redevient libre

---

## Modifications techniques nécessaires

### Base de données Supabase
```sql
ALTER TABLE machines ADD COLUMN live_status jsonb;
-- Exemple de valeur :
-- { "state": "RUNNING", "percent": 74, "remaining_min": 12, "updated_at": "2026-06-12T14:23:00Z" }
```

### Script bridge (Option A)
```
npm install mqtt @supabase/supabase-js
```
Connexion MQTT avec :
- **IP locale** de l'imprimante (fixe de préférence, DHCP réservé)
- **Numéro de série** (affiché sur l'écran de l'imprimante)
- **Code d'accès** (affiché sur l'écran de l'imprimante)

### FabStock — `types.ts`
```typescript
interface MachineLiveStatus {
  state: 'IDLE' | 'RUNNING' | 'PAUSED' | 'FINISH' | 'FAILED';
  percent?: number;
  remaining_min?: number;
  updated_at: string;
}
// Ajout dans Machine :
liveStatus?: MachineLiveStatus;
```

---

## Prérequis pour démarrer (Option A)

| Élément | Où le trouver |
|---|---|
| Numéro de série de l'imprimante | Écran de l'imprimante → Paramètres |
| Code d'accès local | Écran de l'imprimante → Paramètres |
| IP locale de l'imprimante | Routeur / box internet — assigner une IP fixe |
| Appareil permanent sur le réseau | PC allumé, Raspberry Pi, NAS… |

---

## Priorité suggérée

Dépend de l'infrastructure disponible au FabLab.
- Si un Raspberry Pi ou PC est déjà allumé en permanence → **Option A immédiatement faisable**.
- Sinon → **Option C** en attendant (polling toutes les 2 min, effort minimal).
