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
      return `- [${i.category}] ${i.name}${desc ? ` — ${desc}` : ''} (Qté: ${i.quantity}${stockNote}${price}, Emplacement: ${i.location})`;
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
    .map(l => `- ${l.itemName} x${l.quantity} — emprunté par ${l.borrowerName} (${l.borrowerClass}), retour prévu le ${l.expectedReturn.slice(0, 10)}`)
    .join('\n');

  // Réservations en cours ou à venir
  const activeReservations = reservations.filter(r => r.status !== 'Terminée' && r.status !== 'Annulée');
  const reservationLines = activeReservations
    .map(r => `- ${r.machineName} — ${r.reservedBy} (${r.reservedClass}), du ${r.dateStart.slice(0, 10)} au ${r.dateEnd.slice(0, 10)}, objet: ${r.purpose} [${r.status}]`)
    .join('\n');

  // Tickets de maintenance ouverts
  const openTickets = maintenanceTickets.filter(t => t.status !== 'Done');
  const ticketLines = openTickets
    .map(t => `- ${t.machineName} [${t.type}, ${t.status}] — ${t.description} (depuis ${t.dateCreated.slice(0, 10)})`)
    .join('\n');

  const context = [
    `=== INVENTAIRE ===\n${inventoryLines || 'Aucun article.'}`,
    `=== MACHINES ===\n${machineLines || 'Aucune machine.'}`,
    activeLoans.length  ? `=== PRÊTS EN COURS ===\n${loanLines}` : '',
    activeReservations.length ? `=== RÉSERVATIONS EN COURS / À VENIR ===\n${reservationLines}` : '',
    openTickets.length  ? `=== MAINTENANCE EN COURS ===\n${ticketLines}` : '',
  ].filter(Boolean).join('\n\n');

  const { data, error } = await supabase.functions.invoke('groq-proxy', {
    body: {
      action: 'chat',
      query,
      context,
      locations: Object.values(FabLabLocation).join(', '),
      history,
    },
  });

  if (error) return `Erreur : ${error.message}`;
  if (data?.error) return `Erreur : ${data.error}`;
  return data?.content || "Désolé, je n'ai pas pu générer de réponse.";
};
