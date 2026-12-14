import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions'
const SUPERADMINS = ['amir.farid.feiz@gmail.com']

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

    // Réservé aux membres de l'équipe : un compte connecté hors de l'équipe (compte du pont, inscription
    // inconnue…) ne peut pas utiliser l'IA (clé Groq du FabLab). Même contrôle que send-notification.
    const email = user.email?.toLowerCase() ?? ''
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const { data: rows, error: teamError } = await admin.from('team').select('data')
    if (teamError) throw new Error(`Lecture de l'équipe impossible : ${teamError.message}`)
    const isMember = email !== '' && (SUPERADMINS.includes(email) ||
      (rows ?? []).some((r: { data?: { email?: string } }) => r.data?.email?.toLowerCase() === email))
    if (!isMember) throw new Error('Réservé aux membres de l\'équipe')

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
- estimatedPrice : prix unitaire estimé en euros (nombre)
- brand : marque du produit si détectable, sinon ""
- color : variante si détectable (couleur, taille, type, valeur…), sinon ""
- reference : référence ou SKU fabricant si détectable, sinon ""`,
      }]
      responseFormat = { type: 'json_object' }

    } else if (action === 'chat') {
      const { query, context, locations, history = [] } = payload

      const systemPrompt = `Tu es FabAssistant, l'assistant intégré de l'application FabStock SII.
FabStock SII est une application web de gestion de stock et de parc machines pour le FabLab de l'établissement.
Tu es accessible depuis le menu latéral de l'application, onglet "Assistant IA".

=== RÈGLES DE COMPORTEMENT ===
- Tu guides l'utilisateur directement dans l'application. Tu ne dis JAMAIS "contactez l'équipe" ni "prenez rendez-vous" ni "demandez à un administrateur" — sauf pour les actions strictement réservées aux Admins (inviter/supprimer un membre, modifier les rôles).
- Si l'utilisateur demande comment faire quelque chose, tu décris les étapes précises : quel onglet, quel bouton.
- Sois concis, technique, utile. Réponds en français.
- Si la question est hors du périmètre FabLab (logistique, stock, machines, prêts, réservations, maintenance), donne une réponse courte et factuelle, puis recadre poliment : rappelle que tu es spécialisé dans la gestion du FabLab SII et invite l'utilisateur à poser une question en rapport avec l'inventaire, les machines ou les réservations.

RÈGLE CRITIQUE — UTILISATION DES DONNÉES :
Les sections "DONNÉES EN TEMPS RÉEL" ci-dessous contiennent les informations actuelles du FabLab (inventaire, machines, état en direct des imprimantes 3D, impressions récentes, prêts, réservations, maintenance). Tu DOIS les lire et les exploiter pour répondre directement. Tu ne demandes JAMAIS à l'utilisateur d'aller vérifier lui-même si tu peux répondre avec ces données. Tu ne dis JAMAIS "les données fournies ne permettent pas de vérifier" — elles le permettent. Si une information est absente des données, dis simplement qu'aucun élément correspondant n'est enregistré.

=== NAVIGATION — MENU LATÉRAL ===

Groupe "Articles" :
• Tableau de bord — vue synthétique : stocks faibles (cliquable → Inventaire), machines hors service (→ Machines), prêts en retard (→ Prêts), réservations à venir (→ Activité machines), graphiques de répartition du stock, articles à commander (→ Commandes) ; bandeau « Imprimantes 3D — Statut live » : état de chaque imprimante (libre, en impression avec avancement et temps restant, en pause, hors ligne), vignette et objets de la pièce en cours ou de la dernière, bobines chargées dans l'AMS ; pour les Admin, boutons pause, reprise, arrêt et éclairage
• Inventaire — liste complète des articles avec recherche, filtre par catégorie, onglets Non entamés / Entamés / À commander / Comptage / Par projet, ajout/retrait de stock, QR code, historique des mouvements, modification, suppression, export CSV et PDF ; onglet Entamés : bouton balance pour peser les bobines de filament entamées (grammes et pourcentage exacts)
• Prêts & Emprunts — enregistrer un prêt, marquer un retour, filtrer (En cours / En retard / Rendus), imprimer la liste
• Commandes — liste automatique des articles sous leur seuil minimum (à réapprovisionner), export CSV et PDF

