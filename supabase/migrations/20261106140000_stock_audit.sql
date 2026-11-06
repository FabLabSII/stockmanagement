-- FabStock SII — journal des modifications du stock (lecture réservée au superadmin).
-- Chaque changement d'un article de l'inventaire qui touche à son stock est enregistré par la base
-- elle-même (trigger), quel que soit l'appareil ou l'utilisateur : quantité, bobines / unités entamées,
-- niveau (%), grammes restants, ajout et suppression d'article, avec l'auteur, l'heure et la ligne
-- d'historique associée (déduction d'impression, pesée, retrait…). Le superadmin peut ainsi revenir
-- sur une modification depuis FabStock (Inventaire → Journal).
--   personne ne peut écrire dans le journal (seul le trigger le fait) ni le modifier ;
--   seul le superadmin peut le lire.
-- Nécessite la migration 20261104140000_team_emails_private.sql (fabstock_current_email). Relançable.

create table if not exists public.stock_audit (
  id        bigint generated always as identity primary key,
  at        timestamptz not null default now(),
  actor     text,                 -- e-mail de l'utilisateur connecté ('' : SQL Editor ou service)
  item_id   text not null,
  item_name text,
  action    text not null check (action in ('insert', 'update', 'delete')),
  before    jsonb,                -- champs de stock avant
  after     jsonb,                -- champs de stock après
  entry     jsonb,                -- ligne d'historique ajoutée par ce changement (motif, projet, note)
  old_data  jsonb                 -- article complet supprimé (pour le restaurer)
);
create index if not exists stock_audit_at on public.stock_audit (at desc);
create index if not exists stock_audit_item on public.stock_audit (item_id, at desc);

alter table public.stock_audit enable row level security;
revoke all on public.stock_audit from anon, authenticated;
grant select on public.stock_audit to authenticated;

create or replace function public.fabstock_is_superadmin() returns boolean
language sql stable security definer
set search_path = public
as $$
  select public.fabstock_current_email() = 'amir.farid.feiz@gmail.com'
$$;
revoke all on function public.fabstock_is_superadmin() from public, anon;
grant execute on function public.fabstock_is_superadmin() to authenticated;

drop policy if exists "journal du stock : superadmin" on public.stock_audit;
create policy "journal du stock : superadmin" on public.stock_audit
  for select to authenticated using (public.fabstock_is_superadmin());

-- Champs de stock d'un article (JSON FabStock)
create or replace function public.fabstock_stock_fields(d jsonb) returns jsonb
language sql immutable
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'quantity', d -> 'quantity', 'openedQuantity', d -> 'openedQuantity', 'openedLevel', d -> 'openedLevel',
    'openedRemainingG', d -> 'openedRemainingG', 'isOpened', d -> 'isOpened', 'openedAt', d -> 'openedAt',
    'minQuantity', d -> 'minQuantity'))
$$;

create or replace function public.fabstock_history_len(d jsonb) returns int
language sql immutable
as $$
  select case when jsonb_typeof(d -> 'history') = 'array' then jsonb_array_length(d -> 'history') else 0 end
$$;

create or replace function public.log_stock_change() returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  who text := public.fabstock_current_email();
begin
  if tg_op = 'INSERT' then
    insert into public.stock_audit (actor, item_id, item_name, action, after, entry)
    values (who, new.id, new.data ->> 'name', 'insert', public.fabstock_stock_fields(new.data), new.data -> 'history' -> -1);
  elsif tg_op = 'UPDATE' then
    if public.fabstock_stock_fields(old.data) is distinct from public.fabstock_stock_fields(new.data)
       or public.fabstock_history_len(new.data) > public.fabstock_history_len(old.data) then
      insert into public.stock_audit (actor, item_id, item_name, action, before, after, entry)
      values (who, new.id, new.data ->> 'name', 'update',
              public.fabstock_stock_fields(old.data), public.fabstock_stock_fields(new.data),
              case when public.fabstock_history_len(new.data) > public.fabstock_history_len(old.data)
                   then new.data -> 'history' -> -1 end);
    end if;
  elsif tg_op = 'DELETE' then
    insert into public.stock_audit (actor, item_id, item_name, action, before, old_data)
    values (who, old.id, old.data ->> 'name', 'delete', public.fabstock_stock_fields(old.data), old.data);
  end if;
  return null;
end $$;

drop trigger if exists log_stock_change on public.inventory;
create trigger log_stock_change
  after insert or update or delete on public.inventory
  for each row execute function public.log_stock_change();
