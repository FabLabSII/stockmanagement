import { Category, FilamentUse, InventoryItem, PrintJob, StockDeduction, StockDeductionLine, StockLevelSnapshot, StockMovementType } from '../types';
import { createHistoryEntry, getOpenedCount } from './stockUtils';

// ─── Déduction du filament consommé par les impressions ──────────────────────
// Un article de filament = des bobines identiques (quantity), dont certaines entamées (openedQuantity)
// au niveau moyen openedLevel (%). Le filament consommé est retiré des bobines entamées ; quand elles
// sont vides, le nombre de bobines baisse et la suivante est entamée.

export const DEFAULT_SPOOL_G = 1000;
const MAX_RFID_PER_ITEM = 40;

// Minuscules sans accents ; « PLA-CF », « PLA_CF » → « pla cf »
const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[-_/]+/g, ' ');
const FILAMENT_WORDS = /\b(filament|bobine|pla|petg|abs|asa|tpu|pva|hips|pa|pc|pet|pla\+|nylon)\b/;

export const spoolWeight = (item: InventoryItem) => item.spoolNetWeightG && item.spoolNetWeightG > 0 ? item.spoolNetWeightG : DEFAULT_SPOOL_G;

/** Article de filament : consommable 3D dont le nom ou la description évoque une bobine, ou déjà réglé comme tel */
export const isFilamentItem = (item: InventoryItem) =>
  item.spoolNetWeightG != null || (item.rfidSpools?.length ?? 0) > 0 ||
  (item.category === Category.CONSUMABLES && FILAMENT_WORDS.test(norm(`${item.name} ${item.description ?? ''}`)));

// Couleur d'une bobine (RRGGBB) → noms usuels, pour la retrouver dans le nom de l'article
const COLOR_NAMES: Array<[string, number, number, number]> = [
  ['noir', 0, 0, 0], ['blanc', 255, 255, 255], ['gris', 128, 128, 128], ['gris', 190, 190, 190],
  ['rouge', 200, 30, 30], ['rouge', 255, 0, 0], ['orange', 255, 120, 20], ['jaune', 245, 225, 40],
  ['vert', 0, 170, 70], ['vert', 60, 120, 40], ['bleu', 10, 50, 170], ['bleu', 40, 120, 220],
  ['cyan', 0, 180, 210], ['violet', 110, 60, 180], ['rose', 245, 100, 150], ['rose', 250, 190, 205],
  ['marron', 120, 80, 50], ['beige', 230, 210, 180], ['or', 210, 170, 70], ['argent', 170, 175, 180],
];
const SYNONYMS: Record<string, string[]> = {
  noir: ['noir', 'black'], blanc: ['blanc', 'white', 'ivoire'], gris: ['gris', 'grey', 'gray', 'argent', 'silver'],
  rouge: ['rouge', 'red', 'bordeaux'], orange: ['orange'], jaune: ['jaune', 'yellow'], vert: ['vert', 'green'],
  bleu: ['bleu', 'blue', 'marine'], cyan: ['cyan', 'turquoise', 'bleu'], violet: ['violet', 'purple', 'mauve'],
  rose: ['rose', 'pink', 'magenta'], marron: ['marron', 'brown', 'brun', 'bois'], beige: ['beige', 'sable', 'ivoire'],
  or: ['or', 'gold', 'dore'], argent: ['argent', 'silver', 'gris'],
};

export const colorName = (hex: string | null): string | null => {
  if (!hex || !/^[0-9a-f]{6}$/i.test(hex)) return null;
  const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16));
  let best: string | null = null, dist = Infinity;
  for (const [name, R, G, B] of COLOR_NAMES) {
    const d = (r - R) ** 2 + (g - G) ** 2 + (b - B) ** 2;
    if (d < dist) { dist = d; best = name; }
  }
  return best;
};

const hasWord = (text: string, word: string) => new RegExp(`(^|[^a-z0-9])${word.replace(/[+]/g, '\\+')}([^a-z0-9]|$)`).test(text);

type SpoolInfo = Pick<FilamentUse, 'type' | 'brand' | 'color' | 'uuid'>;