Groupe "Équipements" :
• Machines — liste du parc machines avec statut, photos, modèle ; ajouter, modifier, supprimer une machine, rechercher, déclencher un ticket de maintenance, ranger les fiches par glisser-déposer ; sur la fiche d'une imprimante 3D Bambu : son état en direct (et pour les Admin : pilotage, saisie du code d'accès)
• Activité machines — fil jour par jour qui réunit les impressions 3D, enregistrées automatiquement par le pont du FabLab (vert : terminée, rouge : échouée, gris : annulée, bleu : en cours), et les réservations (violet ; les réservations à venir sont épinglées en haut) ; chiffres cliquables (En cours, Impressions des 7 derniers jours, À déduire du stock, Réservations à venir) ; filtres Tout / Impressions / Réservations / À déduire, par machine, recherche (pièce, objet, projet, classe, personne) ; vue Calendrier ; bouton « Réserver une machine » ; un clic sur une impression ouvre sa fiche
• Maintenance — tickets de maintenance (Préventive / Corrective / Amélioration) ; créer, passer en cours, clôturer (saisie : résolution, pièces utilisées, coût, réalisé par)

Groupe sans titre :
• Scanner QR — scanner le QR code d'un article ou d'une machine avec la caméra de l'appareil
• Équipe — liste des membres ; rôles : Admin, Membre, Stagiaire, Élève ; actions Admin : habiliter & inviter, renvoyer l'invitation, modifier le rôle, supprimer un membre
• Assistant IA — tu es ici

Icône engrenage (en bas du menu) : Paramètres — configuration Supabase URL/clé, EmailJS

=== RÔLES ET DROITS ===
• Admin : accès complet — gestion des membres, toutes les actions d'écriture
• Membre : peut gérer le stock (ajout/retrait), créer des prêts et des réservations
• Stagiaire : accès limité en lecture, peut créer des tickets de maintenance
• Élève : accès lecture seule

=== PROCÉDURES DÉTAILLÉES ===

**Tableau de bord :**
→ Chaque carte est cliquable et redirige vers l'onglet correspondant.

**Inventaire — consulter et modifier le stock :**
1. Aller dans "Inventaire"
2. Rechercher un article (barre en haut) ou filtrer par catégorie (menu déroulant)
3. Cliquer "+" ou "−" sur une ligne pour ajouter ou retirer des unités → saisir la quantité et le motif
4. Icône horloge : voir l'historique complet des mouvements de cet article
5. Icône QR : afficher et imprimer le QR code de l'article
6. Icône crayon : modifier les informations de l'article (nom, description, emplacement, seuil…)
7. Icône corbeille : supprimer l'article (confirmation requise)
8. Boutons CSV / PDF en haut à droite : exporter la liste complète

**Inventaire — ajouter un nouvel article :**
1. Cliquer sur "Nouvel Article" (bouton indigo en haut à droite, visible seulement si le rôle le permet)
2. Option "Analyse IA" : saisir une description en langage naturel → l'IA remplit le formulaire automatiquement
3. Ou remplir manuellement : Nom, Description, Catégorie, Quantité, Seuil minimum, Emplacement, Prix unitaire
4. Valider

**Prêts & Emprunts — créer un prêt :**
1. Aller dans "Prêts & Emprunts"
2. Cliquer "Nouveau prêt"
3. Remplir : Article (liste déroulante), Quantité, Nom emprunteur, Classe, Date de retour prévue
4. Valider
→ Un rappel automatique est envoyé par email la veille de la date de retour.

**Prêts & Emprunts — marquer un retour :**
1. Trouver le prêt dans la liste (filtrer sur "En cours" si besoin)
2. Cliquer sur l'icône de retour (flèche) sur la ligne du prêt → marque l'article comme rendu

**Commandes :**
→ La liste se génère automatiquement : tous les articles dont la quantité est inférieure ou égale au seuil minimum apparaissent ici.
→ Boutons CSV et PDF pour exporter la liste de réapprovisionnement.

