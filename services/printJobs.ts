import { PrintJob, PrintJobDetails, TeamMember, InventoryItem } from '../types';
import { metaSearchText, modelTitle, objectsText } from './jobMeta';

// Logique pure de l'archive des impressions (testée dans stockUtils.test.ts)

export const PRINT_PHOTOS_BUCKET = 'print-photos';
export const MAX_PRINT_PHOTOS = 6;

// Photo du plateau prise par la caméra de l'imprimante à la fin de l'impression (pont Raspberry)
export const isCameraPhoto = (path: string) => path.startsWith('camera/');

// Seules les impressions annulées peuvent être supprimées (règle aussi imposée par la base)
export const canDeletePrintJob = (job: PrintJob, user: TeamMember) =>
  job.result === 'cancelled' && (user.role === 'Admin' || user.role === 'Membre');

const sameName = (a?: string | null, b?: string | null) =>
  !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/** Personne à l'origine de l'impression : déclarée dans FabStock, sinon le réservant. */
export const printOwner = (job: PrintJob) => job.launched_by?.trim() || job.reserved_by?.trim() || null;

// Compléter les informations : encadrants, ou la personne qui a réservé ou lancé l'impression
export const canEditPrintJob = (job: PrintJob, user: TeamMember) =>
  user.role === 'Admin' || user.role === 'Membre' ||
  sameName(job.reserved_by, user.name) || sameName(job.launched_by, user.name);

const clean = (v: unknown) => {
  const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  return s ? s.slice(0, 200) : null;
};

/** Nettoie la saisie : espaces superflus, champs vides → null, masse ≥ 0 arrondie au dixième. */
export const sanitizeDetails = (d: Partial<Record<keyof PrintJobDetails, unknown>>): PrintJobDetails => {
  const raw = typeof d.filament_g === 'string' ? d.filament_g.replace(',', '.').trim() : d.filament_g;
  const g = raw === '' || raw == null ? NaN : Number(raw);
  const notes = typeof d.notes === 'string' ? d.notes.trim().slice(0, 2000) : '';
  return {
    launched_by: clean(d.launched_by),
    project: clean(d.project),
    class_name: clean(d.class_name),
    makers: clean(d.makers),
    material: clean(d.material),
    filament_g: Number.isFinite(g) && g >= 0 ? Math.round(g * 10) / 10 : null,
    notes: notes || null,
  };
};

/** Projets déjà connus (archive des impressions + retraits de stock), pour l'autocomplétion. */
export const knownProjects = (jobs: PrintJob[], items: InventoryItem[] = []): string[] => {
  const seen = new Map<string, string>();
  const add = (p?: string | null) => {
    const v = p?.trim().replace(/\s+/g, ' ');
    if (v && v !== 'Inventaire physique' && !seen.has(v.toLowerCase())) seen.set(v.toLowerCase(), v);
  };
  jobs.forEach(j => add(j.project));
  items.forEach(i => i.history?.forEach(h => add(h.project)));
  return [...seen.values()].sort((a, b) => a.localeCompare(b, 'fr'));
};

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Recherche dans la pièce (nom, modèle, objets), le projet, la classe, les élèves, la matière, les remarques et le réservant. */
export const matchesPrintSearch = (job: PrintJob, query: string) => {
  const q = norm(query.trim());
  if (!q) return true;
  const hay = norm([job.job_name, metaSearchText(job.job_meta), job.launched_by, job.project, job.class_name, job.makers, job.material, job.notes, job.reserved_by, job.printer_name]
    .filter(Boolean).join(' '));
  return q.split(/\s+/).every(w => hay.includes(w));
};

// Le mail de fin part aux Admin ; eux seuls le transfèrent ensuite à qui ils veulent
export const canForwardPrintJob = (user: TeamMember) => user.role === 'Admin';

/** Destinataires proposés : membres avec un e-mail, hors soi-même.
 *  `alreadyNotified` : Admin et réservant, qui ont déjà reçu le mail automatique du pont.
 *  `suggested` : la personne qui a lancé l'impression (déclarée dans FabStock), si elle n'a pas été prévenue. */
export const forwardCandidates = (job: PrintJob, members: TeamMember[], self: TeamMember) => {
  const list = members.filter(m => m.id !== self.id && m.email?.includes('@'))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  const alreadyNotified = new Set(list
    .filter(m => m.role === 'Admin' || sameName(m.name, job.reserved_by))
    .map(m => m.id));
  const suggested = list.filter(m => sameName(m.name, job.launched_by) && !alreadyNotified.has(m.id)).map(m => m.id);
  return { list, alreadyNotified, suggested };
};

const RESULT_TEXT: Record<PrintJob['result'], [string, string]> = {
  finished: ['✅', 'terminée'], failed: ['❌', 'échouée'], cancelled: ['⏹️', 'annulée'],
};

/** Contenu du mail transféré : état de l'impression + informations complétées dans FabStock. */
export const forwardContent = (job: PrintJob, by: string, note = '') => {
  const [icon, word] = RESULT_TEXT[job.result];
  const piece = job.job_name ? ` : ${job.job_name}` : '';
  const fmt = (iso: string) => new Date(iso).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const lines = [`Imprimante : ${job.printer_name}`];
  if (job.job_name) lines.push(`Pièce : ${job.job_name}`);
  const title = modelTitle(job.job_name, job.job_meta);
  if (title) lines.push(`Modèle : ${title}`);
  const objects = objectsText(job.job_meta);
  if (objects) lines.push(`Objets : ${objects}`);
  if (job.started_at) {
    const min = Math.max(0, Math.round((new Date(job.ended_at).getTime() - new Date(job.started_at).getTime()) / 60000));
    lines.push(`Début : ${fmt(job.started_at)}`, `Fin : ${fmt(job.ended_at)}`, `Durée : ${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`);
  } else lines.push(`Fin : ${fmt(job.ended_at)}`);
  if (job.result === 'failed') lines.push(`Code erreur : ${job.error_code ?? 'non communiqué'}`);
  lines.push(`Réservation : ${job.reserved_by ?? 'aucune'}`);
  if (job.launched_by && !sameName(job.launched_by, job.reserved_by)) lines.push(`Lancée par : ${job.launched_by}`);
  if (job.project) lines.push(`Projet : ${job.project}`);
  if (job.class_name) lines.push(`Classe : ${job.class_name}`);
  if (job.makers) lines.push(`Élèves : ${job.makers}`);
  if (job.material) lines.push(`Matière : ${job.material}`);
  if (job.filament_g != null) lines.push(`Filament : ${String(job.filament_g).replace('.', ',')} g`);
  if (job.notes) lines.push(`Remarques : ${job.notes}`);
  if (job.photos?.length) {
    const cam = job.photos.filter(isCameraPhoto).length;
    lines.push(`Photos : ${job.photos.length}${cam ? ` (dont ${cam === 1 ? 'celle' : cam} de la caméra en fin d'impression)` : ''}, visibles dans FabStock (Réservations → Impressions archivées)`);
  }
  const msg = note.trim();
  return {
    subject: `${icon} Impression ${word}${piece} — ${job.printer_name}`,
    message: `${by} vous transmet le résultat de l'impression${job.job_name ? ` de la pièce « ${job.job_name} »` : ''} : ${word}.${msg ? `\n\n« ${msg} »` : ''}`,
    details: lines.join('\n'),
  };
};

/** Chemin de stockage d'une photo : <id impression>/<horodatage>-<aléa>.jpg */
export const photoPath = (jobId: number, now = Date.now(), rand = Math.random()) =>
  `${jobId}/${now}-${rand.toString(36).slice(2, 8)}.jpg`;
