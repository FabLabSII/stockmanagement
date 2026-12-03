-- FabStock SII — compte dédié du pont Raspberry Pi, à droits limités (à la place de la clé service_role).
-- Le pare-feu du lycée déchiffre le HTTPS du Pi : il ne doit voir passer qu'un compte limité au strict
-- nécessaire du pont :
--   statut des imprimantes (écrire), archive des impressions (ajouter), vignettes et photos (déposer),
--   commandes de pilotage (lire et clore), codes d'accès des imprimantes (lire),
--   équipe, machines, réservations (lire : destinataires des mails, réservation en cours) ;
-- et rien d'autre : ni inventaire, ni prêts, ni maintenance, ni journal, ni suppression, ni autre stockage.
--
-- Le compte est un utilisateur Supabase ordinaire (Authentication → Add user), marqué « pont » par
-- fabstock_mark_bridge('adresse') : la marque est dans app_metadata, que l'utilisateur ne peut pas modifier.
-- À lancer avant de passer le Pi sur ce compte. Relançable sans risque.
-- Nécessite les migrations précédentes (team_emails_private, printer_access_codes, printer_commands,
-- print_jobs, print_thumbnails).

-- 1. Reconnaître le compte du pont ───────────────────────────────────────────────────────────────

create or replace function public.fabstock_is_bridge() returns boolean
language sql stable
set search_path = public
as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb
                  -> 'app_metadata' ->> 'fabstock_bridge', '') = 'true'
$$;

-- Marque le compte (à lancer dans le SQL Editor après l'avoir créé) : select public.fabstock_mark_bridge('…');
create or replace function public.fabstock_mark_bridge(p_email text) returns text
language plpgsql security definer
set search_path = public, auth
as $$
declare n int;
begin
  update auth.users
     set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"fabstock_bridge": true}'::jsonb
   where lower(email) = lower(trim(p_email));
  get diagnostics n = row_count;
  if n = 0 then
    raise exception 'Aucun compte « % » : le créer d''abord (Authentication → Add user)', p_email;
  end if;
  return format('Compte du pont : %s', lower(trim(p_email)));
end $$;
revoke all on function public.fabstock_mark_bridge(text) from public, anon, authenticated;

-- 2. Ce que le pont peut faire ───────────────────────────────────────────────────────────────────

-- Statut des imprimantes : ajout et mise à jour (upsert sur le numéro de série)
drop policy if exists "pont : ajouter le statut" on public.printer_status;
create policy "pont : ajouter le statut" on public.printer_status for insert to authenticated
  with check ((select public.fabstock_is_bridge()));
drop policy if exists "pont : mettre à jour le statut" on public.printer_status;
create policy "pont : mettre à jour le statut" on public.printer_status for update to authenticated
  using ((select public.fabstock_is_bridge())) with check ((select public.fabstock_is_bridge()));

-- Archive des impressions : ajout seulement (le droit d'ajout n'est utilisable que par le pont, via la règle)
grant insert on public.print_jobs to authenticated;
drop policy if exists "pont : archiver les impressions" on public.print_jobs;
create policy "pont : archiver les impressions" on public.print_jobs for insert to authenticated
  with check ((select public.fabstock_is_bridge()));

-- Commandes de pilotage : lire celles en attente, puis noter le résultat
grant update (status, error, done_at) on public.printer_commands to authenticated;
drop policy if exists "pont : lire les commandes" on public.printer_commands;
create policy "pont : lire les commandes" on public.printer_commands for select to authenticated
  using ((select public.fabstock_is_bridge()));
drop policy if exists "pont : clore les commandes" on public.printer_commands;
create policy "pont : clore les commandes" on public.printer_commands for update to authenticated
  using ((select public.fabstock_is_bridge())) with check ((select public.fabstock_is_bridge()));

-- Codes d'accès des imprimantes saisis dans FabStock : lecture
grant select on public.printer_access_codes to authenticated;
drop policy if exists "pont : lire les codes d'accès" on public.printer_access_codes;
create policy "pont : lire les codes d'accès" on public.printer_access_codes for select to authenticated
  using ((select public.fabstock_is_bridge()));