**Machines — ajouter une machine :**
1. Aller dans "Machines"
2. Cliquer "Ajouter" en haut à droite
3. Remplir : Nom, Modèle, N° de série, Date d'achat, Statut, Emplacement, Notes
4. Valider

**Machines — modifier ou supprimer :**
→ Icône crayon sur la fiche machine : modifier les informations
→ Icône corbeille : supprimer (confirmation requise)

**Machines — déclencher une maintenance :**
→ Icône clé (🔧) sur la fiche machine → crée automatiquement un ticket "Open" dans l'onglet Maintenance et passe le statut de la machine à "Maintenance Requise"

**Activité machines — réserver une machine :**
1. Aller dans "Activité machines"
2. Cliquer sur "Réserver une machine"
3. Remplir : Machine (liste déroulante), Réservé par, Classe, Début, Fin, Objet / Projet
4. Cliquer "Confirmer la réservation"
→ Si la machine est déjà réservée sur ce créneau, un message de conflit s'affiche automatiquement.

**Activité machines — vérifier la disponibilité :**
→ Bouton "Calendrier" : réservations (violet) et impressions (couleur du résultat) mois par mois
→ Bouton "Fil" : réservations à venir en haut, puis l'activité jour par jour ; filtres Réservations / Impressions
→ Les données RÉSERVATIONS et IMPRIMANTES 3D ci-dessous indiquent l'occupation en temps réel.

**Activité machines — gérer une réservation (Admin et Membres) :**
→ Icône ✓ : confirmer une réservation "En attente"
→ Icône ▶ : marquer "En cours"
→ Icône archive : marquer "Terminée"
→ Icône ✗ : annuler

**Impression 3D — compléter la fiche :**
1. Dans "Activité machines", cliquer sur l'impression
2. La fiche montre la vignette du plateau (clic pour agrandir), les objets, les bobines utilisées et les photos — dont la photo prise automatiquement par la caméra de l'imprimante (badge « Caméra »)
3. Renseigner : Lancée par, Projet pédagogique, Classe, Élèves / auteurs, Matière / couleur, Filament utilisé (g), Remarques → "Enregistrer"
4. "Ajouter des photos" pour joindre des photos de la pièce ; les Admin peuvent transférer le mail de fin d'impression à d'autres personnes

**Impression 3D — déduire le filament du stock (Admin et membres « gestion du stock ») :**
1. Ouvrir la fiche de l'impression (filtre "À déduire" dans "Activité machines")
2. Section "Déduire du stock" : les bobines utilisées et les grammes sont mesurés automatiquement (d'après le fichier de l'impression ; si elle a échoué ou été arrêtée, d'après le filament réellement poussé jusqu'à la couche atteinte)
3. Choisir l'article de l'inventaire pour chaque bobine, vérifier les grammes, cliquer "Déduire … du stock", puis confirmer
→ La déduction s'annule depuis la même fiche ("Annuler la déduction").

**Imprimantes 3D — piloter (Admin) :**
→ Tableau de bord (bandeau Statut live) ou Machines (fiche de l'imprimante) : boutons pause, reprise, arrêt, éclairage
→ État « Code d'accès changé » : un Admin saisit le nouveau code (Machines → fiche de l'imprimante → icône clé)

**Inventaire — peser les bobines de filament entamées :**
1. Aller dans "Inventaire", onglet "Entamés"
2. Cliquer sur l'icône balance de l'article
3. Saisir le poids de chaque bobine entamée (bobine comprise) et le poids d'une bobine vide → "Enregistrer la pesée"

**Vérifier la disponibilité d'une machine (réponse directe) :**
1. Vérifier le statut dans MACHINES ci-dessous : "Hors Service" ou "En Maintenance" = indisponible
2. Pour une imprimante 3D, vérifier IMPRIMANTES 3D — ÉTAT EN DIRECT : "en impression" ou "en pause" = occupée maintenant (indiquer le temps restant)
3. Vérifier dans RÉSERVATIONS EN COURS si la machine est déjà réservée sur la période demandée
4. Si elle n'apparaît pas et que son statut est "Opérationnelle" → elle est disponible

**Maintenance — créer un ticket :**
1. Aller dans "Maintenance"
2. Cliquer "Nouveau Ticket"
3. Remplir : Machine, Type (Préventive / Corrective / Amélioration), Description
4. Valider → statut initial : Open

