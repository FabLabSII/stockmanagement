import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const { email, name, role, redirectTo } = await req.json()
    if (!email) throw new Error("Champ email manquant")

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    )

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

    // 3a. Jamais confirmé (n'a pas encore accepté l'invitation) → supprimer + réinviter
    //     inviteUserByEmail envoie automatiquement l'email via Supabase/Resend
    if (existing && !existing.email_confirmed_at) {
      const { error: delError } = await supabaseAdmin.auth.admin.deleteUser(existing.id)
      if (delError) throw delError

      const { data: newData, error: newError } = await supabaseAdmin.auth.admin.inviteUserByEmail(email, {
        redirectTo: redirect,
        data: { full_name: name ?? '', role: role ?? 'Membre' },
      })
      if (newError) throw newError

      return new Response(JSON.stringify({ user: newData.user, type: 'invite' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

    // 3b. Compte confirmé (utilisateur actif) → générer un lien de récupération
    //     L'admin peut le copier ou le transmettre manuellement
    const { data: linkData, error: linkError } = await supabaseAdmin.auth.admin.generateLink({
      type: 'recovery',
      email,
      options: { redirectTo: redirect },
    })
    if (linkError) throw linkError

    return new Response(JSON.stringify({
      type: 'recovery',
      action_link: linkData.properties.action_link,
    }), {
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
