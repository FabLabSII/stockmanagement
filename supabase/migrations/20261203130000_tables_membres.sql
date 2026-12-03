-- FabStock SII — inventaire, prêts, machines, maintenance et réservations réservés aux membres connectés.
-- Jusqu'ici, des règles « Public … » (FOR ALL TO public USING true) et tous les droits accordés au rôle
-- anon laissaient quiconque possède la clé publique du site (visible dans la page) lire, modifier ou
-- effacer ces tables sans se connecter — prêts compris (noms et classes des élèves).
-- Désormais : membres de l'équipe connectés seulement (adresse présente dans la table team, ou superadmin).
-- Qui peut modifier quoi reste géré par l'application, comme avant.
-- Le compte du pont garde ses lectures (machines, réservations : migration 20261203120000_bridge_account.sql).
-- Relançable sans risque.

create or replace function public.fabstock_is_member() returns boolean
language sql stable security definer
set search_path = public
as $$
  select public.fabstock_current_email() <> '' and (
    public.fabstock_current_email() = 'amir.farid.feiz@gmail.com'
    or exists (select 1 from public.team t where lower(t.data ->> 'email') = public.fabstock_current_email()))
$$;
revoke all on function public.fabstock_is_member() from public, anon;
grant execute on function public.fabstock_is_member() to authenticated;

do $$
declare
  t text;
  p record;
begin
  foreach t in array array['inventory', 'loans', 'machines', 'maintenance', 'reservations'] loop
    continue when to_regclass('public.' || t) is null;
    execute format('alter table public.%I enable row level security', t);
    -- Anciennes règles ouvertes à tous (rôle public : anonymes compris)
    for p in select policyname from pg_policies
              where schemaname = 'public' and tablename = t and roles @> array['public']::name[] loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;
    -- Plus aucun droit sans connexion ; pour les connectés, les seuls droits utiles (plus de TRUNCATE,
    -- qui échappe aux règles d'accès)
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', 'membres : accès', t);
    execute format('create policy %I on public.%I for all to authenticated '
                   'using ((select public.fabstock_is_member())) with check ((select public.fabstock_is_member()))',
                   'membres : accès', t);
  end loop;
end $$;

-- Statut des imprimantes : lu seulement une fois connecté ; aucun droit sans connexion
revoke all on public.printer_status from anon;
revoke truncate on public.printer_status from authenticated;
