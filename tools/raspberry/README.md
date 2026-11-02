# Pont Bambu Lab → FabStock (Raspberry Pi)

Un Raspberry Pi branché au réseau du FabLab lit en continu l'état des imprimantes Bambu Lab
(MQTT local, mode LAN) et l'écrit dans la table Supabase `printer_status`.
FabStock l'affiche en direct (tableau de bord, fiches machines, réservations).

```
Imprimantes (mode LAN) ──MQTT 8883, réseau du lycée──▶ Raspberry Pi ──HTTPS 443──▶ Supabase ──▶ FabStock
```

- Pas de compte ni de token Bambu : seulement l'IP et le code d'accès de chaque imprimante.
- Le service démarre avec le Pi et redémarre tout seul en cas de plantage ou de coupure réseau.
- Si le Pi s'arrête, FabStock affiche « Pont FabLab hors ligne » au bout de 3 minutes.

## Fichiers

| Fichier | Rôle |
|---|---|
| `bambu_bridge.py` | Le pont (Python 3, paquets Debian `python3-paho-mqtt` et `python3-requests`) |
| `fabstock-bridge.service` | Service systemd, utilisateur sans droits, système en lecture seule |
| `fabstock-bridge.env.example` | Modèle de configuration, copié dans `/etc/fabstock-bridge.env` |
| `install.sh` | Installation et mise à jour (relançable) |
| `check.sh` | Diagnostic : IP du Pi, heure, Supabase, imprimantes |

## Installation (peut se faire à la maison)

```bash
sudo apt install -y git
git clone https://github.com/FabLabSII/stockmanagement.git ~/stockmanagement
cd ~/stockmanagement/tools/raspberry
sudo ./install.sh
```

Puis remplir la configuration (les valeurs `A_REMPLIR`) :

```bash
sudo nano /etc/fabstock-bridge.env
```

- `SUPABASE_URL` et `SUPABASE_SERVICE_KEY` : Supabase → Project Settings → API (clé `service_role`).
  Cette clé donne tous les droits sur la base : elle ne doit exister que dans ce fichier (droits 600).
- Pour chaque imprimante : numéro de série, nom affiché dans FabStock (de préférence le même nom
  que la fiche machine), IP et code d'accès (écran de l'imprimante → paramètres réseau, mode LAN).

Vérifier, puis démarrer :

```bash
sudo ./check.sh
sudo systemctl restart fabstock-bridge
journalctl -u fabstock-bridge -f        # suivre en direct (Ctrl+C pour quitter)
```

À la maison, « imprimante injoignable » est normal ; Supabase doit être ✅.
Les imprimantes apparaîtront alors « Hors ligne » dans FabStock jusqu'au branchement au FabLab.

## Au lycée

1. Brancher le Pi en filaire (recommandé) sur le réseau des imprimantes.
2. `sudo ~/stockmanagement/tools/raspberry/check.sh` : tout doit être ✅.
   - Supabase ❌ → le réseau impose peut-être un proxy : décommenter `HTTPS_PROXY` dans `/etc/fabstock-bridge.env`.
   - Imprimante ❌ → vérifier l'IP sur l'écran de l'imprimante et que le Pi est sur le même réseau.
3. `sudo systemctl restart fabstock-bridge`.

Demander à l'administrateur réseau des **IP fixes (réservations DHCP)** pour le Pi et pour les
deux imprimantes : si l'IP d'une imprimante change, le pont ne la trouve plus.

## Notifications de fin et d'échec d'impression

Quand une impression se **termine** ou **échoue**, le pont envoie un mail (EmailJS, même modèle que
le reste de FabStock) :

- aux membres du rôle `Admin` (réglable avec `NOTIFY_ROLES=Admin,Membre`) ;
- à la personne qui avait **réservé l'imprimante** dans FabStock pendant l'impression
  (`NOTIFY_RESERVER=0` pour la désactiver). Elle est retrouvée par son nom dans l'équipe.

Une impression **annulée** volontairement n'envoie rien. Le mail indique le fichier, l'heure de début
et de fin, la durée, la réservation et, en cas d'échec, le code d'erreur de l'imprimante.

Mise en route :

1. EmailJS → *Account* → *Security* : cocher **Allow EmailJS API for non-browser applications**
   (sinon EmailJS refuse les envois venant du Pi).
2. Dans `/etc/fabstock-bridge.env`, remplir `EMAILJS_SERVICE_ID`, `EMAILJS_TEMPLATE_ID` et
   `EMAILJS_PUBLIC_KEY` (les mêmes que `VITE_EMAILJS_*` de FabStock), ainsi que `EMAILJS_PRIVATE_KEY`
   (EmailJS → *Account* → *API keys*, clé privée).
3. Vérifier : `sudo ./check.sh` liste les destinataires, puis `sudo ./check.sh --test-email` envoie
   un mail d'essai.
4. `sudo systemctl restart fabstock-bridge` : le journal affiche « notifications activées ».

Le plan gratuit d'EmailJS est limité à 200 mails par mois : chaque impression envoie un mail par
destinataire.

## Au quotidien

```bash
systemctl status fabstock-bridge              # état du service
journalctl -u fabstock-bridge --since today   # journaux du jour
sudo systemctl restart fabstock-bridge        # après modification de la configuration
```

Mettre à jour le pont après une modification du dépôt :

```bash
cd ~/stockmanagement && git pull && sudo tools/raspberry/install.sh
```

## Dépannage

| Message dans les journaux | Cause probable |
|---|---|
| `connexion refusée (code 5 / 135) — code d'accès incorrect ?` | Code d'accès changé (il change quand on active/désactive le mode LAN) |
| `déconnecté — nouvelle tentative automatique` | Imprimante éteinte ou hors réseau ; reconnexion automatique |
| `Supabase injoignable` | Pas d'internet, proxy, ou clé `service_role` erronée |
| Connecté mais aucun statut | Firmware récent : activer aussi le « mode développeur » sur l'imprimante |
| `EmailJS 403 : API calls are disabled for non-browser applications` | Cocher l'option « non-browser applications » dans EmailJS (voir Notifications) |
| `📧 … 0/N notification(s)` | Voir le message juste au-dessus ; `sudo ./check.sh --test-email` pour tester |
| `Supabase injoignable : 401` | Clé publique (`anon`) au lieu de la clé secrète `service_role` |
