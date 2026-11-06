-- FabStock SII — vignette et objets de la pièce imprimée.
-- Le pont lit le fichier .3mf de l'impression dès son démarrage : vignette du plateau dessinée par
-- Bambu Studio, liste des objets, titre du projet, durée et masse prévues par le trancheur.
--   printer_status.job_meta : impression en cours (ou dernière imprimée), affichée en direct
--   print_jobs.job_meta     : la même chose, conservée dans l'archive
--   stockage privé « print-thumbnails » : vignettes PNG, écrites par le pont seul (clé service_role),
--   lisibles par les utilisateurs connectés ; une vignette n'est effaçable qu'une fois plus référencée
--   (impression annulée supprimée de l'archive).
-- Écrit par le pont seulement : job_meta ne fait pas partie des colonnes modifiables depuis FabStock.
-- Relançable sans risque.

alter table public.printer_status add column if not exists job_meta jsonb;
alter table public.print_jobs add column if not exists job_meta jsonb;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('print-thumbnails', 'print-thumbnails', false, 2097152, array['image/png'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
                               allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "print-thumbnails lecture" on storage.objects;
create policy "print-thumbnails lecture" on storage.objects for select to authenticated
  using (bucket_id = 'print-thumbnails');

drop policy if exists "print-thumbnails suppression" on storage.objects;
create policy "print-thumbnails suppression" on storage.objects for delete to authenticated
  using (bucket_id = 'print-thumbnails'
         and not exists (select 1 from public.print_jobs j where j.job_meta ->> 'thumb' = objects.name)
         and not exists (select 1 from public.printer_status s where s.job_meta ->> 'thumb' = objects.name));
