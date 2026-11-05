// Surveillance du pont FabLab (Raspberry Pi), appelée toutes les 5 minutes par pg_cron.
// Le pont réécrit chaque ligne de `printer_status` au moins toutes les 60 s : si la plus récente
// date de plus de MONITOR_STALE_MIN minutes (10 par défaut), le pont est considéré hors ligne.
//
//   panne détectée     → un mail aux Admin « Pont FabLab hors ligne » (une seule fois par panne) ;
//   retour des données → un mail aux Admin « Pont FabLab de nouveau en ligne ».
//
// L'état est conservé dans la table `bridge_monitor` ; le passage d'un état à l'autre est
// « réclamé » par une mise à jour conditionnelle, donc des appels répétés ou simultanés
// n'envoient jamais deux fois le même mail. La fonction ne prend aucun paramètre et ne
// renvoie aucune adresse : elle peut être déployée sans vérification du JWT.
//
// Secrets (déjà présents pour send-notification) :
//   EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, EMAILJS_PUBLIC_KEY, EMAILJS_PRIVATE_KEY
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4'

const APP_URL = 'https://fablabsii.web.app'
const MAIL_FROM_NAME = 'FabStock SII Lycée Brassens'
const STALE_MIN = Number(Deno.env.get('MONITOR_STALE_MIN') ?? '10') || 10
const EMAILJS_URL = Deno.env.get('EMAILJS_API_URL') ?? 'https://api.emailjs.com/api/v1.0/email/send'

interface Member { id: string; name: string; email?: string; role?: string }

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const fmt = (iso: string) => new Date(iso).toLocaleString('fr-FR', {
  timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
})

export const duration = (ms: number) => {
  const min = Math.max(1, Math.round(ms / 60000))
  const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60
  return [d && `${d} j`, h && `${h} h`, m && `${m} min`].filter(Boolean).join(' ')
}

Deno.serve(async () => {
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const now = Date.now()

  // 1. Dernier signe de vie du pont
  const { data: last, error: statusError } = await admin.from('printer_status')
    .select('updated_at').order('updated_at', { ascending: false }).limit(1).maybeSingle()
  if (statusError) return json({ error: `printer_status : ${statusError.message}` }, 500)
  if (!last) return json({ state: 'aucune imprimante' })
  const lastSeen = last.updated_at as string
  const stale = now - new Date(lastSeen).getTime() > STALE_MIN * 60000

  // 2. Changement d'état ? (mise à jour conditionnelle = un seul appel gagne)
  await admin.from('bridge_monitor').upsert({ id: 1 }, { onConflict: 'id', ignoreDuplicates: true })
  const { data: claimed, error: claimError } = await admin.from('bridge_monitor')
    .update(stale
      ? { offline: true, offline_since: lastSeen, changed_at: new Date(now).toISOString() }
      : { offline: false, changed_at: new Date(now).toISOString() })
    .eq('id', 1).eq('offline', !stale)
    .select('offline_since')
  if (claimError) return json({ error: `bridge_monitor : ${claimError.message}` }, 500)
  if (!claimed?.length) return json({ state: stale ? 'hors ligne (déjà signalé)' : 'en ligne', lastSeen })

  // 3. Mail aux Admin
  const mail = stale
    ? {
        subject: '⚠️ Pont FabLab hors ligne',
        message: `Le pont FabLab (Raspberry Pi) ne donne plus de nouvelles depuis le ${fmt(lastSeen)}.`,
        details: [
          'Tant qu\'il est hors ligne : pas de statut en direct des imprimantes, pas de mail de fin d\'impression, pas d\'archive.',
          'À vérifier sur place : alimentation du Raspberry Pi, câble réseau / Wi-Fi, accès Internet du FabLab.',
          'Un mail vous sera envoyé dès son retour.',
        ].join('\n'),
      }
    : {
        subject: '✅ Pont FabLab de nouveau en ligne',
        message: `Le pont FabLab (Raspberry Pi) est de nouveau en ligne (dernière donnée : ${fmt(lastSeen)}).`,
        details: (() => {
          const since = claimed[0].offline_since as string | null
          return since ? `Interruption d'environ ${duration(new Date(lastSeen).getTime() - new Date(since).getTime())}, depuis le ${fmt(since)}.\nLes impressions terminées pendant la coupure n'ont pas été archivées.` : ''
        })(),
      }

  const cfg = {
    service_id: Deno.env.get('EMAILJS_SERVICE_ID') ?? '',
    template_id: Deno.env.get('EMAILJS_TEMPLATE_ID') ?? '',
    user_id: Deno.env.get('EMAILJS_PUBLIC_KEY') ?? '',
    accessToken: Deno.env.get('EMAILJS_PRIVATE_KEY') ?? '',
  }
  const { data: rows, error: teamError } = await admin.from('team').select('data')
  if (teamError) return json({ error: `team : ${teamError.message}` }, 500)
  const admins = (rows ?? []).map((r: { data: Member }) => r.data)
    .filter(m => m.role === 'Admin' && m.email?.includes('@'))

  const results = await Promise.allSettled(admins.map(async m => {
    const res = await fetch(EMAILJS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...cfg,
        template_params: { to_name: m.name, to_email: m.email, ...mail, app_url: APP_URL, from_name: MAIL_FROM_NAME },
      }),
    })
    if (!res.ok) throw new Error(`EmailJS ${res.status} : ${(await res.text()).slice(0, 200)}`)
  }))
  const errors = results.flatMap(r => r.status === 'rejected' ? [String(r.reason?.message ?? r.reason)] : [])
  if (errors.length) console.error('bridge-monitor :', errors.join(' | '))
  const sent = results.filter(r => r.status === 'fulfilled').length
  if (admins.length && !sent) {
    // Aucun mail parti : on revient à l'état précédent pour réessayer au prochain passage (5 min)
    await admin.from('bridge_monitor').update({ offline: !stale }).eq('id', 1).eq('offline', stale)
  }
  console.log(`bridge-monitor : ${mail.subject} — ${sent}/${admins.length} mail(s)`)
  return json({ state: stale ? 'hors ligne' : 'en ligne', lastSeen, sent, failed: admins.length - sent, error: errors[0] })
})
