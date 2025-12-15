# FabStock Manager

Application de gestion de stock et de parc machines pour FabLab, développée avec React, Tailwind CSS, Supabase et Google Gemini AI.

## Fonctionnalités Principales

- **📦 Gestion d'Inventaire** : Suivi des consommables (PLA, électronique, bois...) avec historique des mouvements.
- **🖨️ Parc Machines** : Suivi de l'état des imprimantes 3D, CNC, découpeuses laser (Opérationnel, En panne, etc.).
- **🔧 Maintenance** : Système de tickets pour gérer les réparations et l'entretien préventif.
- **👥 Équipe** : Gestion des droits d'accès (Admin/Membre) et invitations par email.
- **🤖 Assistant IA** : Chatbot intégré (Gemini) pour aider à localiser le matériel ou suggérer des projets.

## Stack Technique

- **Frontend** : React 18, Tailwind CSS, Lucide Icons, Recharts.
- **Backend** : Supabase (Auth & Database).
- **IA** : Google Gemini API (Analyse d'image et Chat).

## Installation

1. Cloner le dépôt :
   ```bash
   git clone https://github.com/FabLabSII/stockmanagement.git
   ```

2. Installer les dépendances :
   ```bash
   npm install
   ```

3. Lancer le projet :
   ```bash
   npm start
   ```

## Configuration

L'application nécessite une connexion à un projet Supabase. Lors du premier lancement, vous serez invité à entrer l'URL et la clé publique de votre projet.
