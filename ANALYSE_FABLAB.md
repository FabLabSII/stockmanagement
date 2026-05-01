# Analyse FabStock SII — Conformité pour un FabLab de Lycée

> Dernière mise à jour : 2026-05-01

---

## 1. Ce qu'une application de gestion de stock de FabLab lycée doit contenir

### Fonctions essentielles

| Domaine | Attendu |
|---|---|
| **Inventaire** | Références, quantités, seuils min, localisation, historique des mouvements, valeur estimée |
| **Alertes** | Stock faible, rupture, articles commandés |
| **Machines** | Catalogue, état opérationnel, localisation, fiche technique |
| **Maintenance** | Tickets (préventif/correctif), suivi, assignation |
| **Utilisateurs** | Rôles différenciés enseignant/élève, authentification |
| **Prêts/emprunts** | Suivi des outils sortis, par qui, pour combien de temps |
| **Réservation machines** | Planification d'utilisation des équipements |
| **Projets/classes** | Lier des consommables à un projet ou une classe |
| **Commandes** | Suivi des articles à réapprovisionner |
| **Export/rapports** | CSV pour les bilans budgétaires |
| **Notifications** | Alertes email automatiques selon les événements |

---

## 2. Évaluation de FabStock SII

### Conforme ✅ (état actuel après mises à jour)

