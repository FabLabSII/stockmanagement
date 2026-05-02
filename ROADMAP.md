# FabStock SII — Pistes d'amélioration

> Document de réflexion — 2026-05-03

---

## 1. Sécurité — Proxy Groq via Edge Function

**Problème actuel** : `GROQ_API_KEY` est intégrée dans le bundle JS au moment du build. Elle est lisible
par quiconque inspecte les sources de la page (DevTools → Sources).

**Solution** : créer une Edge Function Supabase `groq-proxy` qui reçoit la question de l'utilisateur,
appelle l'API Groq côté serveur, et retourne la réponse. La clé ne quitterait jamais le backend.

**Impact** : élevé — la clé ne serait plus exposée côté client.
**Effort** : faible — une Edge Function de ~30 lignes suffit.

---

## 2. Temps réel — Supabase Realtime

**Problème actuel** : les données sont rechargées à chaque action de l'utilisateur. Si deux personnes
travaillent en parallèle, leurs vues ne se synchronisent pas sans rechargement manuel.

**Solution** : activer les canaux Realtime de Supabase sur les tables clés (`inventory_items`, `loans`,
`reservations`, `maintenance_tickets`). Les composants React souscrivent aux changements et se
mettent à jour automatiquement.

**Impact** : élevé pour une équipe utilisant l'outil simultanément.
**Effort** : moyen — refactoring des hooks de données.

---

## 3. Notifications — Web Push (FCM)

**Problème actuel** : les alertes passent uniquement par email (EmailJS). Un Admin qui ne consulte pas
sa boîte peut manquer une alerte stock faible ou un ticket de maintenance urgent.

**Solution** : intégrer Firebase Cloud Messaging (FCM) pour envoyer des notifications push directement
dans le navigateur ou la PWA, en complément des emails existants.

**Impact** : élevé pour la réactivité de l'équipe.
**Effort** : moyen-élevé — nécessite la gestion des tokens FCM par utilisateur.

---

## 4. CI/CD — Déploiement Firebase automatisé

**Problème actuel** : le déploiement sur Firebase Hosting est manuel (`firebase deploy`). GitHub Pages
est automatisé via GitHub Actions, mais Firebase ne l'est pas — risque de désynchronisation.

**Solution** : ajouter un step dans le workflow GitHub Actions qui utilise un token Firebase pour
déployer automatiquement sur Firebase Hosting à chaque push sur `main`.

**Impact** : moyen — supprime une étape manuelle et garantit la cohérence entre les deux hébergements.
**Effort** : faible — ajout de ~10 lignes dans `.github/workflows/static.yml`.

---

## 5. Assistant IA — Historique de conversation

**Problème actuel** : chaque message au FabAssistant est indépendant. L'assistant ne se souvient pas
de la question précédente dans la même session.

**Solution** : conserver un tableau de messages `{ role, content }` dans le state React et l'inclure
dans chaque appel API Groq. L'historique serait limité aux N derniers échanges pour éviter de
dépasser la fenêtre de contexte.

**Impact** : moyen — améliore nettement l'utilité pour des questions de suivi ("et pour cette machine ?").
**Effort** : faible — quelques dizaines de lignes dans `geminiService.ts` et `AIAssistant.tsx`.

---

## 6. Assistant IA — Contexte partiel (pgvector)

**Problème actuel** : l'intégralité de l'inventaire est transmise en contexte système à chaque requête.
Avec un stock important, cela ralentit la réponse et consomme des tokens inutilement.

**Solution** : activer l'extension `pgvector` dans Supabase pour indexer les articles par embeddings.
L'assistant n'enverrait que les articles sémantiquement proches de la question posée.

**Impact** : moyen — principalement utile si l'inventaire dépasse quelques centaines d'articles.
**Effort** : élevé — nécessite la génération d'embeddings et une fonction de recherche vectorielle.

---

## 7. Mobile — APK signé (release)

**Problème actuel** : l'APK est un build debug, non signé pour la distribution. Il ne peut pas être
publié sur le Google Play Store ni distribué via un MDM scolaire.

**Solution** : générer un keystore et configurer Gradle pour un build release signé. Le fichier APK
résultant serait distribuable via Play Store (interne) ou directement.

**Impact** : moyen — nécessaire pour une diffusion officielle ou via un parc de terminaux gérés.
**Effort** : faible — configuration Gradle + génération du keystore.

---

## 8. Mobile — Mode hors-ligne

**Problème actuel** : l'APK charge toujours le site Firebase en ligne (`server.url`). Sans connexion
internet, l'application est inutilisable.

**Solution** : configurer Workbox (déjà présent via `vite-plugin-pwa`) pour mettre en cache les données
de lecture (inventaire, machines) et permettre une consultation hors-ligne. Les écritures seraient
mises en file d'attente et synchronisées à la reconnexion.

**Impact** : faible dans un contexte FabLab avec WiFi — plus pertinent pour un usage nomade.
**Effort** : élevé — gestion des conflits de synchronisation complexe.

---

## Récapitulatif

| # | Amélioration              | Impact | Effort | Priorité suggérée |
|---|---------------------------|--------|--------|-------------------|
| 1 | Proxy Groq (sécurité)     | Élevé  | Faible | ⭐⭐⭐ Haute        |
| 2 | Supabase Realtime         | Élevé  | Moyen  | ⭐⭐⭐ Haute        |
| 5 | Historique IA             | Moyen  | Faible | ⭐⭐ Moyenne       |
| 4 | Firebase CI/CD auto       | Moyen  | Faible | ⭐⭐ Moyenne       |
| 3 | Web Push (FCM)            | Élevé  | Élevé  | ⭐ Basse          |
| 7 | APK release signé         | Moyen  | Faible | ⭐ Selon besoin   |
| 6 | pgvector (IA contexte)    | Moyen  | Élevé  | ⭐ Basse          |
| 8 | Mode hors-ligne           | Faible | Élevé  | ⭐ Basse          |