-- Équipe, machines, réservations : lecture (règles explicites, au cas où les règles générales changeraient)
drop policy if exists "pont : lire l'équipe" on public.team;
create policy "pont : lire l'équipe" on public.team for select to authenticated
  using ((select public.fabstock_is_bridge()));
drop policy if exists "pont : lire les machines" on public.machines;
create policy "pont : lire les machines" on public.machines for select to authenticated
  using ((select public.fabstock_is_bridge()));
drop policy if exists "pont : lire les réservations" on public.reservations;
create policy "pont : lire les réservations" on public.reservations for select to authenticated
  using ((select public.fabstock_is_bridge()));

-- Vignettes (print-thumbnails) et photos de la caméra (print-photos/camera/…) : dépôt et remplacement
drop policy if exists "print-thumbnails pont ajout" on storage.objects;
create policy "print-thumbnails pont ajout" on storage.objects for insert to authenticated
  with check (bucket_id = 'print-thumbnails' and (select public.fabstock_is_bridge()));
drop policy if exists "print-thumbnails pont remplacement" on storage.objects;
create policy "print-thumbnails pont remplacement" on storage.objects for update to authenticated
  using (bucket_id = 'print-thumbnails' and (select public.fabstock_is_bridge()))
  with check (bucket_id = 'print-thumbnails' and (select public.fabstock_is_bridge()));
drop policy if exists "print-photos pont remplacement" on storage.objects;
create policy "print-photos pont remplacement" on storage.objects for update to authenticated
  using (bucket_id = 'print-photos' and name like 'camera/%' and (select public.fabstock_is_bridge()))
  with check (bucket_id = 'print-photos' and name like 'camera/%' and (select public.fabstock_is_bridge()));

-- 3. Ce que le pont ne peut pas faire (règles restrictives : elles s'ajoutent à toutes les autres) ─

do $$
declare
  t text;
  cmd text;
  label text;
  -- Tables interdites au pont, en lecture comme en écriture
  forbidden text[] := array['inventory', 'loans', 'maintenance', 'stock_audit'];
  -- Pour chaque table que le pont utilise : les opérations qui lui restent interdites
  denied jsonb := '{
    "team":                 ["insert", "update", "delete"],
    "machines":             ["insert", "update", "delete"],
    "reservations":         ["insert", "update", "delete"],
    "printer_access_codes": ["insert", "update", "delete"],
    "printer_commands":     ["insert", "delete"],
    "printer_status":       ["delete"],
    "print_jobs":           ["update", "delete"]
  }';
begin
  foreach t in array forbidden loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists %I on public.%I', 'pont : interdit', t);
      execute format('create policy %I on public.%I as restrictive for all to authenticated '
                     'using (not (select public.fabstock_is_bridge())) '
                     'with check (not (select public.fabstock_is_bridge()))', 'pont : interdit', t);
    end if;
  end loop;
  for t in select jsonb_object_keys(denied) loop
    continue when to_regclass('public.' || t) is null;
    for cmd in select jsonb_array_elements_text(denied -> t) loop
      label := 'pont : ' || case cmd when 'insert' then 'pas d''ajout' when 'update' then 'pas de modification'
                                     else 'pas de suppression' end;
      execute format('drop policy if exists %I on public.%I', label, t);
      if cmd = 'insert' then
        execute format('create policy %I on public.%I as restrictive for insert to authenticated '
                       'with check (not (select public.fabstock_is_bridge()))', label, t);
      else
        execute format('create policy %I on public.%I as restrictive for %s to authenticated '
                       'using (not (select public.fabstock_is_bridge()))', label, t, cmd);
      end if;
    end loop;
  end loop;
end $$;

-- Stockage : le pont reste dans les vignettes et les photos, et n'efface rien
drop policy if exists "pont : stockage limité" on storage.objects;
create policy "pont : stockage limité" on storage.objects as restrictive for all to authenticated
  using (not (select public.fabstock_is_bridge()) or bucket_id in ('print-thumbnails', 'print-photos'))
  with check (not (select public.fabstock_is_bridge()) or bucket_id in ('print-thumbnails', 'print-photos'));
drop policy if exists "pont : pas de suppression" on storage.objects;
create policy "pont : pas de suppression" on storage.objects as restrictive for delete to authenticated
  using (not (select public.fabstock_is_bridge()));
