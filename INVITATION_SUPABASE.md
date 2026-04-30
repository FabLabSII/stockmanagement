# Système d'invitation et d'authentification — FabStock SII

> Dernière mise à jour : 2026-04-30

---

## Architecture email

| Flux | Mécanisme | Fournisseur |
|---|---|---|
| Invitation nouveau membre | `inviteUserByEmail` (admin API) | Supabase / Resend interne |
| Renvoi invitation (non confirmé) | Suppression + `inviteUserByEmail` | Supabase / Resend interne |
| Renvoi invitation (confirmé) | `generateLink({ type: 'recovery' })` → lien affiché à l'admin | Aucun SMTP requis |
| Mot de passe oublié | `generateLink({ type: 'recovery' })` → lien affiché à l'utilisateur | Aucun SMTP requis |
| Notifications (stock, machines, prêts) | EmailJS (`@emailjs/browser`) | EmailJS / SMTP Gmail |

> Le SMTP Gmail configuré dans Supabase (`Authentication → SMTP Settings`) est instable pour les emails de récupération. Tous les flux de réinitialisation contournent le SMTP via l'admin API Supabase.

---

## Edge Function `invite-user`

Fichier : `supabase/functions/invite-user/index.ts`

### Logique

```
POST /functions/v1/invite-user  { email, name, role, redirectTo }

1. inviteUserByEmail(email)
   ├─ Succès → email d'invitation envoyé → { type: 'invite' }
   └─ Erreur "already exists"
        └─ listUsers() → trouver l'utilisateur par email
             ├─ email_confirmed_at = null (jamais connecté)
             │    └─ deleteUser() + inviteUserByEmail() → email renvoyé → { type: 'invite' }
             └─ email_confirmed_at ≠ null (compte actif)
                  └─ generateLink({ type: 'recovery' }) → { type: 'recovery', action_link }
```

### Déploiement

```bash
npx supabase@latest functions deploy invite-user --project-ref zroptqfkhmjljomhoebk
```

Les secrets `SUPABASE_URL` et `SUPABASE_SERVICE_ROLE_KEY` sont injectés automatiquement.

---

## Flux d'invitation complet

```
Admin → onglet Équipe → "Habiliter & Inviter"
  └─ TeamList.sendInvite() → fetch POST /functions/v1/invite-user
       └─ email envoyé par Supabase (Resend interne)
            └─ Destinataire reçoit : "Accepter l'invitation"
                 └─ Clic → https://fablabsii.web.app#access_token=...&type=invite
                      └─ index.tsx (IIFE synchrone) lit le hash AVANT que
                         supabase-js l'efface → sessionStorage('awaitingPasswordSetup', 'invite')
                              └─ App.tsx : resolveUser() voit le flag → affiche LoginScreen
                                   └─ LoginScreen.exchangeToken() lit le flag sessionStorage
                                        → authMode = 'accept-invite'
                                             └─ Formulaire : "Choisir un mot de passe" (x2)
                                                  └─ updateUser({ password })
                                                       └─ sessionStorage flag effacé
                                                            └─ onAuthStateChange → connecté ✓
```

### Pourquoi l'IIFE dans `index.tsx` ?

`supabase-js v2` appelle `window.history.replaceState()` de façon **asynchrone dès la création du client** pour effacer le hash `#access_token=...&type=invite`. Tous les `useEffect` React s'exécutent après cette suppression.

L'IIFE dans `index.tsx` est **synchrone et s'exécute avant React**, garantissant que le type est capturé avant effacement :

```typescript
;(function earlyAuthCheck() {
  const hash   = new URLSearchParams(window.location.hash.substring(1));
  const search = new URLSearchParams(window.location.search);
  const type   = search.get('type') || hash.get('type');
  if (type === 'invite' || type === 'recovery') {
    sessionStorage.setItem('awaitingPasswordSetup', type);
  }
})();
```

---

## Flux de réinitialisation de mot de passe

```
LoginScreen → "Mot de passe oublié ?" → saisie email → "Envoyer le lien"
  └─ fetch POST /functions/v1/invite-user { email, redirectTo }
       └─ inviteUserByEmail → échec (utilisateur déjà confirmé)
            └─ generateLink({ type: 'recovery' }) → { action_link }
                 └─ Frontend : bouton "Réinitialiser mon mot de passe →"
                      └─ Clic → fablabsii.web.app#type=recovery
                           └─ index.tsx IIFE → sessionStorage('awaitingPasswordSetup', 'recovery')
                                └─ LoginScreen → authMode = 'update-password'
                                     └─ Formulaire : "Nouveau mot de passe" (x2)
                                          └─ updateUser({ password }) → connecté ✓
```

---

## Flux de renvoi (bouton ↺ dans l'onglet Équipe)

```
Admin → bouton ↺ sur un membre
  └─ TeamList.handleResend() → fetch POST /functions/v1/invite-user

Cas 1 — Utilisateur non confirmé (n'a jamais cliqué le lien d'origine)
  └─ deleteUser() + inviteUserByEmail() → nouvel email d'invitation envoyé ✓
     Message : "Lien d'accès envoyé à xxx@xxx.fr"

Cas 2 — Utilisateur confirmé (compte actif, a déjà un mot de passe)
  └─ generateLink({ type: 'recovery' }) → action_link retourné
     Affichage : champ avec lien + bouton "Copier"
     → L'admin copie le lien et le transmet manuellement
```

---

## Configuration Supabase requise

### URL de redirection autorisées

`Supabase Dashboard → Authentication → URL Configuration`

| Champ | Valeur |
|---|---|
| Site URL | `https://fablabsii.web.app` |
| Redirect URLs | `https://fablabsii.web.app` |
| Redirect URLs | `https://fablabsii.github.io/stockmanagement/` |

### Templates email

`Supabase Dashboard → Authentication → Email Templates`

- **Invite user** : contient `{{ .ConfirmationURL }}` — lien "Accepter l'invitation"
- **Reset Password** : non utilisé directement (flux contourné via Edge Function)

---

## Dépendances EmailJS (notifications uniquement)

EmailJS est conservé **uniquement** pour les notifications automatiques (stock faible, maintenance, prêts, réservations). Il n'intervient pas dans les flux d'authentification.

Variables requises (`.env` et secrets GitHub Actions) :
```
VITE_EMAILJS_SERVICE_ID=service_mgc0sb9
VITE_EMAILJS_TEMPLATE_ID=template_fabstock_notify
VITE_EMAILJS_PUBLIC_KEY=VTJa45hwHqbpC-3Uc
```

Template EmailJS attendu (variables utilisées) :
- `to_name`, `to_email`, `subject`, `message`, `details`, `app_url`, `from_name`
