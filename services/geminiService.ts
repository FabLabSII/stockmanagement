import { SupabaseClient } from '@supabase/supabase-js';
import { InventoryItem, Machine, LoanRecord, Reservation, MaintenanceTicket, Category, FabLabLocation } from '../types';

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

export const getFabLabAdvice = async (
  query: string,
  inventory: InventoryItem[],
  machines: Machine[],
  loans: LoanRecord[],
  reservations: Reservation[],
  maintenanceTickets: MaintenanceTicket[],
  supabase: SupabaseClient,
  history: ChatMessage[] = []
): Promise<string> => {
  // Inventaire
  const inventoryLines = inventory
    .map(i => {
      const desc = i.description?.trim();
      const stockNote = i.quantity <= i.minQuantity ? ', ⚠️ stock faible' : '';
      const price = i.pricePerUnit ? `, ~${i.pricePerUnit}€/u` : '';
      const updated = i.lastUpdated ? `, maj le ${i.lastUpdated.slice(0, 10)}` : '';
      return `- [${i.category}] ${i.name}${desc ? ` — ${desc}` : ''} (Qté: ${i.quantity}${stockNote}${price}${updated}, Emplacement: ${i.location})`;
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
    .map(r => `- ${r.machineName} — ${r.reservedBy} (${r.reservedClass}), du ${r.dateStart.slice(0, 10)} au ${r.dateEnd.slice(0, 10)}, objet: ${r.purpose} [${r.status}]`)
    .join('\n');

  // Mouvements de stock — 100 plus récents (toutes dates confondues)
  const recentMovements = inventory
    .flatMap(i => (i.history || []).map(h => ({ ...h, itemName: i.name })))
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
    .slice(0, 100);
  const movementLines = recentMovements
    .map(h => {
      const sign = h.quantityChange > 0 ? '+' : '';
      const project = h.project ? ` — ${h.project}` : '';
      return `- ${h.date.slice(0, 10)} | ${h.type} | ${h.itemName} : ${sign}${h.quantityChange} (reste: ${h.remainingQuantity}) par ${h.user}${project}`;
    })
    .join('\n');

  // Tous les tickets de maintenance, triés du plus récent au plus ancien (50 max)
  const sortedTickets = [...maintenanceTickets]
    .sort((a, b) => new Date(b.dateCreated).getTime() - new Date(a.dateCreated).getTime())
    .slice(0, 50);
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

  const context = [
    `=== INVENTAIRE ===\n${inventoryLines || 'Aucun article.'}`,
    `=== MACHINES ===\n${machineLines || 'Aucune machine.'}`,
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
