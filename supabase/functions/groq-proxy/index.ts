import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    // Vérifier que l'appelant est un utilisateur authentifié
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) throw new Error('Non autorisé')

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: authHeader } } }
    )
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) throw new Error('Non autorisé')

    const groqKey = Deno.env.get('GROQ_API_KEY')
    if (!groqKey) throw new Error('Clé API Groq manquante côté serveur')

    const { action, ...payload } = await req.json()

    let messages: { role: string; content: string }[]
    let responseFormat: { type: string } | undefined

    if (action === 'analyze') {
      const { text, categories, locations } = payload
      messages = [{
        role: 'user',
        content: `Analyse le texte suivant décrivant un matériel de FabLab : "${text}".

Retourne uniquement un JSON valide avec ces champs :
- name : nom court de l'article
- description : description technique
- category : choisir parmi [${categories}]
- suggestedQuantity : nombre détecté dans le texte, sinon 1
- suggestedMinQuantity : seuil d'alerte suggéré
- locationSuggestion : choisir UN SEUL parmi [${locations}]
- estimatedPrice : prix unitaire estimé en euros (nombre)`,
      }]
      responseFormat = { type: 'json_object' }

    } else if (action === 'chat') {
      const { query, inventoryContext, locations, history = [] } = payload

      // Inventaire transmis une seule fois dans le system message
      messages = [
        {
          role: 'system',
          content: `Tu es l'assistant expert du FabLab SII. Emplacements autorisés : ${locations}. Sois technique, concis et utile. Indique précisément l'emplacement si l'objet est en stock.\n\nInventaire actuel :\n${inventoryContext}`,
        },
        // Historique de la conversation (maximum 20 messages)
        ...history.slice(-20),
        // Question courante
        { role: 'user', content: query },
      ]

    } else {
      throw new Error('Action inconnue')
    }

    const body: Record<string, unknown> = {
      model: 'llama-3.3-70b-versatile',
      messages,
    }
    if (responseFormat) body.response_format = responseFormat

    const groqRes = await fetch(GROQ_API_URL, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${groqKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    })

    if (!groqRes.ok) {
      const errText = await groqRes.text()
      throw new Error(`Erreur Groq : ${errText}`)
    }

    const data = await groqRes.json()
    const content = data.choices[0]?.message?.content ?? ''

    return new Response(JSON.stringify({ content }), {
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
