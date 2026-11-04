
import emailjs from '@emailjs/browser';
import { SupabaseClient } from '@supabase/supabase-js';
import { TeamMember, AppSettings } from '../types';

const APP_URL = 'https://fablabsii.web.app';
// Nom d'expéditeur de tous les mails EmailJS (aussi dans send-notification et le pont Raspberry)
export const MAIL_FROM_NAME = 'FabStock SII Lycée Brassens';

export const BROADCAST_ROLES: Array<'Admin' | 'Membre' | 'Stagiaire'> = ['Admin', 'Membre', 'Stagiaire'];

interface NotificationPayload {
  subject: string;
  message: string;
  details: string;
}

const getConfig = (settings?: AppSettings) => ({
  serviceId: (import.meta as any).env?.VITE_EMAILJS_SERVICE_ID || settings?.emailjsServiceId || '',
  templateId: (import.meta as any).env?.VITE_EMAILJS_TEMPLATE_ID || settings?.emailjsTemplateId || '',
  publicKey: (import.meta as any).env?.VITE_EMAILJS_PUBLIC_KEY || settings?.emailjsPublicKey || '',
});

const fmt = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' });

export interface NotificationResult { configured: boolean; sent: string[]; failed: string[]; error?: string }

// Client Supabase de l'application : les mails sont envoyés par la fonction Supabase « send-notification »,
// qui lit elle-même les adresses (les non-Admin ne les reçoivent plus dans leur navigateur).
let client: SupabaseClient | null = null;
export const configureNotifications = (supabase: SupabaseClient | null) => { client = supabase; };

// Ancien envoi direct depuis le navigateur : seulement si la fonction Supabase n'est pas encore déployée
const sendFromBrowser = async (recipients: TeamMember[], payload: NotificationPayload, settings?: AppSettings): Promise<NotificationResult> => {
  const { serviceId, templateId, publicKey } = getConfig(settings);
  if (!serviceId || !templateId || !publicKey) return { configured: false, sent: [], failed: recipients.map(r => r.name) };
  const targets = recipients.filter(r => r.email?.includes('@'));
  const results = await Promise.allSettled(targets.map(recipient =>
    emailjs.send(serviceId, templateId, {
      to_name: recipient.name, to_email: recipient.email, subject: payload.subject, message: payload.message,
      details: payload.details, app_url: APP_URL, from_name: MAIL_FROM_NAME,
    }, publicKey)));
  const sent = targets.filter((_, i) => results[i].status === 'fulfilled').map(r => r.name);
  return { configured: true, sent, failed: recipients.map(r => r.name).filter(n => !sent.includes(n)) };
};

/** Envoie une notification à une liste de membres. Ne lève jamais d'erreur ;
 *  renvoie les noms des destinataires atteints. */
export const sendNotification = async (
  recipients: TeamMember[],
  payload: NotificationPayload,
  settings?: AppSettings
): Promise<NotificationResult> => {
  if (recipients.length === 0) return { configured: true, sent: [], failed: [] };
  if (!client) return sendFromBrowser(recipients, payload, settings);
  try {
    const { data, error } = await client.functions.invoke('send-notification', {
      body: { recipientIds: recipients.map(r => r.id), ...payload },
    });
    if (error) {
      const status = (error as { context?: { status?: number } }).context?.status;
      if (status === 404) return sendFromBrowser(recipients, payload, settings); // fonction pas encore déployée
      let detail = error.message;
      try { detail = (await (error as { context: Response }).context.json()).error ?? detail; } catch { /* corps illisible */ }
      return { configured: !/non configuré/.test(detail), sent: [], failed: recipients.map(r => r.name), error: detail };
    }
    return { configured: true, sent: data?.sent ?? [], failed: data?.failed ?? [], error: data?.error };
  } catch (e) {
    return { configured: true, sent: [], failed: recipients.map(r => r.name), error: (e as Error).message };
  }
};

/** Retourne les membres selon leurs rôles */
export const byRole = (
  members: TeamMember[],
  roles: Array<'Admin' | 'Membre' | 'Stagiaire' | 'Élève'>
) => members.filter(m => roles.includes(m.role));

/** Cherche un membre par son nom (insensible à la casse) */
export const findByName = (members: TeamMember[], name: string) =>
  members.find(m => m.name.toLowerCase() === name.toLowerCase());

// ─── Builders de notifications ────────────────────────────────────────────────

export const notifyReservationConfirmed = (
  member: TeamMember, machineName: string, dateStart: string, dateEnd: string, settings?: AppSettings
) => sendNotification([member], {
  subject: `✅ Réservation confirmée — ${machineName}`,
  message: `Votre réservation sur la machine "${machineName}" a été confirmée par un administrateur.`,
  details: `Machine : ${machineName}\nDébut   : ${fmt(dateStart)}\nFin     : ${fmt(dateEnd)}`,
}, settings);

export const notifyReservationCancelled = (
  member: TeamMember, machineName: string, dateStart: string, settings?: AppSettings
) => sendNotification([member], {
  subject: `❌ Réservation annulée — ${machineName}`,
  message: `Votre réservation sur la machine "${machineName}" a été annulée.`,
  details: `Machine : ${machineName}\nCréneau : ${fmt(dateStart)}\n\nContactez un administrateur pour plus d'informations.`,
}, settings);

