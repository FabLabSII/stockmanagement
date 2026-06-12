# FabStock SII — Pistes d'amélioration

> Document de réflexion — mis à jour le 2026-06-12

---

## ✅ 1. Sécurité — Proxy Groq via Edge Function

**Implémenté le 2026-05-03.**

Edge Function `groq-proxy` déployée sur Supabase. `GROQ_API_KEY` stockée comme secret Supabase,
retirée du bundle JS et du `.env`. JWT utilisateur vérifié à chaque appel. `groq-sdk` retiré
des dépendances npm.

---

## ✅ 2. Fonctionnalités livrées en juin 2026

**Implémentées le 2026-06-11/12.**

- **Badge "Entamé"** : marqueur visuel amber sur les consommables partiellement utilisés, cliquable par les admins pour basculer l'état. Présent à l'ajout et à l'édition d'un article.
- **Stats inventaire** : sous le titre "Inventaire", affichage dynamique du nombre d'articles et du total d'unités en stock.
- **Multi-photos machines** : une machine peut désormais avoir plusieurs photos (galerie + suppression individuelle).
- **QR codes machines** : chaque machine dispose d'un QR code généré depuis son ID ou son URL de fiche technique. Bouton dédié sur chaque carte.
- **Scanner QR** : onglet "Scanner QR" dans la sidebar — caméra + BarcodeDetector, gère articles, machines et URLs. Fallback recherche manuelle.
- **Fiche machine détaillée** (`MachineDetailModal`) : galerie photos, statut, emplacement, N° série, lien fiche technique, description, guide d'utilisation rapide (consommables, mise en route, réglages, après utilisation). Accessible depuis le scanner et depuis la liste machines (bouton "Détails").
- **Guide d'utilisation** : nouveau champ dans "Modifier machine" — instructions structurées visibles par tous via le QR code.
- **Statut "En cours"** sur les réservations (bouton PlayCircle bleu), icône Archive slate pour "Terminée".
- **Notification admin** : un admin qui crée directement une réservation confirmée déclenche maintenant le broadcast email à l'équipe.
- **Bannière mise à jour PWA** : quand une nouvelle version est disponible, une bannière indigo apparaît avec un bouton "Actualiser" — plus besoin de fermer tous les onglets.
- **Permissions Android** : CAMERA, POST_NOTIFICATIONS, VIBRATE, RECEIVE_BOOT_COMPLETED ajoutées au manifest.

---

## 3. Temps réel — Supabase Realtime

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

## ✅ 5. Assistant IA — Historique de conversation

**Implémenté le 2026-05-03.**

Historique de 10 échanges conservé en session React. Bouton corbeille pour réinitialiser.
Inventaire déplacé dans le `system` message (transmis une seule fois). Contexte étendu à
machines, prêts actifs, réservations en cours et tickets de maintenance ouverts. Tous les
champs pertinents de chaque type sont inclus.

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

| # | Amélioration              | Impact | Effort | Statut |
|---|---------------------------|--------|--------|--------|
| 1 | Proxy Groq (sécurité)     | Élevé  | Faible | ✅ Implémenté |
| 5 | Historique IA             | Moyen  | Faible | ✅ Implémenté |
| 2 | Fonctionnalités juin 2026 | Élevé  | Moyen  | ✅ Implémenté |
| 3 | Supabase Realtime         | Élevé  | Moyen  | ⭐⭐⭐ Priorité haute |
| 4 | Firebase CI/CD auto       | Moyen  | Faible | ⭐⭐ Priorité moyenne |
| 6 | Web Push (FCM)            | Élevé  | Élevé  | ⭐ Priorité basse |
| 7 | APK release signé         | Moyen  | Faible | ⭐ Selon besoin |
| 8 | pgvector (IA contexte)    | Moyen  | Élevé  | ⭐ Priorité basse |
| 9 | Mode hors-ligne           | Faible | Élevé  | ⭐ Priorité basse |
