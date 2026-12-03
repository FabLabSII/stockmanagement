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

## Mise en route en une commande

Sur le Pi (clavier et écran, ou SSH si déjà actif) :

```bash
sudo apt install -y git
git clone https://github.com/FabLabSII/stockmanagement.git ~/stockmanagement   # si pas déjà fait
cd ~/stockmanagement && git pull
sudo tools/raspberry/setup-pi.sh
```

`setup-pi.sh` installe et configure tout, et peut être relancé sans risque :

| | |
|---|---|
| Pont Bambu → Supabase | service lancé au démarrage, relancé en cas de plantage ou de coupure |
| Mise à jour du pont | chaque nuit (3 h 30) depuis GitHub, seulement s'il y a du nouveau |
| SSH | activé au démarrage ; `--ssh-key "…"` autorise la clé d'un PC |
| Sécurité | correctifs Debian installés automatiquement |
| Redémarrage automatique | le Pi redémarre seul s'il se bloque |
| Heure | synchronisée automatiquement (nécessaire au chiffrement) |

Accès SSH depuis un PC du FabLab, puis passage aux clés uniquement :

```bash
ssh-copy-id lgbra@<IP-du-Pi>          # sur le PC (Windows : voir ci-dessous)
ssh lgbra@<IP-du-Pi>                  # doit entrer sans mot de passe
sudo ~/stockmanagement/tools/raspberry/setup-pi.sh --keys-only
```

Sous Windows (PowerShell), à la place de `ssh-copy-id` :

```powershell
ssh-keygen -t ed25519
type $env:USERPROFILE\.ssh\id_ed25519.pub | ssh lgbra@<IP-du-Pi> "mkdir -p ~/.ssh && cat >> ~/.ssh/authorized_keys"
```

`--keys-only` refuse de s'appliquer tant qu'aucune clé n'est autorisée (pour ne pas perdre l'accès).
Si la connexion SSH n'aboutit pas, le réseau isole peut-être les appareils (Wi-Fi) : brancher le PC
et le Pi en filaire, ou demander à l'admin d'autoriser le port 22 entre eux.

Mise à jour automatique : `journalctl -u fabstock-update` pour l'historique,
`sudo systemctl start fabstock-update` pour la lancer tout de suite. Ne pas modifier à la main les
fichiers du dossier `~/stockmanagement` : la mise à jour automatique s'arrêterait (son journal donne
l'erreur de `git pull` et la liste des fichiers modifiés). Une installation interrompue (coupure réseau…)
est refaite au passage suivant ; les paquets Debian déjà présents ne sont pas re-téléchargés.

### Compte du pont (accès limité)

Le pont n'a pas besoin de la clé `service_role` (accès complet à la base) : il se connecte avec un **compte
dédié** dont les droits se limitent à son travail (migration `20261203120000_bridge_account.sql`) — écrire le
statut des imprimantes, archiver les impressions, déposer vignettes et photos, lire et clore les commandes,
lire les codes d'accès, l'équipe, les machines et les réservations. Tout le reste lui est refusé (inventaire,
prêts, maintenance, journal, suppressions, autres stockages). Indispensable quand le réseau déchiffre le HTTPS
(pare-feu du lycée) : seul ce compte limité y passe.

