import { TeamMember } from '../types';

// Compte superadmin : toujours Admin, son rôle, son e-mail et ses droits ne peuvent être changés que par lui.
// Règle aussi imposée par la base (supabase/migrations/20261104130000_superadmin.sql) : garder les deux à jour.
export const SUPERADMIN_EMAILS = ['amir.farid.feiz@gmail.com'];

export const isSuperAdmin = (m?: { email?: string } | null) =>
  !!m?.email && SUPERADMIN_EMAILS.includes(m.email.trim().toLowerCase());

/** Un admin peut modifier ou supprimer ce membre (le superadmin n'est modifiable que par lui-même). */
export const canManageMember = (actor: TeamMember, target: TeamMember) =>
  actor.role === 'Admin' && (!isSuperAdmin(target) || isSuperAdmin(actor));

/** Empêche de donner l'e-mail du superadmin à un autre membre. */
export const isReservedEmail = (email: string, memberId?: string, members: TeamMember[] = []) =>
  isSuperAdmin({ email }) && members.some(m => isSuperAdmin(m) && m.id !== memberId);

/** Applique une modification d'équipe en préservant rôle, e-mail et droits du superadmin si l'auteur n'est pas lui. */
export const protectSuperAdmin = (before: TeamMember[], after: TeamMember[], actor: TeamMember): TeamMember[] => {
  if (isSuperAdmin(actor)) return after;
  const kept = before.filter(isSuperAdmin);
  return [
    ...after.map(m => {
      const old = kept.find(k => k.id === m.id);
      return old ? { ...m, role: old.role, email: old.email, canManageStock: old.canManageStock } : m;
    }),
    ...kept.filter(k => !after.some(m => m.id === k.id)), // suppression ignorée
  ];
};
