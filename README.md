# FabStock Manager — SII FabLab

Application de gestion de stock et de parc machines pour le FabLab SII, développée avec React, Tailwind CSS, Supabase et Google Gemini AI.

## Fonctionnalités

- **Inventaire** : Suivi des consommables (PLA, électronique, bois…) avec historique des mouvements.
- **Parc Machines** : Suivi de l'état des équipements (imprimantes 3D, CNC, découpeuses laser…).
- **Maintenance** : Tickets de maintenance et suivi des réparations.
- **Équipe** : Gestion des droits d'accès (Admin / Membre / Stagiaire) et invitations par email.
- **Assistant IA** : Chatbot intégré (Google Gemini) pour localiser du matériel ou suggérer des projets.

## Stack technique

| Couche | Technologie |
|---|---|
| Frontend | React 19, Tailwind CSS (CDN), Lucide Icons, Recharts |
| Backend / Auth | Supabase |
| IA | Google Gemini API |
| Build | Vite + TypeScript |
| Hébergement | Firebase Hosting |

---

## Prérequis

Avant de commencer, assurez-vous d'avoir installé :

- [Node.js](https://nodejs.org/) v18 ou supérieur (`node -v`)
- [Git](https://git-scm.com/) (`git --version`)
- [Firebase CLI](https://firebase.google.com/docs/cli) (`npm install -g firebase-tools`)
- Un compte [Firebase](https://console.firebase.google.com/) avec un projet nommé `fablabsii`
- Un accès SSH configuré vers [GitHub](https://github.com/FabLabSII/stockmanagement) (ou un Personal Access Token)

---

## 1. Cloner le dépôt

```bash
git clone git@github.com:FabLabSII/stockmanagement.git
cd stockmanagement
```

## 2. Installer les dépendances

```bash
npm install
```

## 3. Lancer en développement (optionnel)

```bash
npm run dev
```

L'application est accessible sur `http://localhost:3000`.

---

## 4. Construire la version de production

```bash
npm run build
```

Cette commande :
1. Vérifie les types TypeScript (`tsc`)
2. Compile et minifie l'application dans le répertoire `dist/`

Le répertoire `dist/` contient les fichiers statiques prêts à être déployés. Il n'est **pas versionné** (exclu par `.gitignore`).

> **Important** : La configuration Vite utilise `base: '/'` pour Firebase Hosting. Ne pas modifier cette valeur sauf si vous changez d'hébergeur.

---

## 5. Mettre à jour le dépôt GitHub

Après chaque modification du code source, versionner et pousser les changements :

```bash
# Vérifier l'état des fichiers modifiés
git status

# Ajouter les fichiers modifiés (ajuster les chemins si nécessaire)
git add components/MonFichier.tsx

# Ou ajouter tous les fichiers modifiés d'un coup
git add -A

# Créer un commit
git commit -m "Description claire de la modification"

# Pousser vers GitHub
git push origin main
```

> Le répertoire `dist/` et `node_modules/` sont exclus automatiquement par `.gitignore` — ne les ajoutez pas manuellement.

---

## 6. Déployer sur Firebase Hosting

### 6.1 Se connecter à Firebase (première fois uniquement)

```bash
firebase login
```

### 6.2 Déployer

```bash
firebase deploy --only hosting --project fablabsii
```

Cette commande envoie le contenu du répertoire `dist/` vers Firebase Hosting.

À la fin du déploiement, l'URL de l'application est affichée :

```
Hosting URL: https://fablabsii.web.app
```

### 6.3 Workflow complet (build + déploiement en une seule fois)

```bash
npm run build && firebase deploy --only hosting --project fablabsii
```

---

## 7. Configuration de l'application

L'application nécessite une connexion Supabase pour fonctionner en mode cloud. Sans configuration, elle tourne en mode démo avec des données fictives.

### Via l'interface

Au premier lancement, cliquez sur l'icône **Paramètres** (roue crantée, en haut à droite de l'écran de connexion) et renseignez :

- **URL Supabase** : `https://xxxx.supabase.co`
- **Clé publique Supabase** (anon key)
- **EmailJS** : Service ID, Template ID, Public Key (pour les invitations par email)

Ces paramètres sont sauvegardés dans le `localStorage` du navigateur.

### Via variables d'environnement (optionnel)

Créez un fichier `.env` à la racine du projet :

```env
VITE_SUPABASE_URL=https://xxxx.supabase.co
VITE_SUPABASE_KEY=votre_anon_key
VITE_EMAILJS_SERVICE_ID=service_xxxxxx
VITE_EMAILJS_TEMPLATE_ID=template_xxxxxx
VITE_EMAILJS_PUBLIC_KEY=votre_public_key
GEMINI_API_KEY=votre_api_key_gemini
```

> Le fichier `.env` est exclu du dépôt par `.gitignore`. Ne le commitez jamais.

---

## 8. Structure du projet

```
stockmanagement/
├── components/          # Composants React
│   ├── LoginScreen.tsx
│   ├── Dashboard.tsx
│   ├── InventoryList.tsx
│   ├── MachineList.tsx
│   ├── MaintenancePanel.tsx
│   ├── TeamList.tsx
│   ├── Sidebar.tsx
│   ├── SettingsModal.tsx
│   └── AIAssistant.tsx
├── hooks/
│   └── useDataProvider.ts   # Gestion des données (Supabase / mock)
├── services/
│   ├── geminiService.ts     # Intégration Google Gemini
│   └── mockData.ts          # Données de démonstration
├── types.ts                 # Types TypeScript partagés
├── App.tsx                  # Composant racine
├── index.tsx                # Point d'entrée
├── index.html               # Template HTML
├── vite.config.ts           # Configuration Vite (base: '/')
├── firebase.json            # Configuration Firebase Hosting
├── tsconfig.json
└── package.json
```

---

## Problèmes fréquents

### L'application affiche un fond sombre sans contenu

Vérifiez que `vite.config.ts` contient bien `base: '/'` et non `base: '/fablab/'`. Reconstruisez et redéployez.

### Erreur TypeScript au build

Corrigez les erreurs signalées, puis relancez `npm run build`.

### Le déploiement Firebase échoue

Vérifiez que vous êtes connecté (`firebase login`) et que le projet `fablabsii` existe dans votre console Firebase.

### L'écran de connexion reste bloqué en chargement

Des credentials Supabase invalides peuvent être stockés dans le `localStorage`. Ouvrez la console du navigateur (F12), puis :
```javascript
localStorage.clear()
```
Rechargez la page.
