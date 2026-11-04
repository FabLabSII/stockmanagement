-- FabStock SII — codes d'accès des imprimantes Bambu, saisis par les Admin dans FabStock.
-- Quand quelqu'un régénère le code sur l'écran d'une imprimante, un Admin saisit le nouveau code
-- dans FabStock (Machines) ; le pont Raspberry le lit et se reconnecte seul, sans SSH.
--
--   personne ne peut relire un code depuis FabStock (aucun droit de lecture pour les utilisateurs) ;
--   seuls les Admin peuvent en enregistrer un, via la fonction set_printer_access_code() ;
--   le pont lit la table avec la clé service_role.
-- Nécessite la migration 20261104140000_team_emails_private.sql (fonction fabstock_is_admin). Relançable.

create table if not exists public.printer_access_codes (
  serial      text primary key,
  access_code text not null check (access_code ~ '^[A-Za-z0-9]{8}$'),
  updated_by  text,
  updated_at  timestamptz not null default now()
);

alter table public.printer_access_codes enable row level security;
revoke all on public.printer_access_codes from anon, authenticated;
-- Aucune politique : sans la clé service_role, la table est illisible et non modifiable directement

create or replace function public.set_printer_access_code(p_serial text, p_code text) returns timestamptz
language plpgsql security definer
set search_path = public
as $$
declare
  who text;
  stamp timestamptz := now();
begin
  if not public.fabstock_is_admin() then
    raise exception 'Réservé aux Admin' using errcode = '42501';
  end if;
  p_code := trim(coalesce(p_code, ''));   -- casse conservée : le code est sensible à la casse
  if p_code !~ '^[A-Za-z0-9]{8}$' then
    raise exception 'Le code d''accès comporte 8 caractères (lettres et chiffres)' using errcode = '22023';
  end if;
  if not exists (select 1 from public.printer_status where serial = p_serial) then
    raise exception 'Imprimante inconnue du pont FabLab' using errcode = '22023';
  end if;
  select coalesce(t.data ->> 'name', public.fabstock_current_email()) into who
    from public.team t where lower(t.data ->> 'email') = public.fabstock_current_email() limit 1;
  insert into public.printer_access_codes (serial, access_code, updated_by, updated_at)
  values (p_serial, p_code, coalesce(who, public.fabstock_current_email()), stamp)
  on conflict (serial) do update
    set access_code = excluded.access_code, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  return stamp;
end $$;

revoke all on function public.set_printer_access_code(text, text) from public, anon;
grant execute on function public.set_printer_access_code(text, text) to authenticated;
