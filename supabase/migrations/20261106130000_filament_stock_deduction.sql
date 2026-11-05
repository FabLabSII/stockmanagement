-- FabStock SII — déduction du filament consommé (étape 2).
-- Dans la fiche d'une impression archivée, un membre autorisé à gérer le stock valide d'un clic
-- la déduction proposée (bobine + grammes). L'inventaire est modifié par FabStock ; la déduction est
-- notée ici, ce qui empêche de déduire deux fois la même impression et permet de l'annuler.
--   print_jobs.stock_deduction : {by, at, lines: [{item_id, item_name, grams, slot, uuid, linked, before, after}]}
--   seuls les Admin et les membres « gestion du stock » peuvent la poser ou l'annuler (trigger).
-- Nécessite la migration 20261104140000_team_emails_private.sql (fabstock_current_email). Relançable.

alter table public.print_jobs add column if not exists stock_deduction jsonb;
grant update (stock_deduction) on public.print_jobs to authenticated;

-- L'utilisateur connecté peut-il gérer le stock ? (Admin, ou case « gestion du stock » cochée)
create or replace function public.fabstock_can_manage_stock() returns boolean
language sql stable security definer
set search_path = public
as $$
  select public.fabstock_current_email() <> '' and (
    public.fabstock_current_email() = 'amir.farid.feiz@gmail.com'
    or exists (select 1 from public.team t
               where lower(t.data ->> 'email') = public.fabstock_current_email()
                 and (t.data ->> 'role' = 'Admin' or t.data ->> 'canManageStock' = 'true')))
$$;
revoke all on function public.fabstock_can_manage_stock() from public, anon;
grant execute on function public.fabstock_can_manage_stock() to authenticated;

create or replace function public.protect_stock_deduction() returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  -- Sans utilisateur (pont en service_role, SQL Editor) : autorisé
  if public.fabstock_current_email() = '' then
    return new;
  end if;
  if not public.fabstock_can_manage_stock() then
    raise exception 'Réservé aux membres qui gèrent le stock' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists protect_stock_deduction on public.print_jobs;
create trigger protect_stock_deduction
  before update of stock_deduction on public.print_jobs
  for each row when (old.stock_deduction is distinct from new.stock_deduction)
  execute function public.protect_stock_deduction();
