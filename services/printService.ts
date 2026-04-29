
const esc = (s: string | number) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const printTable = (
  title: string,
  headers: string[],
  rows: (string | number)[][],
  subtitle = ''
) => {
  const date = new Date().toLocaleDateString('fr-FR', {
    day: '2-digit', month: 'long', year: 'numeric',
  });

  const thead = `<thead><tr>${headers.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>`;
  const tbody = `<tbody>${rows.map(r => `<tr>${r.map(cell => `<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody>`;

  const html = `<!DOCTYPE html><html lang="fr">
<head>
  <meta charset="UTF-8">
  <title>${esc(title)}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: 'Segoe UI', Arial, sans-serif; font-size: 11px; color: #1e293b; margin: 24px; }
    h1 { font-size: 20px; font-weight: 800; margin: 0 0 4px; }
    .sub { font-size: 11px; color: #64748b; margin-bottom: 20px; }
    table { width: 100%; border-collapse: collapse; }
    th { background: #f1f5f9; text-align: left; padding: 8px 10px; border: 1px solid #e2e8f0;
         font-weight: 700; font-size: 9px; text-transform: uppercase; letter-spacing: .07em; color: #475569; }
    td { padding: 7px 10px; border: 1px solid #e2e8f0; vertical-align: top; }
    tr:nth-child(even) td { background: #f8fafc; }
    .footer { margin-top: 20px; font-size: 9px; color: #94a3b8; border-top: 1px solid #e2e8f0; padding-top: 8px; }
    @page { margin: 15mm; }
  </style>
</head>
<body>
  <h1>${esc(title)}</h1>
  <p class="sub">${subtitle ? esc(subtitle) + ' — ' : ''}Généré le ${date} • FabStock SII</p>
  <table>${thead}${tbody}</table>
  <p class="footer">FabStock SII — Lycée SII • fablabsii.web.app</p>
  <script>window.onload = () => window.print();<\/script>
</body></html>`;

  const win = window.open('', '_blank', 'width=900,height=700');
  if (win) { win.document.write(html); win.document.close(); }
};
