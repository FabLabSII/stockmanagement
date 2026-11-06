import { useCallback, useEffect, useState } from 'react';
import { SupabaseClient } from '@supabase/supabase-js';
import { InventoryItem, StockAuditEntry, StockAuditFields, StockMovementType, TeamMember } from '../types';
import { createHistoryEntry } from './stockUtils';

// Journal du stock : chaque changement de quantité, d'entamés, de niveau ou de grammes est enregistré par la
// base (supabase/migrations/20261106140000_stock_audit.sql). Lecture réservée au superadmin, qui peut
// restaurer l'état d'un article avant n'importe quelle modification.

export const AUDIT_LIMIT = 500;

export const useStockAudit = (supabase: SupabaseClient | null | undefined, enabled: boolean) => {
  const [rows, setRows] = useState<StockAuditEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    if (!supabase || !enabled) return;
    setLoading(true);
    const { data, error: e } = await supabase.from('stock_audit').select('*').order('at', { ascending: false }).limit(AUDIT_LIMIT);
    setLoading(false);
    if (e) { setError(/stock_audit/.test(e.message) ? 'Journal non activé : appliquer la migration 20261106140000_stock_audit.sql' : e.message); return; }
    setError(null);
    setRows((data ?? []) as StockAuditEntry[]);
  }, [supabase, enabled]);
  useEffect(() => { reload(); }, [reload]);
  return { rows, loading, error, reload };
};

const g = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} g`;
const show = (v: unknown, unit = '') => (v === undefined || v === null ? '—' : `${v}${unit}`);

/** Changements lisibles : « Quantité 3 → 2 », « Niveau 62 % → 58 % »… */
export const describeChange = (r: Pick<StockAuditEntry, 'action' | 'before' | 'after'>): string[] => {
  if (r.action === 'insert') return [`Article créé (quantité ${show(r.after?.quantity)})`];
  if (r.action === 'delete') return [`Article supprimé (quantité ${show(r.before?.quantity)})`];
  const b: StockAuditFields = r.before ?? { quantity: 0 }, a: StockAuditFields = r.after ?? { quantity: 0 };
  const out: string[] = [];
  if (b.quantity !== a.quantity) out.push(`Quantité ${show(b.quantity)} → ${show(a.quantity)}`);
  if ((b.openedQuantity ?? 0) !== (a.openedQuantity ?? 0)) out.push(`Entamés ${b.openedQuantity ?? 0} → ${a.openedQuantity ?? 0}`);
  if (b.openedLevel !== a.openedLevel) out.push(`Niveau ${show(b.openedLevel, ' %')} → ${show(a.openedLevel, ' %')}`);
  if (b.openedRemainingG !== a.openedRemainingG) {
    out.push(`Restant ${b.openedRemainingG != null ? g(b.openedRemainingG) : '—'} → ${a.openedRemainingG != null ? g(a.openedRemainingG) : '—'}`);
  }
  if (b.minQuantity !== a.minQuantity) out.push(`Seuil d'alerte ${show(b.minQuantity)} → ${show(a.minQuantity)}`);
  return out.length ? out : ['Mouvement enregistré (stock inchangé)'];
};

/** Motif lisible : note de l'historique (déduction, pesée…), sinon type de mouvement et projet */
export const describeReason = (r: Pick<StockAuditEntry, 'entry'>): string | null => {
  const e = r.entry;
  if (!e) return null;
  return [e.note || e.type, e.project ? `projet : ${e.project}` : null].filter(Boolean).join(' · ') || null;
};

const STOCK_KEYS = ['quantity', 'openedQuantity', 'openedLevel', 'openedRemainingG', 'isOpened', 'openedAt', 'minQuantity'] as const;
const pick = (x: Partial<InventoryItem> | StockAuditFields | null | undefined) =>
  JSON.stringify(STOCK_KEYS.map(k => (x as Record<string, unknown> | null | undefined)?.[k] ?? null));

/** L'article a-t-il changé depuis cette modification ? (la restauration annulera aussi les suivantes) */
export const changedSince = (r: StockAuditEntry, items: InventoryItem[]) => {
  const item = items.find(i => i.id === r.item_id);
  if (r.action === 'delete') return !!item;
  return !item || pick(item) !== pick(r.after);
};

export const canRestore = (r: StockAuditEntry, items: InventoryItem[]) =>
  (r.action === 'update' && !!r.before && items.some(i => i.id === r.item_id)) ||
  (r.action === 'delete' && !!r.old_data && !items.some(i => i.id === r.item_id));

const fmtDate = (iso: string) => new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Article restauré tel qu'il était avant la modification `r` (nouvelle ligne d'historique, elle-même journalisée) */
export const planRestore = (r: StockAuditEntry, items: InventoryItem[], user: string, actorName: string, now = new Date()): InventoryItem | null => {
  if (!canRestore(r, items)) return null;
  const label = `Restauration de l'état d'avant la modification du ${fmtDate(r.at)} (${actorName})`;
  if (r.action === 'delete') {
    const old = r.old_data!;
    const entry = { ...createHistoryEntry(StockMovementType.ADJUSTMENT, 0, old.quantity, user, undefined, now), note: `${label} : article supprimé recréé` };
    return { ...old, lastUpdated: now.toISOString().split('T')[0], history: [...(old.history ?? []), entry] };
  }
  const item = items.find(i => i.id === r.item_id)!;
  const before = r.before!;
  const out: InventoryItem = { ...item };
  for (const k of STOCK_KEYS) {
    const v = (before as unknown as Record<string, unknown>)[k];
    if (v === undefined || v === null) delete (out as unknown as Record<string, unknown>)[k];
    else (out as unknown as Record<string, unknown>)[k] = v;
  }
  if (out.minQuantity === undefined) out.minQuantity = item.minQuantity;
  const entry = { ...createHistoryEntry(StockMovementType.ADJUSTMENT, out.quantity - item.quantity, out.quantity, user, undefined, now), note: label };
  return { ...out, lastUpdated: now.toISOString().split('T')[0], history: [...item.history, entry] };
};

/** Nom de l'auteur (membre de l'équipe), sinon son e-mail */
export const actorName = (email: string | null, members: TeamMember[]) => {
  if (!email) return 'SQL Editor / service';
  return members.find(m => m.email?.toLowerCase() === email.toLowerCase())?.name ?? email;
};