export const notifyMachineMaintenance = (
  recipients: TeamMember[], machineName: string, description: string, settings?: AppSettings
) => sendNotification(recipients, {
  subject: `🔧 Machine en maintenance — ${machineName}`,
  message: `La machine "${machineName}" est temporairement indisponible pour maintenance.`,
  details: `Machine : ${machineName}\nMotif   : ${description}\n\nVos réservations sur cet équipement peuvent être impactées.`,
}, settings);

export const notifyMachineRestored = (
  recipients: TeamMember[], machineName: string, settings?: AppSettings
) => sendNotification(recipients, {
  subject: `✅ Machine remise en service — ${machineName}`,
  message: `La machine "${machineName}" est à nouveau opérationnelle.`,
  details: `Machine : ${machineName}\nStatut  : Opérationnelle`,
}, settings);

export const notifyTicketAssigned = (
  member: TeamMember, machineName: string, description: string, settings?: AppSettings
) => sendNotification([member], {
  subject: `📋 Ticket maintenance assigné — ${machineName}`,
  message: `Un ticket de maintenance vous a été assigné sur la machine "${machineName}".`,
  details: `Machine     : ${machineName}\nDescription : ${description}\n\nMerci de traiter cette demande dès que possible.`,
}, settings);

export const notifyTicketClosed = (
  admins: TeamMember[], machineName: string, performedBy: string, notes: string, settings?: AppSettings
) => sendNotification(admins, {
  subject: `✅ Maintenance clôturée — ${machineName}`,
  message: `Le ticket de maintenance sur "${machineName}" a été clôturé.`,
  details: `Machine      : ${machineName}\nRéalisé par  : ${performedBy}\nRapport      : ${notes || 'Aucun commentaire'}`,
}, settings);

export const notifyStockRestored = (
  recipients: TeamMember[], itemName: string, newQty: number, settings?: AppSettings, performedBy?: string
) => sendNotification(recipients, {
  subject: `📦 Stock reconstitué — ${itemName}`,
  message: `L'article "${itemName}" est à nouveau disponible en stock.`,
  details: `Article        : ${itemName}\nStock actuel   : ${newQty} unité(s)${performedBy ? `\nRéalisé par    : ${performedBy}` : ''}`,
}, settings);

export const notifyLowStock = (
  recipients: TeamMember[], itemName: string, qty: number, minQty: number, settings?: AppSettings, performedBy?: string
) => sendNotification(recipients, {
  subject: `⚠️ Stock faible — ${itemName}`,
  message: `Le stock de "${itemName}" est passé sous le seuil d'alerte.`,
  details: `Article       : ${itemName}\nStock actuel  : ${qty} unité(s)\nSeuil minimum : ${minQty} unité(s)${performedBy ? `\nMouvement par  : ${performedBy}` : ''}\n\nPensez à passer commande.`,
}, settings);

export const notifyLoanCreated = (
  member: TeamMember, itemName: string, qty: number, expectedReturn: string, settings?: AppSettings
) => sendNotification([member], {
  subject: `📤 Prêt enregistré — ${itemName}`,
  message: `Un prêt a été enregistré en votre nom.`,
  details: `Article       : ${itemName}\nQuantité      : ${qty}\nRetour prévu  : ${fmtDate(expectedReturn)}\n\nMerci de restituer le matériel à la date indiquée.`,
}, settings);

export const notifyLoanOverdue = (
  admins: TeamMember[], borrowerName: string, itemName: string, expectedReturn: string, settings?: AppSettings
) => sendNotification(admins, {
  subject: `🚨 Prêt en retard — ${itemName}`,
  message: `Le prêt de "${itemName}" emprunté par ${borrowerName} n'a pas été rendu à temps.`,
  details: `Article       : ${itemName}\nEmprunteur    : ${borrowerName}\nRetour prévu  : ${fmtDate(expectedReturn)}\n\nVeuillez contacter l'emprunteur.`,
}, settings);

export const notifyReservationCreated = (
  recipients: TeamMember[], reservedBy: string, machineName: string, dateStart: string, dateEnd: string, settings?: AppSettings
) => sendNotification(recipients, {
  subject: `📅 Nouvelle réservation — ${machineName}`,
  message: `${reservedBy} a réservé la machine "${machineName}".`,
  details: `Machine      : ${machineName}\nRéservé par  : ${reservedBy}\nDébut        : ${fmt(dateStart)}\nFin          : ${fmt(dateEnd)}`,
}, settings);

export const notifyReservationEnded = (
  member: TeamMember, machineName: string, settings?: AppSettings
) => sendNotification([member], {
  subject: `🏁 Réservation terminée — ${machineName}`,
  message: `Votre réservation sur la machine "${machineName}" est maintenant terminée.`,
  details: `Machine : ${machineName}\nStatut  : Terminée`,
}, settings);

export const notifyLoanDueTomorrow = (
  admins: TeamMember[], borrowerName: string, itemName: string, expectedReturn: string, settings?: AppSettings
) => sendNotification(admins, {
  subject: `⏰ Rappel J-1 — ${itemName}`,
  message: `Le prêt de "${itemName}" emprunté par ${borrowerName} doit être rendu demain.`,
  details: `Article       : ${itemName}\nEmprunteur    : ${borrowerName}\nRetour prévu  : ${fmtDate(expectedReturn)}\n\nPensez à rappeler l'emprunteur.`,
}, settings);