- Inventaire complet (catégories, quantités, seuils, localisation, prix, historique)
- Alertes stock faible sur le dashboard
- Gestion du parc machines avec statuts (Opérationnel, Maintenance requise, En maintenance, Hors service)
- Tickets de maintenance (préventive, corrective, amélioration)
- Gestion d'équipe avec rôles (Admin / Membre / Stagiaire / **Élève**)
- Authentification sécurisée (Supabase Auth)
- Localisations adaptées au lycée : *Fablab Tle, Fablab 1ère, Fablab SI, Réserve*
- Assistant IA intégré (Groq — Llama 3.3 70B, free tier sans facturation)
- Dashboard enrichi avec 7 indicateurs cliquables + 3 graphiques interactifs (navigation directe vers chaque vue)
- **Module Prêts & Emprunts** — articles/matériaux, suivi complet avec alertes de retard
- **Module Réservations Machines** — créneaux équipements, avec détection de conflits
- **Module Bon de Commande** — liste auto des articles à réapprovisionner + export CSV + PDF
- **Export CSV** de l'inventaire filtré
- **Export PDF / Impression** — inventaire, bon de commande, prêts
- **QR Code** — génération par article + scanner caméra
- **Notifications email** automatiques par événement (EmailJS) + rappel J-1 prêt
- **Vue calendrier** réservations machines (mensuel, navigation, couleurs par machine)
- **Suivi projet** — tag projet/motif sur chaque mouvement de stock, visible dans l'historique
- **Photos machines** — ajout/modification de photo (plaque signalétique ou vue d'ensemble)
- **Navigation sidebar organisée** en sections Articles / Équipements

---

## 3. Mises à jour réalisées — 2026-04-29

### 3.1 Rôle Élève
- Ajout de `'Élève'` dans le type `role` de `TeamMember`
- Droits : lecture seule (`canManageStock: false`)
- Sélecteur de rôle dans le formulaire d'ajout de membre (Admin / Membre / Stagiaire / Élève)

### 3.2 Suivi par Projet/Classe
- Champ optionnel `project?: string` ajouté à `StockHistoryEntry`
- Permet de lier un mouvement de stock à un projet pédagogique

### 3.3 Export CSV
- Bouton **CSV** dans l'onglet Inventaire
- Exporte les articles filtrés (recherche + catégorie actives)
- Colonnes : Nom, Catégorie, Description, Quantité, Seuil min, Prix unitaire, Valeur totale, Emplacement, Dernière MAJ

### 3.4 Module Bon de Commande (`OrderPanel.tsx`)
- Nouvel onglet **Commandes** dans la sidebar
- Liste tous les articles sous le seuil minimum
- Calcul automatique des quantités à commander et du coût estimé
- Export CSV du bon de commande

### 3.5 Module Prêts & Emprunts (`LoanPanel.tsx`)
- Nouvel onglet **Prêts & Emprunts**
- Sélecteur d'emprunteur parmi les membres de l'équipe (+ option "Autre" avec saisie libre)
- Filtres : Actifs / En retard / Tous
- Alertes visuelles pour les prêts dépassant la date de retour
- Persistance Supabase (table `loans`)

### 3.6 Module Réservations Machines (`ReservationPanel.tsx`)
- Nouvel onglet **Réservations**
- Sélecteur du réservant parmi les membres de l'équipe (+ option "Autre")
- Détection automatique des conflits de créneaux
- Statuts : Confirmée / En attente / Annulée / Terminée
- Filtres par machine et par statut
- Persistance Supabase (table `reservations`)

### 3.7 QR Code (`QRModal.tsx`)
- Bouton QR sur chaque article de l'inventaire
- Génération du QR code (bibliothèque `qrcode`)
- Téléchargement PNG pour impression et étiquetage
- Scanner caméra via `BarcodeDetector` API (Chrome/Edge)
- Recherche manuelle en fallback

### 3.8 Notifications email (`notificationService.ts`)
- Template unique EmailJS avec variables dynamiques (`template_fabstock_notify`)
- Envoi silencieux (pas de blocage en cas d'erreur)

| Événement | Destinataires |
|---|---|
| Réservation confirmée | Réservant |
| Réservation annulée | Réservant |
| Machine en maintenance | Admins + Membres + Stagiaires |
| Machine remise en service | Admins + Membres + Stagiaires |
| Ticket assigné | Membre assigné |
| Ticket clôturé | Admins |
| Stock faible | Admins |
| Stock reconstitué | Admins + Membres |
| Nouveau prêt | Emprunteur (si dans l'équipe) |
| Prêt en retard | Admins |

---

## 4. Tables Supabase requises

```sql
create table inventory     ( id text primary key, data jsonb not null );
create table team          ( id text primary key, data jsonb not null );
create table machines      ( id text primary key, data jsonb not null );
create table maintenance   ( id text primary key, data jsonb not null );
create table loans         ( id text primary key, data jsonb not null );
create table reservations  ( id text primary key, data jsonb not null );

-- RLS + politiques permissives (DEV)
alter table inventory    enable row level security;
alter table team         enable row level security;
alter table machines     enable row level security;
alter table maintenance  enable row level security;
alter table loans        enable row level security;
alter table reservations enable row level security;

create policy "Public Inv"          on inventory    for all using (true);
create policy "Public Team"         on team         for all using (true);
create policy "Public Mach"         on machines     for all using (true);
create policy "Public Maint"        on maintenance  for all using (true);
create policy "Public Loans"        on loans        for all using (true);
create policy "Public Reservations" on reservations for all using (true);
```

---

---

## 5. Mises à jour réalisées — 2026-04-30

### 5.1 Export PDF (`services/printService.ts`)
- Bouton **PDF** dans l'onglet Inventaire et dans les Prêts & Emprunts
- Bouton **Imprimer** dans le Bon de Commande (en plus du CSV)
- Ouvre une fenêtre navigateur optimisée pour l'impression avec CSS `@page`
- Titres, sous-titres, données tabulaires et pied de page "FabStock SII"
- Aucune dépendance externe (pas de jsPDF)

### 5.2 Rappel J-1 prêt
- Au login, l'app vérifie une fois par session si des prêts actifs sont à rendre le lendemain
- Envoi automatique d'un email `notifyLoanDueTomorrow` aux Admins via EmailJS
- Bannière visuelle orange dans l'onglet **Prêts & Emprunts** listant les articles concernés
- Implémenté côté client (déclenchement à l'ouverture de l'app, pas de job serveur)

### 5.3 Vue calendrier réservations
- Nouveau toggle **Liste / Calendrier** dans l'onglet Réservations
- Vue mensuelle : grille 7 colonnes (Lun → Dim), navigation mois par mois
- Chaque créneau affiché dans la cellule du jour correspondant (couleur par machine)
- Légende des machines avec codes couleur
- Les réservations multi-jours apparaissent sur chaque jour concerné

### 5.4 Suivi projet dans l'historique des stocks
- Au clic sur **+** ou **−** dans l'inventaire, une modale demande le projet/motif (optionnel)
- Le champ `project?: string` de `StockHistoryEntry` (déjà présent) est alimenté
- Le projet est affiché dans l'historique des mouvements avec un tag indigo
- Validation par Entrée / clic Confirmer / Échap pour annuler

---

## 6. Mises à jour réalisées — 2026-04-30 (suite)

### 6.1 Dashboard repensé
- **7 indicateurs cliquables** organisés en deux lignes :
  - Ligne 1 (Articles) : Références en stock, À réapprovisionner, Valeur estimée, Parc machines
  - Ligne 2 (Activité) : Prêts & Emprunts actifs (badge retard), Réservations à venir, Tickets maintenance ouverts
- Chaque carte navigue directement vers la vue correspondante
- Section conditionnelle **Prêts en retard** (visible uniquement s'il y en a)
- Bouton "Bon de commande →" dans les alertes de stock

### 6.2 Sidebar — organisation par domaine
- Nouvel ordre : Dashboard → Inventaire → Prêts & Emprunts → Commandes *(section Articles)* / Machines → Réservations → Maintenance *(section Équipements)* / Équipe → Assistant IA
- **Séparateurs de sections** visuels pour clarifier que :
  - *Prêts & Emprunts* concerne les **articles et matériaux**
  - *Réservations* concerne les **créneaux machines**

### 6.3 Photos machines
- Champ photo dans "Ajouter une machine" et "Modifier la machine"
- Redimensionnement automatique côté client (max 800 px, JPEG 75 %) — aucune dépendance externe
- Aperçu immédiat avant enregistrement + bouton de suppression
- Dans le parc machines : si photo → image pleine largeur avec statut en overlay ; sinon → icône colorée

### 6.4 Module Commandes — clarification
- Bannière explicative bleue affichée en haut du panneau
- Intitulé clarifié : *"Bon de commande automatique — articles dont la quantité passe sous le seuil minimum"*
- Icône machine remplacée par `Cpu` (plus générique que l'imprimante)

---

## 6bis. Mises à jour réalisées — 2026-04-30 (Dashboard graphiques)

### Camembert — toggle Références / Quantités
- Bouton **Références / Quantités** intégré au graphique
  - *Références* : nombre de types d'articles distincts par catégorie
  - *Quantités* : total des unités physiques par catégorie
- Tooltip dynamique adapté au mode sélectionné

### Nouveau graphique — Valeur du stock par catégorie
- Barres horizontales (Recharts `BarChart` en mode `layout="vertical"`)
- Affiche la valeur estimée en € par catégorie (quantité × prix unitaire)
- Couleurs identiques au camembert pour cohérence visuelle
- Message informatif si aucun prix n'est renseigné dans l'inventaire

### Nouveau graphique — Activité stock — 7 derniers jours
- Barres groupées **Ajouts** (vert) / **Retraits** (rouge) par jour
- Données calculées en temps réel depuis l'historique des mouvements de tous les articles
- Permet de visualiser les pics d'utilisation et les jours de réapprovisionnement
- Message informatif si aucun mouvement récent

---

## 7. Backlog restant

| Fonctionnalité | Priorité | Notes |
|---|---|---|
| **Restriction RLS par utilisateur** | Haute (prod) | Remplacer les politiques permissives par des politiques basées sur l'auth Supabase |

---

## 8. Mise en production — RLS Supabase

Remplacer les politiques permissives de développement par des politiques basées sur l'authentification avant toute mise en production réelle.

```sql
-- Supprimer les politiques permissives (DEV)
drop policy if exists "Public Inv"          on inventory;
drop policy if exists "Public Team"         on team;
drop policy if exists "Public Mach"         on machines;
drop policy if exists "Public Maint"        on maintenance;
drop policy if exists "Public Loans"        on loans;
drop policy if exists "Public Reservations" on reservations;

-- Politiques PROD : accès réservé aux utilisateurs authentifiés Supabase
create policy "Auth Inv"   on inventory    for all to authenticated using (true) with check (true);
create policy "Auth Team"  on team         for all to authenticated using (true) with check (true);
create policy "Auth Mach"  on machines     for all to authenticated using (true) with check (true);
create policy "Auth Maint" on maintenance  for all to authenticated using (true) with check (true);
create policy "Auth Loans" on loans        for all to authenticated using (true) with check (true);
create policy "Auth Res"   on reservations for all to authenticated using (true) with check (true);
```

> **Note :** Ces politiques autorisent tout utilisateur authentifié (ayant un compte Supabase Auth) à lire et écrire toutes les tables. Pour un contrôle plus fin (ex: un élève ne peut voir que ses propres prêts), il faudrait stocker l'`auth.uid()` dans le JSONB et filtrer par valeur.