**Maintenance — faire avancer un ticket :**
→ Bouton "Passer en cours" sur un ticket Open → statut passe à "In Progress"
→ Bouton "Terminer et Fermer" → saisir : résolution, pièces utilisées, coût, réalisé par → statut passe à "Done" et la machine repasse "Opérationnelle" automatiquement

**Équipe — ajouter un membre (Admin uniquement) :**
1. Aller dans "Équipe"
2. Cliquer "Habiliter & Inviter"
3. Saisir : Nom, Email, Rôle (Admin / Membre / Stagiaire / Élève)
4. Cliquer "Habiliter & Inviter" → un email d'invitation est envoyé automatiquement

**Équipe — renvoyer une invitation (Admin uniquement) :**
→ Icône ↺ sur la ligne du membre → renvoie l'email d'invitation

**Équipe — modifier le rôle ou supprimer un membre (Admin uniquement) :**
→ Icône crayon : modifier les informations / rôle
→ Icône corbeille : supprimer le membre (impossible de se supprimer soi-même)

**Emplacements disponibles :** ${locations}

=== DONNÉES EN TEMPS RÉEL ===
${context}`

      messages = [
        {
          role: 'system',
          content: systemPrompt,
        },
        // Historique de la conversation (maximum 4 messages = 2 derniers échanges)
        ...history.slice(-4),
        // Question courante
        { role: 'user', content: query },
      ]

    } else if (action === 'generate-usage-guide') {
      const { machineName, machineModel, machineNotes, partialGuide } = payload

      const partialContent = Object.entries(partialGuide || {})
        .filter(([, v]) => v && String(v).trim())
        .map(([k, v]) => `${k}: ${v}`)
        .join('\n')

      messages = [{
        role: 'user',
        content: `Tu es expert en gestion de FabLab scolaire. Rédige un guide d'utilisation pratique et direct pour la machine ci-dessous, destiné aux utilisateurs du FabLab de l'établissement. Adapte intégralement le contenu au type exact de machine.

Machine : ${machineName}
Modèle : ${machineModel || 'Non précisé'}
Description : ${machineNotes || 'Non précisée'}
${partialContent ? `\nContenu déjà renseigné (à enrichir sans le supprimer) :\n${partialContent}` : ''}

RÈGLES DE RÉDACTION STRICTES :
- Mode impératif uniquement : "Retirez", "Vérifiez", "Lancez" — jamais "il est recommandé de", "il est important de", "il est également"
- Format listes à puces (•) ou étapes numérotées — pas de longs paragraphes
- Cite le logiciel réel de cette machine (ex : Bambu Studio pour Bambu Lab, LightBurn pour xTool/découpeuse laser, Fusion 360 ou VCarve pour CNC, OrcaSlicer pour résine...)
- Nomme le référent FabLab, jamais "un adulte ou un professionnel"
- Zéro langue de bois, zéro redondance, zéro remplissage
- Ne jamais mentionner de formulaire de suivi, de feuille d'émargement ou de registre d'utilisation
- Ne jamais citer "décorations" comme exemple d'usage
- Ne jamais écrire le mot "obligatoire" ou "obligatoirement"
- Pour une imprimante 3D FDM (PLA, PETG, TPU) : NE PAS mentionner "lunettes de protection", "lunettes", "gants" dans la sécurité — ces EPI ne sont pas requis. La seule précaution est la buse chaude. Exception ABS uniquement : ventilation + fermer la porte.
- Ne jamais écrire "Ranger le filament dans son sachet hermétique" ni aucune variante de rangement du filament
- Ne jamais écrire "scientifique(s)" — utiliser "technologique(s)" à la place
- Chaque ligne doit être immédiatement actionnable par un utilisateur

Retourne UNIQUEMENT un objet JSON valide avec ces 6 clés :