/** Pertinence d'un article pour une bobine : -1 si autre matière (jamais un PETG à la place d'un PLA) */
export const scoreItem = (use: SpoolInfo, item: InventoryItem): number => {
  if (use.uuid && item.rfidSpools?.includes(use.uuid)) return 1000;   // bobine RFID déjà reconnue
  const type = use.type ? norm(use.type) : null;
  const text = norm(`${item.name} ${item.brand ?? ''} ${item.color ?? ''} ${item.description ?? ''}`);
  let score = 0;
  if (type) {
    if (!hasWord(text, type)) return -1;
    // Variante chargée ou de support (« PLA-CF », « PETG-HF », « PLA-S ») : autre matière que « PLA » / « PETG »
    const variant = text.match(new RegExp(`(?:^|[^a-z0-9])${type.replace(/[+]/g, '\\+')} (cf|gf|hf|s)(?:[^a-z0-9]|$)`));
    if (variant && !hasWord(text.replace(variant[0], ' '), type)) return -1;
    score += 40;
  }
  const color = colorName(use.color);
  if (color && SYNONYMS[color].some(w => hasWord(text, w))) score += 30;
  score += norm(use.brand ?? '').split(/\s+/).filter(w => w.length > 2 && w !== type && hasWord(text, w)).length * 10;
  if (use.uuid && hasWord(text, 'bambu')) score += 5;
  if (item.quantity > 0) score += 1;
  return score;
};

/** Articles de filament de la même matière, du plus probable au moins probable */
export const rankItems = (use: SpoolInfo, items: InventoryItem[]): InventoryItem[] =>
  items.filter(isFilamentItem)
    .map(item => ({ item, score: scoreItem(use, item) }))
    .filter(x => x.score >= 0)
    .sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name, 'fr'))
    .map(x => x.item);

/** Article de l'inventaire le plus probable pour une bobine utilisée (RFID reconnue, sinon matière + couleur) */
export const suggestItem = (use: SpoolInfo, items: InventoryItem[]): InventoryItem | null => {
  const [best] = rankItems(use, items);
  if (!best) return null;
  return scoreItem(use, best) >= (use.type ? 40 : 30) ? best : null;
};

