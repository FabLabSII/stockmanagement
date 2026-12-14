import { SupabaseClient } from '@supabase/supabase-js';
import { InventoryItem, Machine, LoanRecord, Reservation, MaintenanceTicket, Category, FabLabLocation, PrintJob, PrinterStatus } from '../types';
import { ACTIVE_PRINT_STATES } from './printerStatus';
import { needsDeduction } from './filamentStock';
import { modelTitle, objectsText } from './jobMeta';

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export const analyzeItemText = async (text: string, supabase: SupabaseClient): Promise<any> => {
  const { data, error } = await supabase.functions.invoke('groq-proxy', {
    body: {
      action: 'analyze',
      text,
      categories: Object.values(Category).join(', '),
      locations: Object.values(FabLabLocation).join(', '),
    },
  });

  if (error) throw new Error(error.message);
  if (data?.error) throw new Error(data.error);
  return JSON.parse(data.content || '{}');
};

export interface UsageGuideData {
  utilite: string;
  niveau: string;
  securite: string;
  consommables: string;
  marcheASuivre: string;
  apresUtilisation: string;
}

export const GUIDE_SECTIONS: { key: keyof UsageGuideData; label: string; placeholder: string; color: string }[] = [
  { key: 'utilite',         label: 'Utilité & Cas d\'usage',  placeholder: 'Impression 3D FDM, prototypes, pièces mécaniques, maquettes…',        color: 'indigo' },
  { key: 'niveau',          label: 'Niveau & Prérequis',      placeholder: 'Débutant avec formation initiale. Maîtrise de Bambu Studio requise…',   color: 'violet' },
  { key: 'securite',        label: 'Sécurité & EPI',          placeholder: 'Ne pas laisser sans surveillance. Attention : buse à 200°C…',           color: 'rose'   },
  { key: 'consommables',    label: 'Consommables',             placeholder: 'Filament PLA/PETG 1.75mm. Adhésif plateau. Spatule de retrait…',        color: 'amber'  },
  { key: 'marcheASuivre',   label: 'Marche à suivre',         placeholder: '1. Vérifier le plateau\n2. Charger le filament\n3. Lancer l\'impression…', color: 'emerald'},
  { key: 'apresUtilisation',label: 'Après utilisation',       placeholder: 'Retirer la pièce. Nettoyer le plateau. Ranger le filament…',             color: 'slate'  },
];

export const parseUsageGuide = (raw: string | undefined): UsageGuideData | null => {
  if (!raw?.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && 'utilite' in parsed) return parsed as UsageGuideData;
  } catch {}
  return null;
};

export const serializeUsageGuide = (data: UsageGuideData): string => JSON.stringify(data);

export const generateUsageGuide = async (
  machine: { name: string; model?: string; notes?: string },
  partialGuide: Partial<UsageGuideData>,
  supabase: SupabaseClient
): Promise<UsageGuideData> => {
  const { data, error } = await supabase.functions.invoke('groq-proxy', {
    body: {
      action: 'generate-usage-guide',
      machineName: machine.name,
      machineModel: machine.model || '',
      machineNotes: machine.notes || '',
      partialGuide,
    },
  });

  if (error) throw new Error(error.message);
  if (data?.error) throw new Error(data.error);

  const result = JSON.parse(data.content || '{}');
  return {
    utilite:          result.utilite          || '',
    niveau:           result.niveau           || '',
    securite:         result.securite         || '',
    consommables:     result.consommables     || '',
    marcheASuivre:    result.marcheASuivre    || '',
    apresUtilisation: result.apresUtilisation || '',
  };
};

const parisDate = (iso: string) => new Date(iso).toLocaleString('fr-FR', {
  timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
});

/** État en direct d'une imprimante, en clair pour l'assistant */
const printerState = (p: PrinterStatus) => {
  switch (p.state) {
    case 'RUNNING': return `en impression (${p.percent} %${p.remaining_min > 0 ? `, environ ${p.remaining_min} min restantes` : ''})`;
    case 'PAUSED': return 'en pause (impression suspendue)';
    case 'PREPARE': case 'SLICING': case 'INIT': return 'préparation d\'une impression';
    case 'IDLE': case 'FINISH': return 'libre';
    case 'FAILED': return 'libre (dernière impression interrompue : échouée ou arrêtée)';
    case 'OFFLINE': return 'hors ligne (pont du FabLab sans nouvelles)';
    case 'AUTH_ERROR': return 'code d\'accès changé : un Admin doit le saisir (Machines)';
    default: return p.state;
  }
};

const RESULT_TEXT: Record<PrintJob['result'], string> = { finished: 'terminée', failed: 'échouée', cancelled: 'annulée' };