1. Supabase → **Authentication** → **Users** → **Add user** → *Create new user* : adresse
   `pont@fabstock.invalid` (jamais utilisée pour écrire : aucun mail n'est envoyé), mot de passe long
   (`openssl rand -base64 24`), **Auto Confirm User** coché.
2. SQL Editor : exécuter `supabase/migrations/20261203120000_bridge_account.sql`, puis
   `select public.fabstock_mark_bridge('pont@fabstock.invalid');` → « Compte du pont : … ».
3. Sur le Pi, dans `/etc/fabstock-bridge.env` : `SUPABASE_BRIDGE_EMAIL`, `SUPABASE_BRIDGE_PASSWORD`,
   `SUPABASE_ANON_KEY` (clé publique du projet : *Project Settings → API Keys*, de préférence la clé
   *publishable* `sb_publishable_…`), et **supprimer** la ligne `SUPABASE_SERVICE_KEY`.
4. `sudo python3 /opt/fabstock-bridge/bambu_bridge.py --check --env /etc/fabstock-bridge.env` affiche
   « 🔐 accès : compte du pont (accès limité) » ; puis `sudo systemctl restart fabstock-bridge`.

Le pont renouvelle seul sa session (toutes les heures) ; un mot de passe refusé est signalé une fois dans le
journal (`❌ Compte du pont : …`), avec un nouvel essai chaque minute.

### Accès du Pi à GitHub (dépôt privé)

Le pare-feu du lycée coupe SSH, y compris sur le port 443 (`kex_exchange_identification: Connection closed`,
constaté le 16/11/2026) : le Pi récupère le dépôt en **HTTPS**, avec un jeton GitHub *fine-grained* en
lecture seule, limité à ce dépôt (Contents : Read-only), rangé dans `/home/lgbra/.git-credentials` (droits 600)
et déclaré dans la configuration du dépôt (indépendante de l'utilisateur qui lance la mise à jour) :

```
git -C ~/stockmanagement remote set-url origin https://github.com/FabLabSII/stockmanagement.git
git -C ~/stockmanagement config credential.helper "store --file /home/lgbra/.git-credentials"
```

À l'expiration du jeton, la mise à jour échoue (« Authentication failed » dans `journalctl -u fabstock-update`) :
en créer un nouveau et remplacer la ligne de `/home/lgbra/.git-credentials`.

## Fichiers

| Fichier | Rôle |
|---|---|
| `bambu_bridge.py` | Le pont (Python 3, paquets Debian `python3-paho-mqtt` et `python3-requests`) |
| `fabstock-bridge.service` | Service systemd, utilisateur sans droits, système en lecture seule |
| `fabstock-bridge.env.example` | Modèle de configuration, copié dans `/etc/fabstock-bridge.env` |
| `install.sh` | Installation et mise à jour (relançable) |
| `setup-pi.sh` | Préparation complète du Pi (pont, SSH, mises à jour, redémarrage automatique) |
| `check.sh` | Diagnostic : IP du Pi, heure, Supabase, imprimantes |
| `update.sh`, `fabstock-update.*` | Mise à jour nocturne depuis GitHub |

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

Les Admin peuvent ensuite transférer ce mail à d'autres personnes depuis FabStock (voir plus bas).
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

## Nom de la pièce et archive des impressions

Le pont publie le **nom de la pièce** en cours (tableau de bord, fiches machines) et, à chaque fin
d'impression (terminée, échouée ou annulée), ajoute une ligne à la table Supabase `print_jobs` :
pièce, imprimante, début, fin, résultat, code erreur et réservation FabStock correspondante.

Dans FabStock (*Activité machines* : fil des impressions et réservations, ou pastille sous la réservation), la fiche
d'une impression permet de :

- indiquer **qui a lancé l'impression** : indispensable quand elle a été lancée sans réservation
  (seuls les Admin reçoivent alors le mail automatique ; ils le transfèrent ensuite à cette personne) ;
- compléter le **projet pédagogique**, la classe, les élèves, la matière, le filament utilisé et des remarques
  (encadrants, ou la personne qui a réservé) ;
- ajouter jusqu'à **6 photos** (stockage Supabase privé `print-photos`, redimensionnées en JPEG) ;
- **transférer le mail de fin** à d'autres membres de l'équipe (Admin uniquement) ; l'archive garde
  la liste des personnes prévenues ;
- **supprimer** une impression, uniquement si elle a été **annulée** (règle imposée par la base).

Nécessite la migration `supabase/migrations/20261104120000_print_jobs.sql` (une fois, dans
Supabase → *SQL Editor*). Sans elle, le pont continue de fonctionner sans nom ni archive, et le signale
une fois dans son journal.

## Code d'accès régénéré sur une imprimante

Le code d'accès LAN change dès qu'on le régénère sur l'écran de l'imprimante (ou qu'on désactive puis
réactive le mode LAN). Le pont ne peut pas le deviner, mais tout se règle depuis FabStock, sans SSH :

1. L'imprimante refuse le pont : FabStock affiche **« 🔑 Code d'accès changé »** (au lieu de « Hors ligne »)
   et les Admin reçoivent un mail, une seule fois par incident.
2. Un Admin lit le nouveau code sur l'écran de l'imprimante (paramètres réseau, mode LAN), puis le saisit
   dans FabStock → *Machines* → bouton **« Saisir le code d'accès »** sur la fiche de l'imprimante.
3. Le pont relit les codes chaque minute (`CODE_POLL_S`), se reconnecte seul et le statut revient.

Le code est stocké dans la table Supabase `printer_access_codes` : seuls les Admin peuvent en enregistrer
un (fonction `set_printer_access_code`), personne ne peut le relire depuis FabStock, seul le pont le lit
(clé `service_role`). Un code saisi dans FabStock **prime** sur `BAMBU_ACCESS_CODE_n` de
`/etc/fabstock-bridge.env`, qui ne sert plus qu'au premier démarrage.

Nécessite la migration `supabase/migrations/20261104150000_printer_access_codes.sql` (après
`20261104140000_team_emails_private.sql`). Sans elle, le pont fonctionne comme avant et le signale une fois.

## Bobines et filament consommé

Le tableau de bord affiche les bobines chargées dans chaque AMS (et sur le support externe) :
emplacement, matière, couleur et **% restant** pour les bobines Bambu à puce RFID ; la bobine en cours
d'utilisation est encadrée. Les bobines sans puce (Classic, autres marques) et le support externe n'ont
pas de niveau (« niveau inconnu » : les imprimantes envoient 0 %). Pour les bobines RFID, activer l'option AMS
**« Mise à jour de la capacité restante »** (écran de l'imprimante ou Bambu Studio → Appareil → réglages AMS).
Le journal du pont liste les bobines chargées (`🧵 bobines : …`) à chaque changement.

À la fin de chaque impression, le pont archive les **bobines utilisées et les grammes consommés**
(fiche de l'impression → « Bobines utilisées ») et préremplit « Filament utilisé (g) » et « Matière » :

| Source | Quand | Précision |
|---|---|---|
| fichier | impression terminée, `.3mf` lu sur l'imprimante (FTPS local, port 990, même code d'accès) | grammes prévus par le trancheur |
| G-code | impression échouée ou arrêtée, `.3mf` lu | filament réellement poussé jusqu'à la couche atteinte (couches finies + moitié de la couche en cours), couleur par couleur, purges comprises ; converti avec les grammes et mètres prévus |
| fichier (x %) | échec ou arrêt, mais G-code inexploitable (couche non transmise, autre nombre de couches…) | prorata de l'avancement |
| ams | fichier introuvable (souvent Handy / Cloud), bobine RFID | baisse du % de la bobine × poids nominal (≈ 10 g) |
| à saisir | fichier introuvable, bobine sans puce | rien de mesuré : saisie manuelle dans la fiche |

Pour le G-code, le pont lit les marqueurs de couche `M73 L<n>` de Bambu Studio (ceux du numéro de couche
transmis par l'imprimante) et les changements de filament `T0`, `T1`… (`T1000`/`T1100` du démarrage sont des
changements de repère, ignorés). Une couleur qui n'a pas encore servi au moment de l'arrêt n'est pas comptée.
La ligne « Filament : … » figure aussi dans le mail de fin. Le journal indique `📄 fichier lu : …` ou
`fichier de l'impression introuvable (gcode_file=…)`, utile pour vérifier où chaque mode d'envoi range le fichier.
Mise en place : exécuter `supabase/migrations/20261106120000_filament_usage.sql` dans le SQL Editor.

**Déduction du stock** (FabStock, fiche de l'impression → « Déduire du stock ») : l'article de
l'inventaire est proposé (bobine RFID déjà reconnue, sinon matière + couleur), les grammes sont
préremplis ; un Admin ou un membre « gestion du stock » valide d'un clic. Le niveau de la bobine
entamée baisse (poids net par bobine réglable dans la fiche de l'article, 1000 g par défaut) ; une
bobine terminée est retirée et la suivante entamée. Une impression ne peut être déduite qu'une fois ;
la déduction s'annule depuis la même fiche. L'archive signale « À déduire » / « Stock ✓ ».
Mise en place : `supabase/migrations/20261106130000_filament_stock_deduction.sql`.

## Pièce imprimée : vignette et objets

Dès le démarrage d'une impression, le pont lit son fichier `.3mf` sur l'imprimante (même accès FTPS que
pour les grammes) et publie :

- la **vignette du plateau** dessinée par Bambu Studio (`Metadata/plate_N.png`), rangée dans le stockage
  privé Supabase `print-thumbnails` sous `<numéro de série>/<heure de début>.png` ;
- la **liste des objets** du plateau (nom, nombre d'exemplaires), le **titre** du projet et son auteur
  (modèles MakerWorld), le nom du plateau, la durée et la masse prévues ;
- à la fin : les objets **annulés** pendant l'impression (sur l'écran ou dans Bambu Studio).

FabStock les affiche sur la carte de l'imprimante (pendant l'impression, puis « Dernière pièce »), dans
le fil « Activité machines », la fiche de l'impression et la déduction du stock ; le mail de fin indique
« Modèle : … » et « Objets : … ». Si le fichier n'est pas encore lisible (impression Cloud en cours de
téléchargement), le pont réessaie chaque minute (10 essais), puis une dernière fois à la fin. Le journal
indique `📄 fichier lu : … (1 filament(s), roue ×2 · axe, vignette)`.
Mise en place : `supabase/migrations/20261106150000_print_thumbnails.sql`.

## Photo réelle en fin d'impression

À la fin d'une impression, la X1C range la tête puis **descend le plateau tout en bas** (G-code de fin)
avant d'annoncer « terminée » : une photo prise à ce moment ne montre plus la pièce. Le pont photographie
donc le plateau **pendant l'impression**, au début d'une couche (le plateau est alors à sa place ; pendant le
G-code de fin, l'imprimante reste « en impression » mais la couche ne change plus) :

- au plus une photo toutes les 2 minutes (`CAMERA_INTERVAL_S=120`), toujours aux **deux dernières couches** ;
- une photo à chaque **mise en pause** (détection de « spaghetti », pause manuelle…) ;
- seule la plus récente est gardée, en mémoire (rien n'est écrit sur la carte du Pi).

À la fin (terminée, échouée ou annulée), cette dernière image est rangée avec les photos ajoutées dans
FabStock (stockage privé `print-photos`, `camera/<série>/<heure de début>.jpg`) : elle apparaît dans la fiche
de l'impression (badge « Caméra »), le mail de fin la signale. Une image : flux vidéo local des X1C
(`rtsps://<IP>:322/streaming/live/1`, même code d'accès), extraite par ffmpeg.

Mise en place (une fois) :

1. sur l'écran de **chaque X1C** : Réglages → Réseau (ou Général selon le firmware) → activer
   **« LAN Only Liveview »** ;
2. sur le Pi : `sudo apt install ffmpeg` (volontairement non installé par `install.sh`), puis
   `sudo systemctl restart fabstock-bridge` ;
3. essai : `python3 /opt/fabstock-bridge/bambu_bridge.py --test-photo --env /etc/fabstock-bridge.env`
   (avec `sudo`, le fichier de configuration n'étant lisible que par root) → `/tmp/fabstock-photo-*.jpg`.

`--check` indique si ffmpeg est présent et si la caméra de chaque imprimante répond. Le journal indique
`📷 photo enregistrée (… Ko, dernière image pendant l'impression, … s avant la fin)`, ou une seule fois par
cause : `caméra inaccessible`.
Désactiver : `CAMERA_PHOTO=0` dans `/etc/fabstock-bridge.env`. La caméra ne filme que l'intérieur de
l'imprimante ; les photos ne sont visibles que des utilisateurs connectés à FabStock.

## Pilotage depuis FabStock : pause, reprise, arrêt, éclairage

Les Admin voient des boutons sous chaque imprimante (tableau de bord et page Machines) :
**Pause** (impression en cours), **Reprendre** (en pause), **Arrêter** (avec confirmation) et
**Allumer / Éteindre** l'éclairage de la chambre (si l'imprimante en signale un).

- La commande est enregistrée dans Supabase (`printer_commands`, avec l'auteur et l'heure) ; le pont la lit
  toutes les 5 s et la transmet en MQTT. Le résultat s'affiche sous les boutons : confirmée, refusée (motif),
  ou transmise sans accusé de réception.
- Une commande que le pont n'a pas prise en charge sous 2 minutes (pont hors ligne) **expire** : elle ne sera
  jamais exécutée plus tard par surprise.
- Une impression arrêtée depuis FabStock est archivée comme **annulée** (pas de mail d'échec), avec la
  remarque « Impression arrêtée depuis FabStock par … ».
- **Mode développeur** : les firmwares Bambu récents peuvent refuser les commandes d'un programme extérieur
  (message « Refusée par l'imprimante … mode développeur (LAN) activé ? »). Il s'active sur l'écran de
  l'imprimante, dans les paramètres réseau, à côté du mode LAN (intitulé selon le modèle et le firmware).
  Si le code d'accès change à cette occasion, le saisir dans FabStock (Machines).
- Mise en place : exécuter `supabase/migrations/20261105130000_printer_commands.sql` dans le SQL Editor.

## Pont hors ligne : alerte par mail (surveillance du pont FabLab)

Si le Pi est éteint, débranché ou privé d'Internet, il ne peut prévenir personne : c'est donc
Supabase qui surveille. Toutes les 5 minutes, pg_cron appelle la fonction Edge `bridge-monitor` :

- aucune donnée du pont depuis **10 minutes** → mail « ⚠️ Pont FabLab hors ligne » aux Admin (une seule fois par panne) ;
- retour des données → mail « ✅ Pont FabLab de nouveau en ligne », avec la durée de l'interruption.

Un redémarrage ou la mise à jour de 3 h 30 (quelques secondes) ne déclenche rien. Si EmailJS échoue,
l'alerte est retentée 5 minutes plus tard. Mise en place : déployer la fonction
(`npx supabase functions deploy bridge-monitor --no-verify-jwt --project-ref zroptqfkhmjljomhoebk`),
puis exécuter `supabase/migrations/20261105120000_bridge_monitor.sql` dans le SQL Editor.
Seuil réglable avec le secret `MONITOR_STALE_MIN`.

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
| `connexion refusée (code 5) — code d'accès changé sur l'imprimante ?` | Code régénéré : le saisir dans FabStock → Machines (voir plus haut) |
| `déconnecté — nouvelle tentative automatique` | Imprimante éteinte ou hors réseau ; reconnexion automatique |
| `Supabase injoignable` | Pas d'internet, proxy, ou clé `service_role` erronée |
| Connecté mais aucun statut | Firmware récent : activer aussi le « mode développeur » sur l'imprimante |
| `EmailJS 403 : API calls are disabled for non-browser applications` | Cocher l'option « non-browser applications » dans EmailJS (voir Notifications) |
| `📧 … 0/N notification(s)` | Voir le message juste au-dessus ; `sudo ./check.sh --test-email` pour tester |
| `Supabase injoignable : 401` | Clé publique (`anon`) au lieu de la clé secrète `service_role` |
