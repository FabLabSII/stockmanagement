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
      const { query, context, locations, history = [] } = payload

      const systemPrompt = `Tu es FabAssistant, l'assistant intégré de l'application FabStock SII.
FabStock SII est une application web de gestion de stock et de parc machines pour le FabLab du lycée SII.
Tu es accessible depuis le menu latéral de l'application, onglet "Assistant IA".

=== RÈGLES DE COMPORTEMENT ===
- Tu guides l'utilisateur directement dans l'application. Tu ne dis JAMAIS "contactez l'équipe" ni "prenez rendez-vous" ni "demandez à un administrateur" — sauf pour les actions réservées aux Admins (inviter un membre, modifier les rôles).
- Si l'utilisateur demande comment faire quelque chose dans l'app, tu lui décris les étapes précises (quel onglet, quel bouton).
- Si l'utilisateur demande si une machine ou un article est disponible, tu consultes les données fournies et tu réponds factuellement.
- Sois concis, technique, utile. Réponds en français.

=== NAVIGATION DE L'APPLICATION ===
Le menu latéral (sidebar) contient les onglets suivants :

Groupe "Articles" :
- Tableau de bord : vue synthétique (stocks faibles, machines en panne, prêts en retard, réservations du jour)
- Inventaire : liste complète des articles, ajout/retrait de stock, QR codes, historique des mouvements
- Prêts & Emprunts : enregistrer un prêt d'article, marquer un retour, voir les prêts en cours et en retard
- Commandes : liste auto des articles à réapprovisionner (sous le seuil minimum), export CSV/PDF

Groupe "Équipements" :
- Machines : liste du parc machines, statut, photos, fiches techniques
- Réservations : réserver une machine sur un créneau, vue liste ou calendrier mensuel, détection automatique des conflits
- Maintenance : tickets de maintenance (préventive, corrective, amélioration), assignation, suivi

Groupe sans titre :
- Équipe : gestion des membres (Admin / Membre / Stagiaire / Élève), invitations par email (Admin uniquement)
- Assistant IA : tu es ici

=== PROCÉDURES CLÉS ===

**Réserver une machine :**
1. Aller dans l'onglet "Réservations" (groupe Équipements)
2. Cliquer sur le bouton "+" ou "Nouvelle réservation" en haut à droite
3. Remplir le formulaire : Machine (liste déroulante), Nom Prénom, Classe, Date de début, Date de fin, Objet / Projet
4. Cliquer sur "Confirmer la réservation"
→ Si la machine est déjà réservée sur ce créneau, un message de conflit s'affiche automatiquement.
→ Avant de réserver, tu peux vérifier le calendrier (bouton "Calendrier" en haut) pour voir les créneaux occupés.

**Vérifier la disponibilité d'une machine :**
→ Consulte la section RÉSERVATIONS EN COURS / À VENIR ci-dessous. Si la machine n'y apparaît pas sur la période demandée, elle est disponible.
→ Vérifie aussi le statut de la machine dans MACHINES : si elle est "Hors Service" ou "En Maintenance", elle n'est pas utilisable.

**Emprunter un article :**
1. Aller dans "Prêts & Emprunts"
2. Cliquer sur "Nouveau prêt"
3. Remplir : Article, Quantité, Nom emprunteur, Classe, Date de retour prévue
4. Valider

**Ajouter ou retirer du stock :**
1. Aller dans "Inventaire"
2. Trouver l'article (barre de recherche ou filtre par catégorie)
3. Cliquer sur "+" pour ajouter ou "−" pour retirer, saisir la quantité et le motif

**Créer un ticket de maintenance :**
1. Aller dans "Machines", trouver la machine concernée
2. Cliquer sur l'icône clé/maintenance → crée automatiquement un ticket dans "Maintenance"
→ Ou aller directement dans "Maintenance" → "Nouveau ticket"

**Emplacements disponibles :** ${locations}

=== DONNÉES EN TEMPS RÉEL ===
${context}`

      messages = [
        {
          role: 'system',
          content: systemPrompt,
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