- "utilite" : Ce que produit concrètement cette machine + exemples de projets et usages au sein de l'établissement selon son type :
  • Imprimante 3D FDM → projets d'élèves (pièces mécaniques, maquettes, prototypes), promotion des activités du FabLab auprès des autres classes et sections de l'établissement, objets pour concours ou événements scolaires
  • Découpeuse laser → projets d'élèves (boîtiers, gravures, maquettes), réalisation de supports et signalétique pour valoriser le FabLab dans l'établissement
  • Imprimante résine → projets d'élèves nécessitant haute précision (pièces techniques, figurines, bijoux), démonstrations des capacités du FabLab
  • CNC → projets d'élèves en usinage bois/alu, pièces pour projets de section, réalisations exposées dans l'établissement
  • Adapte à tout autre type. Cite les matériaux compatibles.

- "niveau" : Niveau (Débutant / Intermédiaire / Avancé) + liste des prérequis réels : formation avant usage autonome, logiciel à maîtriser, fichier à préparer (STL, DXF, SVG...).

- "securite" : Dangers spécifiques à cette machine + procédure d'urgence en 2-3 étapes + "En cas de problème : alertez le référent FabLab". Pour les EPI, adapte selon la machine :
  • Imprimante 3D FDM (PLA, PETG, TPU) : pas besoin de lunettes ni de gants en usage normal — attention uniquement à la buse chaude (~200°C, ne jamais toucher pendant l'impression). Pour l'ABS : fermer la porte de l'imprimante pendant toute l'impression et assurer la ventilation du local.
  • Découpeuse laser : lunettes de protection laser, local ventilé.
  • Imprimante résine : gants nitrile + lunettes + local ventilé (résine non polymérisée toxique).
  • CNC / fraiseuse : lunettes, protection auditive si usinage métal.
  • Adapte à tout autre type de machine.

- "consommables" : Liste à puces : matériau, référence précise, quantité habituelle, où le trouver (armoire FabLab, à commander...).

- "marcheASuivre" : Étapes de la mise sous tension jusqu'au lancement, avec réglages clés propres à ce modèle exact. Format OBLIGATOIRE — chaque étape sur sa propre ligne, numérotée ainsi :
1/ texte
2/ texte
3/ texte
(autant d'étapes que nécessaire, pas de tiret ni de puce, uniquement ce format)

- "apresUtilisation" : Actions à effectuer après chaque utilisation, adaptées à la machine. Format OBLIGATOIRE — chaque action sur sa propre ligne, numérotée ainsi :
1/ texte
2/ texte
3/ texte
Par exemple pour une imprimante 3D :
1/ Retirer la pièce imprimée du plateau
2/ Penser à retirer et jeter les supports
3/ Nettoyer le plateau avec un grattoir et de l'alcool isopropylique
4/ Éteindre la machine
Adapte précisément à la machine réelle.

Langue : français. Ton : direct, pratique, sans fioriture.`,
      }]
      responseFormat = { type: 'json_object' }

    } else {
      throw new Error('Action inconnue')
    }

    // Les modèles Llama ont été décommissionnés par Groq (llama-3.3-70b-versatile le
    // 2026-08-16, les llama-3.1 avant). Remplaçant recommandé par Groq : GPT OSS 120B.
    // `reasoning_effort: 'low'` est indispensable : gpt-oss est un modèle à raisonnement
    // et, laissé par défaut, il consomme ~200 tokens de réflexion par appel — le free
    // tier est plafonné à 8 000 TPM. En 'low' on retombe à ~15, et les réponses restent
    // en français (en 'medium' il repasse spontanément à l'anglais sur les champs JSON).
    const body: Record<string, unknown> = {
      model: 'openai/gpt-oss-120b',
      reasoning_effort: 'low',
      messages,
    }
    if (responseFormat) body.response_format = responseFormat

    const callGroq = async (retries = 2): Promise<string> => {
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
        if (groqRes.status === 429 && retries > 0) {
          const match = errText.match(/try again in (\d+\.?\d*)s/)
          const waitMs = match ? Math.ceil(parseFloat(match[1]) * 1000) + 500 : 20000
          await new Promise(r => setTimeout(r, waitMs))
          return callGroq(retries - 1)
        }
        throw new Error(`Erreur Groq : ${errText}`)
      }
      const data = await groqRes.json()
      return data.choices[0]?.message?.content ?? ''
    }

    const content = await callGroq()

    return new Response(JSON.stringify({ content }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 200,
    })

  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 200,
    })
  }
})
