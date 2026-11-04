-- FabStock SII — adresses e-mail de l'équipe réservées aux Admin.
-- À appliquer APRÈS avoir déployé la fonction send-notification (les mails ne partent plus du navigateur)
-- et la nouvelle version du site. Relançable sans risque.
--
--   lecture de la table team : Admin (tout), autres membres (leur propre ligne seulement)
--   annuaire team_directory() : toute l'équipe pour les membres connectés, SANS les adresses (sauf Admin / soi)
--   écriture (ajout, modification, suppression) : Admin uniquement
-- Le pont Raspberry et les fonctions Supabase utilisent la clé service_role : non concernés.

-- E-mail de l'utilisateur connecté (vide en SQL Editor ou sans connexion)
create or replace function public.fabstock_current_email() returns text
language sql stable
set search_path = public
as $$
  select lower(coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'email', ''))
$$;

-- L'utilisateur connecté est-il Admin FabStock ? (security definer : lit team sans repasser par la RLS)
create or replace function public.fabstock_is_admin() returns boolean
language sql stable security definer
set search_path = public
as $$
  select public.fabstock_current_email() <> '' and (
    public.fabstock_current_email() = 'amir.farid.feiz@gmail.com'
    or exists (select 1 from public.team t
               where lower(t.data ->> 'email') = public.fabstock_current_email() and t.data ->> 'role' = 'Admin'))
$$;

-- Annuaire de l'équipe pour l'application : adresses retirées pour les non-Admin (sauf la leur)
create or replace function public.team_directory() returns table (id text, data jsonb)
language sql stable security definer
set search_path = public
as $$
  select t.id,
         case when public.fabstock_is_admin() or lower(t.data ->> 'email') = public.fabstock_current_email()
              then t.data else t.data - 'email' end
    from public.team t
   where public.fabstock_current_email() <> ''
$$;

revoke all on function public.fabstock_is_admin() from public, anon;
revoke all on function public.team_directory() from public, anon;
grant execute on function public.fabstock_is_admin() to authenticated;
grant execute on function public.team_directory() to authenticated;

-- Remplacement de toutes les politiques existantes de team (« Public Team », « Auth Team »…)
alter table public.team enable row level security;
do $$
declare p record;
begin
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'team' loop
    execute format('drop policy %I on public.team', p.policyname);
  end loop;
end $$;

revoke all on public.team from anon;
create policy "team lecture admin ou soi" on public.team for select to authenticated
  using (public.fabstock_is_admin() or lower(data ->> 'email') = public.fabstock_current_email());
create policy "team ajout admin" on public.team for insert to authenticated
  with check (public.fabstock_is_admin());
create policy "team modification admin" on public.team for update to authenticated
  using (public.fabstock_is_admin()) with check (public.fabstock_is_admin());
create policy "team suppression admin" on public.team for delete to authenticated
  using (public.fabstock_is_admin());