/** Imprimantes 3D et impressions, en lignes de texte pour le contexte de l'assistant */
export const printContext = (printJobs: PrintJob[], printers: PrinterStatus[], now = Date.now(), max = 20) => {
  const printerLines = printers.map(p => {
    const active = ACTIVE_PRINT_STATES.includes(p.state);
    const objects = objectsText(p.job_meta);
    const piece = p.job_name && p.state !== 'OFFLINE'
      ? `, ${active ? 'pièce en cours' : 'dernière pièce'} : ${p.job_name}${objects ? ` (objets : ${objects})` : ''}` : '';
    return `- ${p.name} — ${printerState(p)}${piece}`;
  }).join('\n');

  const sorted = [...printJobs].sort((a, b) => b.ended_at.localeCompare(a.ended_at));
  const since = now - 7 * 24 * 3600 * 1000;
  const week = sorted.filter(j => new Date(j.ended_at).getTime() >= since);
  const toDeduct = sorted.filter(needsDeduction);
  const summary = `Impressions archivées : ${sorted.length} au total ; ${week.length} ces 7 derniers jours`
    + ` (dont ${week.filter(j => j.result === 'failed').length} échouée(s), ${week.filter(j => j.result === 'cancelled').length} annulée(s))`
    + ` ; ${toDeduct.length} à déduire du stock${toDeduct.length ? ` (${toDeduct.slice(0, 5).map(j => j.job_name || 'sans nom').join(', ')})` : ''}.`;

  const jobLines = sorted.slice(0, max).map(j => {
    const min = j.started_at ? Math.max(0, Math.round((new Date(j.ended_at).getTime() - new Date(j.started_at).getTime()) / 60000)) : null;
    const who = j.launched_by || j.reserved_by;
    const objects = objectsText(j.job_meta);
    const title = modelTitle(j.job_name, j.job_meta);
    return '- ' + [
      `${parisDate(j.ended_at)} | ${j.printer_name} | ${j.job_name || 'sans nom'}${title ? ` (modèle : ${title})` : ''} | ${RESULT_TEXT[j.result]}${min != null ? ` en ${min} min` : ''}`,
      j.project && `projet : ${j.project}${j.class_name ? ` (${j.class_name})` : ''}`,
      who && `lancée par ${who}${j.reservation_id ? ' (réservation)' : ''}`,
      j.makers && `élèves : ${j.makers}`,
      j.filament_g != null && `${String(j.filament_g).replace('.', ',')} g${j.material ? ` de ${j.material}` : ''}`,
      objects && `objets : ${objects}`,
      j.stock_deduction ? 'filament déduit du stock' : needsDeduction(j) ? 'filament à déduire du stock' : null,
      j.photos?.length ? `${j.photos.length} photo(s)` : null,
      j.notes && `remarques : ${j.notes.slice(0, 120)}`,
    ].filter(Boolean).join(' ; ');
  }).join('\n');

  return { printerLines, summary, jobLines };
};

