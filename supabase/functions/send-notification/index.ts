const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

interface Recipient { name: string; email: string }

function buildHtml(name: string, subject: string, message: string, details: string, appUrl: string): string {
  const detailRows = details
    .split('\n')
    .filter(l => l.trim())
    .map(line => {
      const colonIdx = line.indexOf(':')
      if (colonIdx > 0) {
        const key = line.slice(0, colonIdx).trim()
        const val = line.slice(colonIdx + 1).trim()
        return `<tr>
          <td style="padding:6px 12px 6px 0;font-size:12px;font-weight:700;color:#64748b;white-space:nowrap;vertical-align:top;">${key}</td>
          <td style="padding:6px 0;font-size:12px;color:#1e293b;">${val}</td>
        </tr>`
      }
      return `<tr><td colspan="2" style="padding:6px 0;font-size:12px;color:#475569;">${line}</td></tr>`
    })
    .join('')

  return `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1.0"/></head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:'Helvetica Neue',Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f1f5f9;padding:40px 20px;">
  <tr><td align="center">
    <table width="540" cellpadding="0" cellspacing="0" style="background-color:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;">

      <!-- Header -->
      <tr>
        <td align="center" style="padding:32px 40px 24px;background:linear-gradient(135deg,#1e1b4b 0%,#0f172a 100%);">
          <p style="margin:0 0 12px;font-size:22px;font-weight:900;color:#ffffff;font-style:italic;text-transform:uppercase;letter-spacing:-0.5px;">
            SII <span style="color:#818cf8;">FABSTOCK</span>
          </p>
          <p style="margin:0;font-size:10px;color:#475569;font-weight:700;text-transform:uppercase;letter-spacing:2px;">
            Notification automatique
          </p>
        </td>
      </tr>

      <!-- Body -->
      <tr>
        <td style="padding:32px 40px;">
          <p style="margin:0 0 8px;font-size:13px;color:#64748b;">Bonjour <strong style="color:#1e293b;">${name}</strong>,</p>
          <p style="margin:0 0 24px;font-size:15px;font-weight:700;color:#0f172a;">${subject.replace(/^[^\w]*/, '')}</p>
          <p style="margin:0 0 24px;font-size:14px;color:#475569;line-height:1.6;">${message}</p>

          ${detailRows ? `
          <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border-radius:10px;padding:16px 20px;border:1px solid #e2e8f0;margin-bottom:24px;">
            ${detailRows}
          </table>` : ''}

          <table cellpadding="0" cellspacing="0">
            <tr>
              <td style="background:linear-gradient(135deg,#6366f1,#4f46e5);border-radius:10px;">
                <a href="${appUrl}" style="display:inline-block;padding:12px 28px;color:#ffffff;text-decoration:none;font-size:13px;font-weight:800;letter-spacing:0.3px;">
                  Ouvrir FabStock →
                </a>
              </td>
            </tr>
          </table>
        </td>
      </tr>

      <!-- Footer -->
      <tr>
        <td style="padding:16px 40px;background:#f8fafc;border-top:1px solid #e2e8f0;text-align:center;">
          <p style="margin:0;font-size:11px;color:#94a3b8;">
            FabStock SII &nbsp;·&nbsp;
            <a href="${appUrl}" style="color:#6366f1;text-decoration:none;">${appUrl}</a>
          </p>
          <p style="margin:4px 0 0;font-size:10px;color:#cbd5e1;">Cet email a été envoyé automatiquement, merci de ne pas y répondre.</p>
        </td>
      </tr>

    </table>
  </td></tr>
</table>
</body>
</html>`
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY')
  const RESEND_FROM    = Deno.env.get('RESEND_FROM') || 'FabStock SII <onboarding@resend.dev>'

  if (!RESEND_API_KEY) {
    return new Response(JSON.stringify({ error: 'RESEND_API_KEY non configurée' }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 500,
    })
  }

  try {
    const { recipients, subject, message, details, appUrl } = await req.json() as {
      recipients: Recipient[]
      subject: string
      message: string
      details: string
      appUrl: string
    }

    if (!recipients?.length) {
      return new Response(JSON.stringify({ sent: 0 }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

    const results = await Promise.allSettled(
      recipients.map((r) =>
        fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${RESEND_API_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: RESEND_FROM,
            to: r.email,
            subject,
            html: buildHtml(r.name, subject, message, details, appUrl),
          }),
        })
      )
    )

    const sent = results.filter(r => r.status === 'fulfilled').length

    return new Response(JSON.stringify({ sent, total: recipients.length }), {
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
