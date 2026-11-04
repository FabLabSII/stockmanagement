import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPERADMINS = ['amir.farid.feiz@gmail.com']

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    )

    // Réservé aux Admin FabStock connectés (la fonction peut supprimer et réinviter un compte)
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
    const { data: auth } = await supabaseAdmin.auth.getUser(token)
    const callerEmail = auth?.user?.email?.toLowerCase()
    if (!callerEmail) {
      return new Response(JSON.stringify({ error: 'Connexion requise' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401,
      })
    }
    const { data: rows } = await supabaseAdmin.from('team').select('data')
    const isAdmin = SUPERADMINS.includes(callerEmail) || (rows ?? []).some((r: any) =>
      r.data?.email?.toLowerCase() === callerEmail && r.data?.role === 'Admin')
    if (!isAdmin) {
      return new Response(JSON.stringify({ error: 'Réservé aux Admin' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403,
      })
    }

    const { email, name, role, redirectTo } = await req.json()
    if (!email) throw new Error("Champ email manquant")

    const redirect = redirectTo || 'https://fablabsii.web.app'

    // 1. Tentative d'invitation directe (utilisateur absent de Supabase Auth)
    const { data: inviteData, error: inviteError } = await supabaseAdmin.auth.admin.inviteUserByEmail(email, {
      redirectTo: redirect,
      data: { full_name: name ?? '', role: role ?? 'Membre' },
    })

    if (!inviteError) {
      return new Response(JSON.stringify({ user: inviteData.user, type: 'invite' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

    const alreadyExists = inviteError.message.toLowerCase().includes('already')
      || inviteError.message.toLowerCase().includes('registered')
      || inviteError.message.toLowerCase().includes('exists')

    if (!alreadyExists) throw inviteError

    // 2. Utilisateur déjà dans Supabase Auth — chercher son enregistrement
    const { data: { users }, error: listError } = await supabaseAdmin.auth.admin.listUsers({ perPage: 1000 })
    if (listError) throw listError

    const existing = users.find((u) => u.email?.toLowerCase() === email.toLowerCase())

    // Utilisateur existant (confirmé ou non) → supprimer + réinviter
    // inviteUserByEmail envoie l'email automatiquement via Supabase/Resend (sans SMTP)
    if (existing) {
      const { error: delError } = await supabaseAdmin.auth.admin.deleteUser(existing.id)
      if (delError) throw delError
    }

    const { data: newData, error: newError } = await supabaseAdmin.auth.admin.inviteUserByEmail(email, {
      redirectTo: redirect,
      data: { full_name: name ?? '', role: role ?? 'Membre' },
    })
    if (newError) throw newError

    return new Response(JSON.stringify({ user: newData.user, type: 'invite' }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 200,
    })

  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 400,
    })
  }
})
