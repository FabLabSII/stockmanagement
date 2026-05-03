# FabStock SII — Présentation de l'environnement technique

> Résumé — 2026-05-01

---

## Le projet

**FabStock SII** est une application web de gestion de stock et de parc machines pour le FabLab
de la filière Sciences Industrielles de l'Ingénieur (SII) d'un lycée.

Elle permet de gérer l'inventaire, les machines, la maintenance, les prêts, les réservations,
les bons de commande et l'équipe, avec des notifications email automatiques et un assistant IA
intégré. Elle est accessible depuis un navigateur, installable comme application mobile (PWA)
et disponible en APK Android.

---

## Hébergement

L'application est servie depuis **Firebase Hosting** (`fablabsii.web.app`), qui constitue le
site principal. Un hébergement secondaire sur **GitHub Pages** est maintenu en parallèle et
mis à jour automatiquement à chaque modification du code source.

---

## CI/CD

Le code source est versionné sur **GitHub**. À chaque mise à jour de la branche principale,
**GitHub Actions** déclenche automatiquement un build et déploie le résultat sur GitHub Pages.
Le déploiement vers Firebase est effectué manuellement depuis le poste de développement.

---

## Backend — Supabase

Toute la logique de données et d'authentification repose sur **Supabase**, qui fournit trois
services :

- **Auth** : gestion des utilisateurs, sessions, rôles et invitations email
- **PostgreSQL** : base de données relationnelle hébergeant l'ensemble des données métier
  (inventaire, machines, prêts, réservations, équipe…), avec sécurité au niveau des lignes (RLS)
- **Edge Functions** : fonctions serverless (Deno) qui gèrent l'envoi des emails d'invitation
  et de réinitialisation de mot de passe, en contournant le SMTP Gmail

---

## Notifications email — EmailJS

Les alertes automatiques (stock faible, maintenance, prêts, réservations) sont envoyées via
**EmailJS**, connecté à un compte Gmail dédié. Les administrateurs sont notifiés pour chaque
événement ; lorsqu'un membre ordinaire effectue un mouvement, ils reçoivent également le nom
de l'acteur.

---

## Invitations — Resend

Les emails d'invitation et de réinitialisation de mot de passe sont acheminés par **Resend**,
via les Edge Functions Supabase. Ce chemin ne dépend d'aucune configuration SMTP externe.

---

## Assistant IA — Groq

Un chatbot (**FabAssistant**) est intégré dans l'interface. Il repose sur **Groq Cloud** et
le modèle **Llama 3.3 70B**, disponible en accès gratuit sans facturation.

Il connaît l'ensemble du FabLab : inventaire, machines, prêts en cours, réservations et tickets
de maintenance ouverts. Il conserve un **historique de 10 échanges** qui persiste lorsqu'on
navigue entre les panneaux (réinitialisé uniquement à la déconnexion). Bouton corbeille pour
repartir à zéro manuellement. Il connaît aussi toute l'interface de l'application et guide
l'utilisateur étape par étape dans n'importe quelle procédure (réservation, prêt, maintenance…).
Il peut également analyser une description en langage naturel pour créer un article automatiquement.

La clé API Groq est sécurisée côté serveur via une **Edge Function Supabase** (`groq-proxy`) —
elle n'est jamais exposée dans le code client.

---

## Application mobile

L'application est disponible en trois formes :

- **Web** : accès direct depuis un navigateur sur ordinateur ou smartphone
- **PWA** : installable depuis Chrome (Android) ou Safari (iOS) via "Ajouter à l'écran
  d'accueil", fonctionne en plein écran sans barre de navigation
- **APK Android** : application native générée avec Capacitor, qui charge automatiquement
  la dernière version du site Firebase à chaque ouverture — aucune réinstallation nécessaire
  lors des mises à jour

---

## Schéma de l'écosystème

Le fichier `ARCHITECTURE.svg` (à ouvrir dans un navigateur) représente visuellement
l'ensemble de ces composants et leurs interactions.

---

## Vue d'ensemble

```
Développeur
    │
    ├── git push ──► GitHub ──► GitHub Actions ──► GitHub Pages
    │
    └── firebase deploy ──────────────────────────► Firebase Hosting
                                                          │
                                                  Web · PWA · APK Android
                                                          │
                                    ┌─────────────── Supabase ────────────────┐
                                    │  Auth  │  PostgreSQL  │  Edge Functions  │
                                    └────────────────────┬────────────────────┘
                                                         │
                          ┌──────────────────────────────┼──────────────────────┐
                          │                              │                      │
                     📧 EmailJS                    ✉️ Resend               🧠 Groq
                    Notifications               Invitations email         Assistant IA
                          │                              │
                         📬                             📬
                    Boîte mail                      Boîte mail
```