// Pastille de couleur d'un article, d'après son champ couleur ou son nom (« Rouge », « PLA noir mat »…)
const SWATCHES: Array<[string[], string]> = [
  [['transparent', 'translucide', 'naturel', 'natural', 'clear'], 'F1F5F9'],
  [['argent', 'silver'], 'B4B9BE'], [['or', 'gold', 'dore'], 'D4AF37'], [['beige', 'sable', 'ivoire'], 'E6D2B4'],
  [['cyan', 'turquoise'], '00B4D2'], [['rose', 'pink', 'magenta'], 'F56496'], [['marron', 'brown', 'brun', 'bois'], '7D5032'],
  [['violet', 'purple', 'mauve'], '6E3CB4'], [['orange'], 'FF6A13'], [['jaune', 'yellow'], 'F4D03F'],
  [['vert', 'green'], '00AE42'], [['rouge', 'red', 'bordeaux'], 'C12E1F'], [['bleu', 'blue', 'marine'], '0A50C8'],
  [['gris', 'grey', 'gray'], '8E9089'], [['noir', 'black'], '1A1A1A'], [['blanc', 'white'], 'FFFFFF'],
];
export const itemSwatch = (item: Pick<InventoryItem, 'name' | 'color'>): string | null => {
  for (const text of [item.color ?? '', item.name]) {
    const t = norm(text);
    const hex = t.match(/#?([0-9a-f]{6})\b/)?.[1];
    if (hex) return hex.toUpperCase();
    const found = SWATCHES.find(([ws]) => ws.some(w => hasWord(t, w)));
    if (found) return found[1];
  }
  return null;
};

/** Résumé court du stock d'un article : « 3 bobines · 1 entamée à 62 % » */
export const shortStock = (s: StockLevelSnapshot) => {
  const k = Math.min(s.quantity, s.openedQuantity ?? (s.isOpened ? 1 : 0));
  const base = s.quantity === 0 ? 'épuisé' : `${s.quantity} bobine${s.quantity > 1 ? 's' : ''}`;
  return k > 0 ? `${base} · ${k > 1 ? `${k} entamées` : '1 entamée'}${s.openedLevel !== undefined ? ` à ${s.openedLevel} %` : ''}` : base;
};

/** Bobines réellement utilisées : si le fichier de l'impression a été lu, il fait foi, et une bobine sans mesure
 *  (sélectionnée un instant au démarrage, avant le chargement de la bonne) est écartée. Niveau 0 % = inconnu. */
export const usedFilaments = (job: Pick<PrintJob, 'filaments'>): FilamentUse[] => {
  const all = (job.filaments ?? []).map(f => ({
    ...f,
    remain_start: f.remain_start && f.remain_start > 0 ? f.remain_start : null,
    remain_end: f.remain_end && f.remain_end > 0 ? f.remain_end : null,
  }));
  const fromFile = all.some(f => f.source?.startsWith('fichier'));
  return fromFile ? all.filter(f => f.used_g != null) : all;
};

/** « PLA Basic bleu » : matière (ou gamme Bambu) et couleur en toutes lettres */
export const spoolName = (f: Pick<FilamentUse, 'brand' | 'type' | 'color'>) =>
  [f.brand || f.type || 'Filament', colorName(f.color)].filter(Boolean).join(' ');

/** Bobines à déduire d'une impression : celles mesurées par le pont, sinon la saisie de la fiche */
export const deductionCandidates = (job: PrintJob): FilamentUse[] => {
  if (job.filaments?.length) {
    const list = usedFilaments(job);
    // Une seule bobine sans mesure mais une masse saisie dans la fiche : on la reprend
    if (list.length === 1 && list[0].used_g == null && job.filament_g != null) list[0].used_g = job.filament_g;
    return list;
  }
  if (job.filament_g == null && !job.material) return [];
  const words = (job.material ?? '').split(/\s+/).filter(Boolean);
  return [{
    slot: null, type: words[0] ?? null, brand: job.material ?? null, color: null, uuid: null, weight: null,
    remain_start: null, remain_end: null, used_g: job.filament_g ?? null, used_m: null, source: null,
  }];
};

export const snapshot = (item: InventoryItem): StockLevelSnapshot => ({
  quantity: item.quantity,
  ...(item.openedQuantity !== undefined ? { openedQuantity: item.openedQuantity } : {}),
  ...(item.openedLevel !== undefined ? { openedLevel: item.openedLevel } : {}),
  ...(item.openedAt !== undefined ? { openedAt: item.openedAt } : {}),
  ...(item.isOpened !== undefined ? { isOpened: item.isOpened } : {}),
});

const sameLevels = (a: StockLevelSnapshot, b: StockLevelSnapshot) =>
  a.quantity === b.quantity && (a.openedQuantity ?? 0) === (b.openedQuantity ?? 0) &&
  (a.openedLevel ?? null) === (b.openedLevel ?? null);

const withLevels = (item: InventoryItem, s: StockLevelSnapshot): InventoryItem => {
  const out: InventoryItem = { ...item, quantity: s.quantity };
  for (const k of ['openedQuantity', 'openedLevel', 'openedAt', 'isOpened'] as const) {
    if (s[k] === undefined) delete out[k]; else (out as unknown as Record<string, unknown>)[k] = s[k];
  }
  return out;
};

export interface Consumption {
  item: InventoryItem;
  emptied: number;      // bobines terminées
  missingG: number;     // filament consommé au-delà du stock (stock épuisé)
}

/** Retire `grams` de filament d'un article. `rfidRemain` : % réel de la bobine RFID après l'impression. */
export const consumeFilament = (
  item: InventoryItem, grams: number, user: string, label: string, opts: { rfidRemain?: number | null; project?: string; now?: Date } = {},
): Consumption => {
  const now = opts.now ?? new Date();
  const w = spoolWeight(item);
  let q = item.quantity, k = getOpenedCount(item);
  let pool = k * w * (item.openedLevel ?? 100) / 100;
  let openedAt = item.openedAt;
  let left = Math.max(0, grams), emptied = 0;
  if (k === 0 && q > 0) { k = 1; pool = w; openedAt = now.toISOString(); }
  while (left > 0 && k > 0) {
    const take = Math.min(left, pool);
    pool -= take; left -= take;
    if (pool <= 0.5) {          // bobines entamées terminées : on entame la suivante s'il reste du filament à retirer
      q -= k; emptied += k; k = 0; pool = 0;
      if (left > 0.5 && q > 0) { k = 1; pool = w; openedAt = now.toISOString(); }
      else left = left > 0.5 ? left : 0;
    }
  }
  let level = k > 0 ? Math.min(100, Math.max(0, Math.round(pool / (k * w) * 100))) : undefined;
  // Bobine RFID seule entamée : le % mesuré par l'imprimante est plus fiable que le calcul
  if (k === 1 && opts.rfidRemain != null && opts.rfidRemain > 0 && opts.rfidRemain <= 100) level = opts.rfidRemain;

  const note = `${label} : ${grams.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} g` +
    (emptied ? ` · ${emptied} bobine${emptied > 1 ? 's' : ''} terminée${emptied > 1 ? 's' : ''}` : '') +
    (level !== undefined ? ` · bobine entamée à ${level} %` : '');
  const entry = { ...createHistoryEntry(StockMovementType.REMOVAL, emptied ? -emptied : 0, q, user, opts.project, now), note };
  const out: InventoryItem = {
    ...item, quantity: q, openedQuantity: k, isOpened: k > 0,
    lastUpdated: now.toISOString().split('T')[0], history: [...item.history, entry],
  };
  if (k > 0) { out.openedLevel = level; if (openedAt) out.openedAt = openedAt; }
  else { delete out.openedLevel; delete out.openedAt; }
  return { item: out, emptied, missingG: Math.round(left * 10) / 10 };
};

/** Remet `grams` de filament dans un article (annulation quand l'article a changé entre-temps) */
export const restoreFilament = (item: InventoryItem, grams: number): InventoryItem => {
  const w = spoolWeight(item);
  let q = item.quantity, k = getOpenedCount(item);
  if (k === 0) return item;   // plus aucune bobine entamée : impossible de savoir où remettre le filament
  const pool = k * w * (item.openedLevel ?? 100) / 100 + grams;
  const need = Math.max(k, Math.ceil(pool / w - 0.0005));
  q += need - k; k = need;
  const out: InventoryItem = { ...item, quantity: q, openedQuantity: k, isOpened: k > 0 };
  if (k > 0) out.openedLevel = Math.min(100, Math.round(pool / (k * w) * 100));
  return out;
};

export interface PlannedLine { use: FilamentUse; itemId: string; grams: number }

/** Applique les lignes validées : articles modifiés + enregistrement de la déduction (pour l'annulation) */
export const planDeduction = (
  job: PrintJob, lines: PlannedLine[], items: InventoryItem[], user: string, now = new Date(),
): { items: InventoryItem[]; deduction: StockDeduction; missing: Array<{ name: string; grams: number }> } => {
  const changed = new Map<string, InventoryItem>();
  const out: StockDeductionLine[] = [];
  const missing: Array<{ name: string; grams: number }> = [];
  const label = `Impression « ${job.job_name || 'sans nom'} » (${job.printer_name})`;
  for (const line of lines) {
    const base = changed.get(line.itemId) ?? items.find(i => i.id === line.itemId);
    if (!base || !(line.grams > 0)) continue;
    const before = snapshot(base);
    const r = consumeFilament(base, line.grams, user, label, {
      rfidRemain: line.use.uuid ? line.use.remain_end : null, project: job.project ?? undefined, now,
    });
    let item = r.item;
    const uuid = line.use.uuid ?? null;
    const linked = !!uuid && !(base.rfidSpools ?? []).includes(uuid);
    if (linked) item = { ...item, rfidSpools: [...(base.rfidSpools ?? []), uuid!].slice(-MAX_RFID_PER_ITEM) };
    changed.set(item.id, item);
    if (r.missingG > 0) missing.push({ name: item.name, grams: r.missingG });
    out.push({ item_id: item.id, item_name: item.name, grams: Math.round(line.grams * 10) / 10, slot: line.use.slot ?? null,
      uuid, linked, before, after: snapshot(item) });
  }
  return { items: [...changed.values()], deduction: { by: user, at: now.toISOString(), lines: out }, missing };
};

/** Annule une déduction : état d'avant si l'article n'a pas bougé depuis, sinon remise du filament */
export const planRevert = (deduction: StockDeduction, items: InventoryItem[], user: string, jobName: string, now = new Date()): InventoryItem[] => {
  const changed = new Map<string, InventoryItem>();
  // Ordre inverse : plusieurs lignes peuvent viser le même article
  for (const line of [...deduction.lines].reverse()) {
    const base = changed.get(line.item_id) ?? items.find(i => i.id === line.item_id);
    if (!base) continue;
    const exact = sameLevels(snapshot(base), line.after);
    let item = exact ? withLevels(base, line.before) : restoreFilament(base, line.grams);
    if (line.linked && line.uuid) item = { ...item, rfidSpools: (item.rfidSpools ?? []).filter(u => u !== line.uuid) };
    const restored = item.quantity - base.quantity;
    const entry = {
      ...createHistoryEntry(StockMovementType.ADDITION, restored, item.quantity, user, undefined, now),
      note: `Annulation de la déduction — impression « ${jobName || 'sans nom'} » : ${line.grams.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} g remis`,
    };
    changed.set(item.id, { ...item, lastUpdated: now.toISOString().split('T')[0], history: [...item.history, entry] });
  }
  return [...changed.values()];
};

/** Texte court de l'état d'un article : « 3 bobines dont 1 entamée à 62 % » */
export const describeStock = (s: StockLevelSnapshot) => {
  const k = Math.min(s.quantity, s.openedQuantity ?? (s.isOpened ? 1 : 0));
  const base = `${s.quantity} bobine${s.quantity > 1 ? 's' : ''}`;
  return k > 0 ? `${base} dont ${k} entamée${k > 1 ? 's' : ''}${s.openedLevel !== undefined ? ` à ${s.openedLevel} %` : ''}` : base;
};

/** Une impression a-t-elle du filament à déduire ? (pas encore déduite, et pas annulée sans consommation) */
export const needsDeduction = (job: PrintJob) =>
  !job.stock_deduction && deductionCandidates(job).some(f => (f.used_g ?? 0) > 0);
