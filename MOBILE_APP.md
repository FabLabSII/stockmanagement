# Application mobile FabStock SII

> Dernière mise à jour : 2026-05-01 (logo SII FabLab + icônes PWA)

---

## Comparatif des 3 options

| Option | Effort | App Store | Natif | Recommandé pour |
|---|---|---|---|---|
| **PWA** | Faible | ❌ Non requis | ❌ | Outil interne, déploiement rapide |
| **Capacitor** | Moyen | ✅ Oui | Partiel | Distribution publique, accès caméra/push |
| **React Native** | Élevé | ✅ Oui | ✅ | App grande audience, performance critique |

---

## Option A — PWA (Progressive Web App) ✅ Implémentée

Transforme le site web en application installable depuis le navigateur, sans app store.

### Ce qui a été fait

1. **Installation du plugin**
   ```bash
   npm install -D vite-plugin-pwa
   ```

2. **Configuration dans `vite.config.ts`**
   - Plugin `VitePWA` ajouté avec `registerType: 'autoUpdate'`
   - Manifest déclaré : nom, couleurs, icônes, mode `standalone`
   - Workbox configuré : précache des assets, CacheFirst pour Google Fonts et Tailwind CDN

3. **Logo et icônes**

   Le logo est défini dans `public/logo.svg`. Il représente :
   - Un **engrenage à 10 dents** (Sciences Industrielles de l'Ingénieur)
   - Une **buse d'imprimante 3D** à l'intérieur de l'engrenage (FabLab)
   - Des **traces de circuit imprimé** en bas (électronique / fabrication numérique)
   - **"SII"** en typographie grasse en bas
   - Fond en **gradient indigo profond** (#1e1b4b → #4338ca), cohérent avec l'interface

   Les PNG sont générés depuis ce SVG via `@resvg/resvg-js` :

   ```bash
   npm run gen:icons
   ```

   Cela produit dans `public/` :
   - `icon-192.png` — icône Android (192×192)
   - `icon-512.png` — icône splash / maskable (512×512)
   - `apple-touch-icon.png` — icône iOS (180×180)

   Le script source est `scripts/gen-icons.mjs`. Modifier `logo.svg` puis relancer `npm run gen:icons` pour mettre à jour les icônes.

4. **Balises ajoutées dans `index.html`**
   ```html
   <meta name="theme-color" content="#4f46e5" />
   <meta name="apple-mobile-web-app-capable" content="yes" />
   <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
   <meta name="apple-mobile-web-app-title" content="FabStock" />
   <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
   ```

5. **Build → génère automatiquement**
   - `dist/sw.js` — service worker
   - `dist/workbox-*.js` — moteur de cache offline
   - `dist/manifest.webmanifest` — descripteur de l'app

### Installation sur Android (Chrome)
1. Ouvrir `https://fablabsii.web.app` dans Chrome
2. Menu ⋮ → **Ajouter à l'écran d'accueil**
3. L'app s'ouvre en plein écran sans barre de navigateur

### Installation sur iOS (Safari)
1. Ouvrir `https://fablabsii.web.app` dans Safari
2. Bouton Partager → **Sur l'écran d'accueil**
3. L'app s'ouvre en mode plein écran

### Limites PWA
- Pas de notifications push natives (nécessite Capacitor ou service tiers)
- iOS : certaines API natives non disponibles (Bluetooth, NFC)
- Pas de distribution via App Store / Play Store

---

## Option B — Capacitor

Enveloppe l'app web existante dans un shell natif iOS/Android. Publiable sur les stores.

### Comment faire

1. Installer Capacitor
   ```bash
   npm install @capacitor/core @capacitor/cli
   npm install @capacitor/android @capacitor/ios
   npx cap init "FabStock SII" com.sii.fabstock
   ```

2. Builder l'app web
   ```bash
   npm run build
   ```

3. Ajouter les plateformes
   ```bash
   npx cap add android
   npx cap add ios        # Mac + Xcode requis
   ```

4. Synchroniser et ouvrir dans l'IDE natif
   ```bash
   npx cap sync
   npx cap open android   # Ouvre Android Studio
   npx cap open ios       # Ouvre Xcode (Mac uniquement)
   ```

5. Compiler et publier via Android Studio / Xcode

### Prérequis
- Android : Android Studio installé, SDK Android
- iOS : Mac + Xcode + compte Apple Developer (99 $/an)

---

## Option C — React Native

Réécriture complète en React Native. Application véritablement native (UI rendue par le moteur natif).

### Comment faire

1. Créer un nouveau projet Expo (recommandé)
   ```bash
   npx create-expo-app FabStockMobile --template blank-typescript
   ```

2. Réinstaller les dépendances compatibles React Native
   - Remplacer Tailwind CSS → NativeWind ou StyleSheet
   - Remplacer Lucide React → Lucide React Native
   - Remplacer Recharts → Victory Native ou React Native SVG Charts
   - Garder `@supabase/supabase-js` et `@emailjs/browser` (compatibles)

3. Réécrire chaque composant en remplaçant `<div>` / `<button>` par `<View>` / `<TouchableOpacity>`

4. Publier via Expo EAS Build
   ```bash
   npm install -g eas-cli
   eas build --platform android
   eas build --platform ios
   ```

### Pourquoi c'est long
Chaque composant doit être réécrit — les éléments HTML (`div`, `table`, `input`) n'existent pas en React Native. Représente plusieurs semaines de travail pour une app de cette taille.
