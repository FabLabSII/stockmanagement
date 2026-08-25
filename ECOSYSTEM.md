# Environnement technique FabStock SII

> Document de référence — mis à jour le 2026-06-12

---

## 1. Présentation du projet

**FabStock SII** est une application web de gestion de stock et de parc machines pour le FabLab
de la filière Sciences Industrielles de l'Ingénieur (SII) d'un lycée. Elle couvre :

- L'inventaire des consommables (PLA, électronique, visserie…) avec historique des mouvements et badge "Entamé" pour les articles partiellement utilisés
- Le parc machines (état, multi-photos, fiches techniques, guide d'utilisation, QR codes)
- Les tickets de maintenance (préventive, corrective, amélioration)
- Les prêts et emprunts d'articles avec alertes de retard et rappel J-1
- Les réservations de machines avec détection de conflits, vue calendrier mensuel et statut "En cours"
- Les bons de commande (réapprovisionnement automatique, export CSV/PDF)
- La gestion d'équipe avec rôles différenciés (Admin / Membre / Stagiaire / Élève)
- Un assistant IA intégré pour localiser du matériel ou obtenir des conseils techniques
- Des QR codes par article et par machine (génération + scan caméra depuis la sidebar)
- Des notifications email automatiques par événement
- Une bannière de mise à jour PWA (nouvelle version détectée → bouton "Actualiser")

L'application est **responsive** et disponible en trois formes : site web, PWA installable, APK Android.

---

## 2. Stack technique

| Couche               | Technologie                                              |
|----------------------|----------------------------------------------------------|
| Frontend             | React 18, Tailwind CSS (CDN), Lucide Icons, Recharts     |
| Build                | Vite + TypeScript                                        |
| Backend / Auth       | Supabase (PostgreSQL, Auth, Edge Functions)              |
| Emails invitations   | Supabase Auth + Resend (via Edge Functions)              |
| Notifications email  | EmailJS (`@emailjs/browser`)                             |
| Assistant IA         | Groq Cloud — Llama 3.3 70B Versatile                     |
| Hébergement principal| Firebase Hosting                                         |
| Hébergement secondaire| GitHub Pages                                            |
| CI/CD                | GitHub Actions                                           |
| Application mobile   | PWA (vite-plugin-pwa) + APK Android (Capacitor)          |

---

## 3. Hébergement

### Firebase Hosting — site principal
- **URL** : `https://fablabsii.web.app`
- Déploiement **manuel** depuis le poste de développement :
  ```bash
  npm run build && firebase deploy --only hosting
  ```
- Projet Firebase : `fablabsii`
- Fichier de configuration : `firebase.json`

### GitHub Pages — site secondaire
- **URL** : `https://fablabsii.github.io/stockmanagement/`
- Déploiement **automatique** via GitHub Actions à chaque `git push origin main`
- La variable `VITE_BASE_PATH=/stockmanagement/` est injectée par le workflow pour corriger les chemins Vite

---

## 4. CI/CD — GitHub Actions

Fichier : `.github/workflows/static.yml`

Déclencheur : `push` sur la branche `main` (ou déclenchement manuel).

Étapes du pipeline :
1. Checkout du code
2. Installation Node 20 + cache npm
3. `npm install`
4. `npm run build` (avec injection des secrets comme variables d'environnement)
5. Upload du répertoire `dist/` vers GitHub Pages

Variables injectées dans le build (depuis les secrets GitHub Actions) :

| Variable                  | Usage                        |
|---------------------------|------------------------------|
| `VITE_SUPABASE_URL`        | URL du projet Supabase        |
| `VITE_SUPABASE_KEY`        | Clé anon Supabase             |
| `VITE_EMAILJS_SERVICE_ID`  | Service EmailJS               |
| `VITE_EMAILJS_TEMPLATE_ID` | Template EmailJS              |
| `VITE_EMAILJS_PUBLIC_KEY`  | Clé publique EmailJS          |
| `GROQ_API_KEY`             | Clé API Groq (assistant IA)   |

> Les mêmes variables doivent être présentes dans le fichier `.env` local pour le déploiement Firebase manuel.

---

## 5. Backend — Supabase

Projet Supabase : `zroptqfkhmjljomhoebk`
Dashboard : `https://supabase.com/dashboard/project/zroptqfkhmjljomhoebk`

### 5.1 Base de données PostgreSQL
Tables principales : `inventory_items`, `machines`, `maintenance_tickets`, `loans`, `reservations`,
`orders`, `team_members`, `app_settings`, `stock_movements`.

Row Level Security (RLS) activé sur toutes les tables.
Les utilisateurs non authentifiés ne peuvent lire aucune donnée (sauf `team_members` via
la clé anon pour la vérification email au mot de passe oublié, selon la politique RLS en place).

### 5.2 Auth
- Authentification email + mot de passe
- Gestion des rôles via la table `team_members` (Admin, Membre, Stagiaire, Élève)
- Le SMTP Gmail est court-circuité : tous les emails d'auth passent par Supabase/Resend

### 5.3 Edge Functions
Déployées sur Deno runtime, accessibles depuis le client via l'URL Supabase.

**`invite-user`**
- Utilisée pour : invitation d'un nouveau membre, renvoi d'invitation, réinitialisation de mot de passe
- Logique : `deleteUser()` (si existant) + `inviteUserByEmail()` → email envoyé via Resend
- Clé requise : `SUPABASE_SERVICE_ROLE_KEY` (injectée automatiquement par Supabase)
- Avantage : contourne entièrement le SMTP — aucune dépendance Gmail pour les invitations

**`send-notification`**
- Déclarée mais inactive (EmailJS conservé pour les notifications)

Redéployer une function :
```bash
npx supabase@latest functions deploy invite-user --project-ref zroptqfkhmjljomhoebk
```

---

## 6. Notifications email — EmailJS

EmailJS gère toutes les **notifications automatiques** déclenchées par des événements métier.
Il n'est pas utilisé pour les invitations (rôle exclusif de Supabase/Resend).

**Compte connecté** : `fablabsii.lgb@gmail.com` (Gmail SMTP avec mot de passe d'application)
**Service ID** : `service_mgc0sb9`
**Template ID** : `template_fabstock_notify`
**Public Key** : `VTJa45hwHqbpC-3Uc`
**Dashboard** : `https://dashboard.emailjs.com`

**Expéditeur affiché** : `FabStock SII` (champ `from_name` du template)
**Adresse d'envoi réelle** : celle du compte Gmail connecté au service EmailJS
**Reply-to** : adresse fixe configurée dans le template EmailJS

### Règle générale des destinataires

La constante `BROADCAST_ROLES = ['Admin', 'Membre', 'Stagiaire']` définit l'audience
collective. Les **Élèves** ne reçoivent jamais de notifications automatiques.

### Tableau complet des événements

| Événement | Destinataires | Notes |
|---|---|---|
| **Stock faible** (franchissement seuil bas) | Admins + Membres + Stagiaires | L'opérateur est exclu (ne se notifie pas lui-même). "Réalisé par : [nom]" toujours présent. |
| **Stock reconstitué** (franchissement seuil haut) | Admins + Membres + Stagiaires | Idem |
| **Machine en maintenance** | Admins + Membres + Stagiaires | Déclenché à la création du ticket |
| **Machine remise en service** | Admins + Membres + Stagiaires | Déclenché à la clôture du ticket |
| **Ticket maintenance assigné** | Personne assignée uniquement | |
| **Ticket maintenance clôturé** | Admins uniquement | La remise en service notifie déjà tout le monde |
| **Réservation confirmée** | Réservant (confirmation personnelle) + Admins/Membres/Stagiaires (broadcast) | Le réservant reçoit un mail dédié ; le reste de l'équipe reçoit la notif collective. L'admin confirmant est exclu du broadcast. Fonctionne même si le réservant est un nom libre ("autre"). |
| **Réservation annulée** | Réservant uniquement | Uniquement si le réservant est un membre de l'équipe |
| **Réservation terminée** | Réservant uniquement | Confirmation de fin de session |
| **Prêt créé** | Emprunteur uniquement | |
| **Prêt en retard** | Admins uniquement | |
| **Rappel J-1 prêt** | Admins uniquement | Vérifié au démarrage de l'application |

### Implémentation

- Fichier : `services/notificationService.ts`
- Chaque événement a sa propre fonction (`notifyLowStock`, `notifyMachineMaintenance`, etc.)
- `sendNotification()` envoie en `Promise.allSettled` — silencieux en cas d'erreur réseau
- Si les clés EmailJS ne sont pas configurées, toutes les notifications sont silencieusement ignorées

**Note** : si EmailJS affiche une erreur 401 après changement de compte Gmail, utiliser
"Reconnect" dans le dashboard EmailJS en étant préalablement connecté au bon compte Google
dans le navigateur (OAuth). Alternativement, recréer le service en mode SMTP avec un mot de
passe d'application Gmail.

---

## 7. Assistant IA — Groq Cloud

**Fournisseur** : Groq (`https://console.groq.com`)
**Modèle** : `openai/gpt-oss-120b` (`reasoning_effort: 'low'`) — depuis le 2026-08-25,
en remplacement des modèles Llama décommissionnés par Groq
**Fichier client** : `services/groqService.ts`
**Edge Function proxy** : `supabase/functions/groq-proxy/index.ts`
**Clé API** : stockée comme secret Supabase (`GROQ_API_KEY`) — jamais dans le bundle JS

Fonctionnalités :
- **FabAssistant** : chatbot dans l'interface, accessible depuis le menu latéral, avec
  **historique de conversation** (10 derniers échanges, persistant entre les panneaux —
  réinitialisé uniquement à la déconnexion)
- Répond aux questions sur l'inventaire, les machines, les prêts, les réservations et
  la maintenance (localisation, disponibilité, état, conseils)
- Connaît l'ensemble de l'interface : navigation, procédures détaillées pour chaque panneau
  (réservation, prêt, maintenance, équipe…), droits par rôle — il guide l'utilisateur
  étape par étape sans le renvoyer vers "l'équipe"
- Bouton "Nouvelle conversation" pour réinitialiser l'historique
- **Analyse d'article** : en création d'article, description en langage naturel → JSON structuré
  (nom, catégorie, emplacement, quantité, prix estimé)

Contexte transmis à chaque appel (toutes les sections sont toujours présentes) :
- `=== INVENTAIRE ===` : tous les articles (nom, description, catégorie, qté, ⚠️ si stock faible,
  prix, date de dernière mise à jour, emplacement)
- `=== MACHINES ===` : toutes les machines (modèle, statut, emplacement, notes)
- `=== HISTORIQUE DES MOUVEMENTS DE STOCK ===` : intégralité des mouvements (ajout, retrait,
  ajustement) triés du plus récent au plus ancien — permet de répondre à toute question
  temporelle ("Y a-t-il eu un mouvement ce mois-ci ?", "Quand a-t-on reçu du PLA ?")
- `=== PRÊTS EN COURS ===` : prêts non rendus (article, emprunteur, classe, date de sortie,
  retour prévu, gestionnaire, notes)
- `=== RÉSERVATIONS EN COURS / À VENIR ===` : réservations non terminées ni annulées
  (créneaux dateStart/dateEnd inclus)
- `=== TICKETS DE MAINTENANCE ===` : tous les tickets (ouverts et clos), triés du plus récent
  au plus ancien, limités à 50 — type, statut, description, date de création, date de clôture,
  responsable, pièces utilisées, coût, notes — permet de répondre à "Quand a-t-on fait la
  dernière maintenance ?" même sur des tickets déjà résolus

Architecture proxy :
```
Client → supabase.functions.invoke('groq-proxy') → Edge Function (Deno)
                                                         │ GROQ_API_KEY (secret Supabase)
                                                         ▼
                                               api.groq.com/openai/v1/…
```
La clé Groq ne transite jamais côté navigateur. L'Edge Function vérifie le JWT utilisateur
avant tout appel — seuls les utilisateurs connectés peuvent interroger l'assistant.

Limites du free tier :
- 30 requêtes/minute
- 14 400 requêtes/jour

**Pourquoi Groq plutôt que Gemini** : le compte Google associé au projet présentait un quota
free tier à 0 sur l'API Generative Language, empêchant tout appel même gratuit. Groq ne
nécessite aucune activation de facturation.

---

## 8. Application mobile

### 8.1 PWA (Progressive Web App)

Installable depuis le navigateur sans app store.

- Plugin : `vite-plugin-pwa` avec `registerType: 'autoUpdate'`
- Manifest : nom `FabStock SII`, `standalone`, thème `#4f46e5`
- Workbox : précache des assets, CacheFirst pour polices et CDN
- Icônes générées depuis `public/logo.svg` via `@resvg/resvg-js` :
  ```bash
  npm run gen:icons
  ```
  Produit : `icon-192.png`, `icon-512.png`, `apple-touch-icon.png` (PWA)
  + icônes Android mipmap (48px → 192px) dans `android/app/src/main/res/`

**Logo** : engrenage 10 dents (SII) + buse d'imprimante 3D + traces circuit imprimé + texte
"SII", sur fond gradient indigo profond (`#1e1b4b → #4338ca`), coins arrondis (rx=96).

Installation Android : Chrome → menu ⋮ → **Ajouter à l'écran d'accueil**
Installation iOS : Safari → Partager → **Sur l'écran d'accueil**

### 8.2 APK Android (Capacitor)

Enveloppe l'app web dans un shell natif Android.

**Configuration** (`capacitor.config.ts`) :
```typescript
appId: 'com.sii.fabstock'
appName: 'FabStock SII'
webDir: 'dist'
server.url: 'https://fablabsii.web.app'   // charge toujours la dernière version Firebase
server.androidScheme: 'https'
android.backgroundColor: '#0a0c10'
```

> Grâce à `server.url`, l'APK ne contient pas de bundle JS local : il charge directement le
> site Firebase à chaque ouverture. Une connexion internet est nécessaire, mais il n'est plus
> jamais nécessaire de reconstruire l'APK pour une mise à jour web.

**APK actuel** : `android/app/build/outputs/apk/debug/FabStock-SII-v1.0-debug.apk` (build du 2026-06-11)

**Permissions déclarées** (`AndroidManifest.xml`) :
- `INTERNET` — communication réseau
- `CAMERA` — scanner QR via `getUserMedia`
- `POST_NOTIFICATIONS` — notifications Android 13+
- `VIBRATE` — retour haptique
- `RECEIVE_BOOT_COMPLETED` — notifications au redémarrage

Commande de build :
```bash
npm run cap:sync   # build web + sync assets Android
cd android
ANDROID_SDK_ROOT=/home/feiz/Android/Sdk \
JAVA_HOME=/snap/android-studio/209/jbr \
./gradlew assembleDebug
```

Prérequis :
- Android Studio : `/snap/android-studio/`
- Android SDK : `/home/feiz/Android/Sdk`
- JDK : `/snap/android-studio/209/jbr` (JDK intégré au snap Android Studio)

Bump de version (`android/app/build.gradle`) :
```groovy
versionCode 2        // entier incrémental
versionName "1.1"    // affiché dans le nom du fichier APK
```

---

## 9. Variables d'environnement

Fichier `.env` à la racine (jamais commité — listé dans `.gitignore`) :

```env
VITE_SUPABASE_URL=https://zroptqfkhmjljomhoebk.supabase.co
VITE_SUPABASE_KEY=<anon key>
VITE_EMAILJS_SERVICE_ID=service_mgc0sb9
VITE_EMAILJS_TEMPLATE_ID=template_fabstock_notify
VITE_EMAILJS_PUBLIC_KEY=VTJa45hwHqbpC-3Uc
GEMINI_API_KEY=<clé Gemini — non utilisée>
```

Les variables `VITE_*` sont accessibles dans le code via `import.meta.env.VITE_*`.

> `GROQ_API_KEY` n'est **plus** dans le `.env` ni dans le bundle JS. Elle est stockée
> comme secret Supabase et injectée uniquement dans l'Edge Function `groq-proxy`.

---

## 10. Flux d'authentification

### Connexion normale
Email + mot de passe → `supabase.auth.signInWithPassword`

### Invitation d'un nouveau membre (Admin)
```
Admin → "Habiliter & Inviter" → Edge Function invite-user
  └─ inviteUserByEmail → email Resend envoyé automatiquement
       └─ Membre clique le lien → fablabsii.web.app#type=invite
            └─ LoginScreen détecte le flag → formulaire "Choisir un mot de passe"
                 └─ updateUser({ password }) → connecté ✓
```

### Renvoi d'invitation / Réinitialisation
Tous les cas (compte confirmé ou non) :
```
Admin / Utilisateur → Edge Function invite-user
  └─ deleteUser() + inviteUserByEmail() → email Resend envoyé
       └─ Clic lien → formulaire "Choisir un mot de passe" → connecté ✓
```

### Mot de passe oublié (sécurisé)
```
Login → "Mot de passe oublié ?" → email saisi
  └─ Vérification dans team_members (clé anon)
       ├─ Email inconnu → message neutre, aucun mail envoyé
       └─ Email connu → Edge Function invite-user → email Resend
```

---

## 11. Sécurité

- **RLS Supabase** : toutes les tables sont protégées, aucune lecture sans authentification
- **Vérification email** avant envoi de reset : les adresses inconnues reçoivent un message
  neutre sans déclencher d'email (protection anti-énumération)
- **Secrets GitHub** : clés jamais dans le code source, injectées via GitHub Actions Secrets
- **`.env` gitignore** : fichier de secrets local non versionné
- **Tokens révocables** : les personal access tokens GitHub doivent être révoqués immédiatement
  s'ils sont exposés accidentellement
- **Clé anon Supabase** : clé publique (safe) — les accès sont contrôlés par les politiques RLS,
  pas par la clé elle-même
- **Groq API Key** : stockée comme secret Supabase, jamais dans le bundle JS — l'Edge Function
  `groq-proxy` l'injecte côté serveur ; seuls les utilisateurs authentifiés (JWT vérifié) peuvent
  appeler le proxy

---

## 12. Problèmes connus et solutions

| Problème | Cause | Solution |
|----------|-------|----------|
| EmailJS 401 | OAuth lié au mauvais compte Gmail | Reconnect dans dashboard EmailJS après connexion Google au bon compte |
| PWA affiche ancienne version | Service worker en cache | La bannière "Mise à jour disponible" apparaît automatiquement — cliquer "Actualiser" |
| APK "package non valide" | APK depuis `intermediates/` (incomplet) | Utiliser `assembleDebug` → `outputs/apk/debug/` |
| Gradle JAVA_COMPILER error | JRE seul, pas JDK | `sudo apt install openjdk-17-jdk` ou pointer `JAVA_HOME` vers `/snap/android-studio/209/jbr` |
| Caméra refusée dans l'APK | Permission CAMERA absente du manifest | Ajoutée depuis le 2026-06-11 — rebuilder l'APK |
| GitHub Actions échoue — Pages | GitHub Pages non activé ou dépôt privé | Activer Settings → Pages → GitHub Actions |
| Gemini API quota 0 | Compte Google sans facturation / free tier verrouillé | Utiliser Groq (solution actuelle) |
| `process.env.API_KEY` undefined | Nom de variable incorrect dans groqService | Obsolète : la clé est désormais un secret Supabase, plus de `define` dans vite.config |

---

## 13. Commandes de référence

```bash
# Développement local
npm run dev

# Build production
npm run build

# Déploiement Firebase (principal)
firebase deploy --only hosting

# Régénérer logo et icônes
npm run gen:icons

# Synchroniser l'app web vers Android
npm run cap:sync

# Ouvrir Android Studio
CAPACITOR_ANDROID_STUDIO_PATH=/snap/android-studio/209/bin/studio.sh npm run cap:android

# Builder l'APK Android
cd android
ANDROID_SDK_ROOT=/home/feiz/Android/Sdk JAVA_HOME=/snap/android-studio/209/jbr ./gradlew assembleDebug

# Déployer une Edge Function Supabase
npx supabase@latest functions deploy invite-user --project-ref zroptqfkhmjljomhoebk
```

---

## 14. Fichiers de documentation du projet

| Fichier              | Contenu                                                       |
|----------------------|---------------------------------------------------------------|
| `README.md`          | Guide complet : stack, déploiement, variables, flux auth      |
| `MOBILE_APP.md`      | PWA, Capacitor Android, React Native — options et procédures  |
| `ANALYSE_FABLAB.md`  | Conformité fonctionnelle pour un FabLab de lycée              |
| `ARCHITECTURE.svg`   | Schéma visuel de l'écosystème technique (ouvrir dans Chrome)  |
| `ECOSYSTEM.md`       | Ce document — référence détaillée de l'environnement          |
| `BAMBU_INTEGRATION.md` | Piste d'intégration MQTT Bambu Lab → FabStock (statut temps réel) |
