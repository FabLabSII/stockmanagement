// Envoi des notifications FabStock par Supabase (et non plus par le navigateur), via EmailJS.
// Le navigateur ne transmet que des identifiants de membres : les adresses e-mail sont lues ici,
// avec la clé service_role, et ne sont donc jamais envoyées aux utilisateurs non Admin.
//
// Secrets (Supabase → Edge Functions → Secrets) :
//   EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, EMAILJS_PUBLIC_KEY, EMAILJS_PRIVATE_KEY
// EmailJS → Account → Security : cocher « Allow EmailJS API for non-browser applications ».
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
const APP_URL = 'https://fablabsii.web.app'
const MAIL_FROM_NAME = 'FabStock SII Lycée Brassens'  // nom d'expéditeur de tous les mails EmailJS
const SUPERADMINS = ['amir.farid.feiz@gmail.com']
const MAX_RECIPIENTS = 100
const EMAILJS_URL = Deno.env.get('EMAILJS_API_URL') ?? 'https://api.emailjs.com/api/v1.0/email/send'

interface Member { id: string; name: string; email?: string; role?: string }

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

const text = (v: unknown, max: number) => (typeof v === 'string' ? v : '').slice(0, max)

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Méthode non autorisée' }, 405)

  const cfg = {
    service_id: Deno.env.get('EMAILJS_SERVICE_ID') ?? '',
    template_id: Deno.env.get('EMAILJS_TEMPLATE_ID') ?? '',
    user_id: Deno.env.get('EMAILJS_PUBLIC_KEY') ?? '',
    accessToken: Deno.env.get('EMAILJS_PRIVATE_KEY') ?? '',
  }
  if (!cfg.service_id || !cfg.template_id || !cfg.user_id || !cfg.accessToken) {
    return json({ error: 'EmailJS non configuré (secrets EMAILJS_* manquants)' }, 500)
  }

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

  // 1. L'appelant doit être connecté et membre de l'équipe
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  const { data: auth } = await admin.auth.getUser(token)
  const callerEmail = auth?.user?.email?.toLowerCase()
  if (!callerEmail) return json({ error: 'Connexion requise' }, 401)

  const { data: rows, error: teamError } = await admin.from('team').select('data')
  if (teamError) return json({ error: `Lecture de l'équipe impossible : ${teamError.message}` }, 500)
  const team = (rows ?? []).map((r: { data: Member }) => r.data)
  const isMember = SUPERADMINS.includes(callerEmail) || team.some(m => m.email?.toLowerCase() === callerEmail)
  if (!isMember) return json({ error: 'Réservé aux membres de l\'équipe' }, 403)

  // 2. Contenu et destinataires (identifiants de membres uniquement)
  let body: Record<string, unknown>
  try { body = await req.json() } catch { return json({ error: 'Requête invalide' }, 400) }
  const ids = Array.isArray(body.recipientIds) ? [...new Set(body.recipientIds.map(String))] : []
  if (ids.length > MAX_RECIPIENTS) return json({ error: `${MAX_RECIPIENTS} destinataires maximum` }, 400)
  const subject = text(body.subject, 200)
  if (!subject) return json({ error: 'Objet manquant' }, 400)
  const message = text(body.message, 4000)
  const details = text(body.details, 8000)

  const recipients = ids.map(id => team.find(m => m.id === id)).filter((m): m is Member => !!m)
  const withEmail = recipients.filter(m => m.email?.includes('@'))

  // 3. Envoi via l'API EmailJS (même modèle de mail que FabStock)
  const results = await Promise.allSettled(withEmail.map(async m => {
    const res = await fetch(EMAILJS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...cfg,
        template_params: {
          to_name: m.name, to_email: m.email, subject, message, details,
          app_url: APP_URL, from_name: MAIL_FROM_NAME,
        },
      }),
    })
    if (!res.ok) throw new Error(`EmailJS ${res.status} : ${(await res.text()).slice(0, 200)}`)
  }))

  const sent = withEmail.filter((_, i) => results[i].status === 'fulfilled').map(m => m.name)
  const errors = results.flatMap(r => r.status === 'rejected' ? [String(r.reason?.message ?? r.reason)] : [])
  if (errors.length) console.error('send-notification :', errors.join(' | '))
  return json({
    sent,
    failed: recipients.map(m => m.name).filter(n => !sent.includes(n)),
    unknown: ids.length - recipients.length,
    error: errors[0],
  })
})
