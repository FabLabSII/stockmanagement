-- FabStock SII — bobines et filament consommé (étape 1 : mesure).
--   printer_status.ams    : bobines chargées en direct (AMS + support externe), écrites par le pont :
--                           [{slot, type, brand, color, remain (%), uuid (RFID), weight (g), active}]
--   print_jobs.filaments  : bobines utilisées par chaque impression archivée et grammes consommés :
--                           [{slot, type, brand, color, uuid, weight, remain_start, remain_end,
--                             used_g, used_m, source ("fichier", "fichier (40 %)", "ams" ou null = à saisir)}]
-- Lecture : comme le reste des deux tables (membres connectés). Écriture : le pont (service_role) seulement.
-- Relançable.

alter table public.printer_status add column if not exists ams jsonb;
alter table public.print_jobs add column if not exists filaments jsonb;
