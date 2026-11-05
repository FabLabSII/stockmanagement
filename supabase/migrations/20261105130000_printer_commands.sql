-- FabStock SII — pilotage des imprimantes Bambu depuis FabStock (Admin) :
-- pause, reprise, arrêt de l'impression, éclairage de la chambre.
--
--   FabStock ──▶ send_printer_command() ──▶ table printer_commands ──▶ pont Raspberry ──MQTT──▶ imprimante
--
--   seuls les Admin peuvent envoyer une commande (fonction send_printer_command) ;
--   personne ne peut écrire directement dans la table (historique fiable : qui, quoi, quand) ;
--   les Admin peuvent relire l'historique ; le pont lit et met à jour la table avec la clé service_role ;
--   une commande non prise en charge dans les 2 minutes (pont hors ligne) expire : elle ne sera
--   jamais exécutée plus tard par surprise.
-- Ajoute aussi printer_status.light (éclairage de la chambre : on / off, vide si l'imprimante n'en a pas).
-- Nécessite la migration 20261104140000_team_emails_private.sql (fonction fabstock_is_admin). Relançable.

alter table public.printer_status add column if not exists light text;

create table if not exists public.printer_commands (
  id           bigint generated always as identity primary key,
  serial       text not null,
  command      text not null check (command in ('pause', 'resume', 'stop', 'light_on', 'light_off')),
  requested_by text,
  requested_at timestamptz not null default now(),
  status       text not null default 'pending' check (status in ('pending', 'sent', 'done', 'failed', 'expired')),
  error        text,
  done_at      timestamptz
);
create index if not exists printer_commands_pending on public.printer_commands (requested_at) where status = 'pending';

alter table public.printer_commands enable row level security;
revoke all on public.printer_commands from anon, authenticated;
grant select on public.printer_commands to authenticated;

drop policy if exists "Admin : lire les commandes" on public.printer_commands;
create policy "Admin : lire les commandes" on public.printer_commands
  for select to authenticated using (public.fabstock_is_admin());

create or replace function public.send_printer_command(p_serial text, p_command text) returns bigint
language plpgsql security definer
set search_path = public
as $$
declare
  who text;
  new_id bigint;
begin
  if not public.fabstock_is_admin() then
    raise exception 'Réservé aux Admin' using errcode = '42501';
  end if;
  if p_command not in ('pause', 'resume', 'stop', 'light_on', 'light_off') then
    raise exception 'Commande inconnue' using errcode = '22023';
  end if;
  if not exists (select 1 from public.printer_status where serial = p_serial) then
    raise exception 'Imprimante inconnue du pont FabLab' using errcode = '22023';
  end if;
  -- Double clic : la même commande déjà en attente pour cette imprimante n'est pas répétée
  select id into new_id from public.printer_commands
   where serial = p_serial and command = p_command and status = 'pending'
     and requested_at > now() - interval '2 minutes'
   limit 1;
  if new_id is not null then
    return new_id;
  end if;
  select t.data ->> 'name' into who
    from public.team t where lower(t.data ->> 'email') = public.fabstock_current_email() limit 1;
  insert into public.printer_commands (serial, command, requested_by)
  values (p_serial, p_command, coalesce(who, public.fabstock_current_email()))
  returning id into new_id;
  return new_id;
end $$;

revoke all on function public.send_printer_command(text, text) from public, anon;
grant execute on function public.send_printer_command(text, text) to authenticated;
