-- FabStock SII — surveillance du pont FabLab (Raspberry Pi).
-- Toutes les 5 minutes, pg_cron appelle la fonction Edge `bridge-monitor`, qui envoie un mail
-- aux Admin quand le pont ne donne plus de nouvelles depuis 10 minutes, puis à son retour.
-- Fonctionne même Pi éteint : c'est Supabase qui surveille et qui envoie.
-- Prérequis : fonction déployée avec
--   npx supabase functions deploy bridge-monitor --no-verify-jwt --project-ref zroptqfkhmjljomhoebk
-- Relançable.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- État de la surveillance (une seule ligne) : évite d'envoyer deux fois le même mail
create table if not exists public.bridge_monitor (
  id            int primary key default 1 check (id = 1),
  offline       boolean not null default false,
  offline_since timestamptz,
  changed_at    timestamptz not null default now()
);
insert into public.bridge_monitor (id) values (1) on conflict (id) do nothing;

alter table public.bridge_monitor enable row level security;
revoke all on public.bridge_monitor from anon, authenticated;
-- Aucune politique : seule la fonction (clé service_role) lit et écrit cette table

-- Planification (remplace la précédente si la migration est relancée)
select cron.unschedule(jobid) from cron.job where jobname = 'fabstock-bridge-monitor';
select cron.schedule(
  'fabstock-bridge-monitor',
  '*/5 * * * *',
  $$ select net.http_post(
       url := 'https://zroptqfkhmjljomhoebk.supabase.co/functions/v1/bridge-monitor',
       headers := '{"Content-Type": "application/json"}'::jsonb,
       body := '{}'::jsonb,
       timeout_milliseconds := 30000
     ) $$
);
