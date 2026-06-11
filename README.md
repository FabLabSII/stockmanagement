# FabStock Manager — SII FabLab

Application de gestion de stock et de parc machines pour le FabLab SII, développée avec React, Tailwind CSS, Supabase et Groq AI.

## Fonctionnalités

- **Inventaire** : Suivi des consommables (PLA, électronique, bois…) avec historique des mouvements, QR codes, export CSV/PDF.
- **Parc Machines** : Suivi de l'état des équipements avec photos, statuts et fiches.
- **Maintenance** : Tickets de maintenance avec assignation et suivi.
- **Prêts & Emprunts** : Suivi des articles sortis, alertes de retard, rappel J-1.
- **Réservations** : Créneaux machines avec détection de conflits et vue calendrier.
- **Bon de Commande** : Liste auto des articles à réapprovisionner, export CSV/PDF.
- **Équipe** : Gestion des accès (Admin / Membre / Stagiaire / Élève), invitations par email Supabase.
- **Notifications email** : Alertes automatiques (stock faible, maintenance, prêts, réservations) via EmailJS.
- **Assistant IA** : Chatbot intégré (Groq — Llama 3.3) pour localiser du matériel ou suggérer des projets.

## Stack technique

| Couche | Technologie |
|---|---|
| Frontend | React 19, Tailwind CSS (CDN), Lucide Icons, Recharts |
| Backend / Auth | Supabase (PostgreSQL, Auth, Edge Functions) |
| Email invitations | Supabase Auth + Edge Functions (`invite-user`) |
| Notifications email | EmailJS (`@emailjs/browser`) |
| IA | Groq API (Llama 3.3 70B) — free tier, sans facturation |
| Build | Vite + TypeScript |
| Hébergement principal | Firebase Hosting (`fablabsii.web.app`) |
| Hébergement secondaire | GitHub Pages (`fablabsii.github.io/stockmanagement/`) |

---

## Prérequis