export const getFabLabAdvice = async (
  query: string,
  inventory: InventoryItem[],
  machines: Machine[],
  loans: LoanRecord[],
  reservations: Reservation[],
  maintenanceTickets: MaintenanceTicket[],
  supabase: SupabaseClient,
  history: ChatMessage[] = [],
  printJobs: PrintJob[] = [],
  printers: PrinterStatus[] = [],
): Promise<string> => {
  // Inventaire
  const inventoryLines = inventory
    .map(i => {
      const desc = i.description?.trim();
      const stockNote = i.quantity <= i.minQuantity ? ', ⚠️ stock faible' : '';
      const price = i.pricePerUnit ? `, ~${i.pricePerUnit}€/u` : '';
      const updated = i.lastUpdated ? `, maj le ${i.lastUpdated.slice(0, 10)}` : '';
      const brand = i.brand ? `, marque: ${i.brand}` : '';
      const color = i.color ? `, variante: ${i.color}` : '';
      const reference = i.reference ? `, réf: ${i.reference}` : '';
      const opened = i.openedQuantity !== undefined
        ? `, dont ${i.openedQuantity} entamé${i.openedQuantity !== 1 ? 's' : ''} / ${i.quantity - i.openedQuantity} non entamé${(i.quantity - i.openedQuantity) !== 1 ? 's' : ''}`
        : (i.isOpened ? ', entamé' : '');
      return `- [${i.category}] ${i.name}${desc ? ` — ${desc}` : ''}${brand}${color}${reference} (Qté: ${i.quantity}${opened}${stockNote}${price}${updated}, Emplacement: ${i.location})`;
    })
    .join('\n');

  // Machines
  const machineLines = machines
    .map(m => {
      const notes = m.notes?.trim();
      return `- ${m.name}${m.model ? ` (${m.model})` : ''} — ${m.status}, ${m.location}${notes ? ` — ${notes}` : ''}`;
    })
    .join('\n');

  // Prêts actifs (non rendus)
  const activeLoans = loans.filter(l => !l.returnedAt);
  const loanLines = activeLoans
    .map(l => {
      const since = l.dateOut ? `, sorti le ${l.dateOut.slice(0, 10)}` : '';
      const mgr = l.managedBy ? `, géré par ${l.managedBy}` : '';
      const notes = l.notes?.trim() ? ` — ${l.notes.trim()}` : '';
      return `- ${l.itemName} x${l.quantity} — emprunté par ${l.borrowerName} (${l.borrowerClass})${since}, retour prévu le ${l.expectedReturn.slice(0, 10)}${mgr}${notes}`;
    })
    .join('\n');

  // Réservations en cours ou à venir
  const activeReservations = reservations.filter(r => r.status !== 'Terminée' && r.status !== 'Annulée');
  const reservationLines = activeReservations
    .map(r => `- ${r.machineName} — ${r.reservedBy} (${r.reservedClass}), du ${r.dateStart.replace('T', ' à ')} au ${r.dateEnd.replace('T', ' à ')}, objet: ${r.purpose} [${r.status}]`)
    .join('\n');

  // Mouvements de stock — 20 plus récents (toutes dates confondues)
  const recentMovements = inventory
    .flatMap(i => (i.history || []).map(h => ({ ...h, itemName: i.name })))
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
    .slice(0, 20);
  const movementLines = recentMovements
    .map(h => {
      const sign = h.quantityChange > 0 ? '+' : '';
      const project = h.project ? ` — ${h.project}` : '';
      return `- ${h.date.slice(0, 10)} | ${h.type} | ${h.itemName} : ${sign}${h.quantityChange} (reste: ${h.remainingQuantity}) par ${h.user}${project}`;
    })
    .join('\n');

  // Tous les tickets de maintenance, triés du plus récent au plus ancien (10 max)
  const sortedTickets = [...maintenanceTickets]
    .sort((a, b) => new Date(b.dateCreated).getTime() - new Date(a.dateCreated).getTime())
    .slice(0, 10);
  const ticketLines = sortedTickets
    .map(t => {
      const performer = t.performedBy ? `, réalisé par : ${t.performedBy}` : '';
      const parts = t.partsUsed?.trim() ? `, pièces : ${t.partsUsed.trim()}` : '';
      const cost = t.cost != null ? `, coût : ${t.cost}€` : '';
      const resolution = t.resolutionDate ? `, clôturé le ${t.resolutionDate.slice(0, 10)}` : '';
      const notes = t.notes?.trim() ? ` — ${t.notes.trim()}` : '';
      return `- ${t.machineName} [${t.type}, ${t.status}] — ${t.description} (créé le ${t.dateCreated.slice(0, 10)}${resolution}${performer}${parts}${cost})${notes}`;
    })
    .join('\n');

  const prints = printContext(printJobs, printers);
  const context = [
    `=== INVENTAIRE ===\n${inventoryLines || 'Aucun article.'}`,
    `=== MACHINES ===\n${machineLines || 'Aucune machine.'}`,
    `=== IMPRIMANTES 3D — ÉTAT EN DIRECT ===\n${prints.printerLines || 'Aucune donnée du pont du FabLab.'}`,
    `=== IMPRESSIONS 3D RÉCENTES (Activité machines, 20 dernières) ===\n${prints.summary}\n${prints.jobLines || 'Aucune impression archivée.'}`,
    `=== HISTORIQUE DES MOUVEMENTS DE STOCK ===\n${movementLines || 'Aucun mouvement enregistré.'}`,
    `=== PRÊTS EN COURS ===\n${loanLines || 'Aucun prêt en cours.'}`,
    `=== RÉSERVATIONS EN COURS / À VENIR ===\n${reservationLines || 'Aucune réservation en cours ou à venir.'}`,
    `=== TICKETS DE MAINTENANCE ===\n${ticketLines || 'Aucun ticket de maintenance.'}`,
  ].join('\n\n');

  const { data, error } = await supabase.functions.invoke('groq-proxy', {
    body: {
      action: 'chat',
      query,
      context,
      locations: Object.values(FabLabLocation).join(', '),
      history,
    },
  });

  if (error) {
    if (error.message?.includes('non-2xx')) return "Le service IA est temporairement indisponible. Réessayez dans quelques secondes.";
    return `Erreur : ${error.message}`;
  }
  if (data?.error) return `Erreur : ${data.error}`;
  return data?.content || "Désolé, je n'ai pas pu générer de réponse.";
};
