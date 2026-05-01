# Application mobile FabStock SII

> Dernière mise à jour : 2026-05-01 (logo SII FabLab + icônes PWA + APK pointe vers Firebase)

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

## Option B — Capacitor ✅ Implémentée (Android)

Enveloppe l'app web existante dans un shell natif Android. iOS nécessite un Mac avec Xcode.

### Ce qui a été fait

- `@capacitor/core`, `@capacitor/cli`, `@capacitor/android` installés
- `capacitor.config.ts` : appId `com.sii.fabstock`, webDir `dist`, scheme HTTPS, **server.url `https://fablabsii.web.app`** (l'APK charge toujours la dernière version Firebase — pas besoin de reconstruire pour chaque mise à jour web)
- Projet Android généré dans `android/`
- Icônes FabStock SII aux 5 densités Android (48 → 192px) via `npm run gen:icons`
- APK nommé `FabStock-SII-v{versionName}.apk`

### Workflow quotidien

Après chaque modification de l'app web :
```bash
npm run cap:sync   # build web + sync dans Android
```

### Builder l'APK

```bash
cd android
ANDROID_SDK_ROOT=/home/feiz/Android/Sdk \
JAVA_HOME=/snap/android-studio/209/jbr \
./gradlew assembleDebug
```

APK produit : `android/app/build/outputs/apk/debug/FabStock-SII-v1.0.apk`

### Depuis Android Studio

```bash
CAPACITOR_ANDROID_STUDIO_PATH=/snap/android-studio/209/bin/studio.sh npm run cap:android
```

> **File → Project Structure → Gradle JDK** → pointer vers `/snap/android-studio/209/jbr`
> puis **Build → Build APK(s)**

### Installer sur téléphone

1. Copier l'APK sur le téléphone (USB, Drive, email)
2. **Paramètres → Sécurité → Sources inconnues** → autoriser
3. Ouvrir le fichier `.apk` → Installer

### Bump de version

Dans `android/app/build.gradle` :
```groovy
versionCode 2        // entier, incrémental
versionName "1.1"    // affiché dans l'app et dans le nom du fichier APK
```

### iOS (non fait — nécessite Mac)

```bash
npm install @capacitor/ios
npx cap add ios
npx cap open ios   # Ouvre Xcode
```
Requiert : Mac + Xcode + compte Apple Developer (99 $/an)

### Prérequis installés
- Android Studio : `/snap/android-studio/`
- Android SDK : `/home/feiz/Android/Sdk`
- JDK : `/snap/android-studio/209/jbr` (embarqué dans Android Studio)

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
