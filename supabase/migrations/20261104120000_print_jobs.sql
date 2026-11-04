-- FabStock SII — nom de la pièce imprimée (statut live) et archive des impressions.
-- Écrit par le pont Raspberry (clé service_role, qui contourne la RLS) ; lu et complété par FabStock
-- (projet, classe, photos…). Seules les impressions annulées peuvent être supprimées.
-- Relançable sans risque.

-- 1. Statut live : nom de la pièce en cours d'impression
alter table public.printer_status add column if not exists job_name text;

-- 2. Archive : une ligne par impression terminée, échouée ou annulée
create table if not exists public.print_jobs (
  id              bigint generated always as identity primary key,
  printer_serial  text        not null,
  printer_name    text        not null,
  job_name        text,
  result          text        not null check (result in ('finished', 'failed', 'cancelled')),
  started_at      timestamptz,
  ended_at        timestamptz not null,
  error_code      text,
  reservation_id  text,       -- id de la réservation FabStock pendant laquelle la pièce a été imprimée
  reserved_by     text,
  created_at      timestamptz not null default now()
);

-- Lectures : impressions d'une réservation, et historique le plus récent d'abord
create index if not exists print_jobs_reservation_id_idx on public.print_jobs (reservation_id) where reservation_id is not null;
create index if not exists print_jobs_ended_at_idx on public.print_jobs (ended_at desc);

-- 3. Informations ajoutées depuis FabStock (le pont ne les touche jamais)
alter table public.print_jobs add column if not exists launched_by  text;          -- qui a lancé l'impression (utile hors réservation)
alter table public.print_jobs add column if not exists project      text;          -- projet pédagogique
alter table public.print_jobs add column if not exists class_name   text;          -- classe
alter table public.print_jobs add column if not exists makers       text;          -- élèves / auteurs
alter table public.print_jobs add column if not exists material     text;          -- matière et couleur
alter table public.print_jobs add column if not exists filament_g   numeric(8,1) check (filament_g is null or filament_g >= 0);
alter table public.print_jobs add column if not exists notes        text;          -- remarques, réglages, défauts
alter table public.print_jobs add column if not exists photos       text[] not null default '{}';  -- chemins dans le stockage print-photos
alter table public.print_jobs add column if not exists annotated_by text;
alter table public.print_jobs add column if not exists annotated_at timestamptz;
-- Transfert du mail de fin par un Admin : à qui, par qui, quand
alter table public.print_jobs add column if not exists shared_with  text[] not null default '{}';
alter table public.print_jobs add column if not exists shared_by    text;
alter table public.print_jobs add column if not exists shared_at    timestamptz;
create index if not exists print_jobs_project_idx on public.print_jobs (project) where project is not null;

-- Sécurité (le pont utilise la clé service_role, non concernée)
--   lecture : utilisateurs connectés
--   modification : uniquement les informations ajoutées ci-dessus, jamais le résultat ni les dates
--   suppression : uniquement les impressions annulées
alter table public.print_jobs enable row level security;
revoke all on public.print_jobs from anon;
revoke insert, update, delete, truncate on public.print_jobs from authenticated;
grant select on public.print_jobs to authenticated;
grant update (launched_by, project, class_name, makers, material, filament_g, notes, photos, annotated_by, annotated_at,
              shared_with, shared_by, shared_at)
  on public.print_jobs to authenticated;
grant delete on public.print_jobs to authenticated;

drop policy if exists "lecture authentifiée" on public.print_jobs;
create policy "lecture authentifiée" on public.print_jobs for select to authenticated using (true);
drop policy if exists "compléter les informations" on public.print_jobs;
create policy "compléter les informations" on public.print_jobs for update to authenticated using (true) with check (true);
drop policy if exists "supprimer les annulées" on public.print_jobs;
create policy "supprimer les annulées" on public.print_jobs for delete to authenticated using (result = 'cancelled');

-- 4. Photos des impressions : espace de stockage privé « print-photos » (JPEG/PNG/WebP, 5 Mo max)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('print-photos', 'print-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
                               allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "print-photos lecture" on storage.objects;
create policy "print-photos lecture" on storage.objects for select to authenticated using (bucket_id = 'print-photos');
drop policy if exists "print-photos ajout" on storage.objects;
create policy "print-photos ajout" on storage.objects for insert to authenticated with check (bucket_id = 'print-photos');
drop policy if exists "print-photos suppression" on storage.objects;
create policy "print-photos suppression" on storage.objects for delete to authenticated using (bucket_id = 'print-photos');

-- Mise à jour en direct dans FabStock
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'print_jobs') then
    alter publication supabase_realtime add table public.print_jobs;
  end if;
end $$;