- [Node.js](https://nodejs.org/) v18 ou supérieur
- [Git](https://git-scm.com/)
- [Firebase CLI](https://firebase.google.com/docs/cli) — `npm install -g firebase-tools`
- Un projet Firebase `fablabsii` dans la console
- Un projet Supabase configuré (voir section Configuration)

---

## 1. Cloner le dépôt

```bash
git clone git@github.com:FabLabSII/stockmanagement.git
cd stockmanagement
npm install
```

---

## 2. Lancer en développement

```bash
npm run dev
# Application accessible sur http://localhost:5173
```

---

## 3. Construire la version de production

```bash
npm run build
```

Génère le répertoire `dist/` (non versionné). La base Vite est configurée dynamiquement :
- Firebase Hosting → `base: '/'`
- GitHub Pages → `base: '/stockmanagement/'` (via `VITE_BASE_PATH` injecté par le workflow Actions)

---

## 4. Déployer

### Firebase Hosting (site principal)

```bash
npm run build && firebase deploy --only hosting --project fablabsii
```

URL : `https://fablabsii.web.app`

### GitHub Pages (site secondaire)

Le déploiement est automatique via GitHub Actions à chaque `git push origin main`.

---

## 5. Variables d'environnement

Créer un fichier `.env` à la racine (jamais commité) :

```env
VITE_SUPABASE_URL=https://xxxx.supabase.co
VITE_SUPABASE_KEY=votre_anon_key
VITE_EMAILJS_SERVICE_ID=service_xxxxxx
VITE_EMAILJS_TEMPLATE_ID=template_xxxxxx
VITE_EMAILJS_PUBLIC_KEY=votre_public_key
```

Les mêmes variables doivent être déclarées dans **GitHub → Settings → Secrets and variables → Actions** pour que GitHub Pages fonctionne.

> `GROQ_API_KEY` n'est **pas** dans le `.env`. Elle est stockée comme secret Supabase et
> injectée uniquement dans l'Edge Function `groq-proxy` (jamais dans le bundle JS).

> EmailJS est utilisé uniquement pour les **notifications** (stock faible, maintenance, prêts, réservations). Les **invitations** passent exclusivement par Supabase Edge Functions. Voir `ECOSYSTEM.md §6` pour le tableau complet des événements et destinataires.

---

## 6. Supabase Edge Functions

Trois Edge Functions sont déployées sur le projet Supabase :

| Fonction | Rôle |
|---|---|
| `invite-user` | Invitation des membres (new invite, resend, reset mot de passe) |
| `groq-proxy` | Proxy sécurisé pour l'assistant IA — appelle Groq côté serveur, vérifie le JWT |
| `send-notification` | Réservée (non active — EmailJS conservé pour les notifications) |

### Redéployer après modification

```bash
npx supabase@latest functions deploy invite-user --project-ref zroptqfkhmjljomhoebk
npx supabase@latest functions deploy groq-proxy --project-ref zroptqfkhmjljomhoebk
```

Les secrets `SUPABASE_URL` et `SUPABASE_SERVICE_ROLE_KEY` sont injectés automatiquement par Supabase.
`GROQ_API_KEY` doit être ajouté manuellement : `npx supabase@latest secrets set GROQ_API_KEY=<clé> --project-ref zroptqfkhmjljomhoebk`

---

## 7. Structure du projet

```
stockmanagement/
├── components/
│   ├── LoginScreen.tsx       # Auth : login, reset, accept-invite
│   ├── TeamList.tsx          # Gestion équipe + invitations
│   ├── Dashboard.tsx
│   ├── InventoryList.tsx
│   ├── MachineList.tsx
│   ├── MaintenancePanel.tsx
│   ├── LoanPanel.tsx
│   ├── ReservationPanel.tsx
│   ├── OrderPanel.tsx
│   ├── Sidebar.tsx
│   ├── SettingsModal.tsx
│   └── AIAssistant.tsx
├── hooks/
│   └── useDataProvider.ts    # Client Supabase, chargement données, settings
├── services/
│   ├── notificationService.ts  # Notifications EmailJS (stock, maintenance, prêts, réservations)
│   ├── geminiService.ts        # Assistant IA — Groq (Llama 3.3 70B)
│   └── mockData.ts
├── supabase/
│   └── functions/
│       ├── invite-user/index.ts       # Edge Function invitations
│       └── send-notification/index.ts # Edge Function notifications (réservée)
├── types.ts
├── App.tsx                   # Composant racine, gestion auth session
├── index.tsx                 # Point d'entrée — détection URL invite/recovery
├── vite.config.ts            # base: process.env.VITE_BASE_PATH ?? '/'
├── firebase.json
├── tsconfig.json             # supabase/functions exclus de la compilation
└── package.json
```

---

## 8. Flux d'authentification

### Connexion normale
Email + mot de passe → `supabase.auth.signInWithPassword`

### Invitation d'un nouveau membre (Admin)
```
Admin → "Habiliter & Inviter" → Edge Function invite-user
  └─ inviteUserByEmail → email Supabase envoyé automatiquement
       └─ Membre clique le lien → fablabsii.web.app#type=invite
            └─ LoginScreen détecte le flag (posé dans index.tsx avant que
               supabase-js efface le hash) → formulaire "Choisir un mot de passe"
                    └─ updateUser({ password }) → connecté ✓
```

### Renvoi d'invitation (bouton ↺ dans l'onglet Équipe)
Tous les cas (confirmé ou non) → suppression du compte Auth + réinvitation → email envoyé automatiquement ✓

### Mot de passe oublié
```
Login → "Mot de passe oublié ?" → email saisi
  └─ Vérification dans team_members (anon key)
       ├─ Email inconnu → message neutre affiché, aucun mail envoyé
       └─ Email connu → Edge Function invite-user
            └─ deleteUser() + inviteUserByEmail() → email d'invitation envoyé
                 └─ Clic → formulaire "Choisir un mot de passe"
                      └─ updateUser({ password }) → connecté ✓
```

> Le SMTP Gmail est court-circuité pour tous les flux. L'Edge Function utilise `inviteUserByEmail`
> (Supabase/Resend interne) — aucune dépendance SMTP pour les invitations ou réinitialisations.

---

## Problèmes fréquents

### L'écran de connexion reste bloqué en chargement
Credentials Supabase invalides dans le `localStorage`. Ouvrir la console (F12) :
```javascript
localStorage.clear()
```

### GitHub Pages : fond noir / "Invalid API key"
Vérifier que les secrets GitHub Actions sont correctement renseignés (Settings → Secrets → Actions). Après ajout, relancer manuellement le workflow.

### Build TypeScript échoue avec des erreurs Deno
Normal si on compile les Edge Functions. Vérifier que `supabase/functions` est bien dans la liste `exclude` de `tsconfig.json`.

### Notifications EmailJS ne partent pas
Vérifier que `VITE_EMAILJS_SERVICE_ID`, `VITE_EMAILJS_TEMPLATE_ID` et `VITE_EMAILJS_PUBLIC_KEY` sont définis dans `.env` (Firebase) et dans les secrets GitHub Actions (GitHub Pages).

### Assistant IA ne répond pas
Vérifier que `GROQ_API_KEY` est bien défini comme **secret Supabase** (pas dans `.env` ni GitHub Actions) et que l'Edge Function `groq-proxy` est déployée. La clé est obtenue sur [console.groq.com](https://console.groq.com) — free tier : 30 requêtes/min, 14 400/jour.
