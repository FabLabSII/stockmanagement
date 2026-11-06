import { describe, it, expect } from 'vitest';
import { Category, InventoryItem, StockAuditEntry, StockMovementType } from '../types';
import { actorName, canRestore, changedSince, describeChange, describeReason, planRestore } from './stockAudit';

const NOW = new Date('2026-11-06T16:00:00Z');
const item = (over: Partial<InventoryItem> = {}): InventoryItem => ({
  id: 'pla', name: 'Filament PLA Blanc', description: '', category: Category.CONSUMABLES, quantity: 3, minQuantity: 1,
  location: 'Réserve', lastUpdated: '2026-11-01', history: [], ...over,
});
const row = (over: Partial<StockAuditEntry> = {}): StockAuditEntry => ({
  id: 1, at: '2026-11-06T10:00:00Z', actor: 'lea@l.fr', item_id: 'pla', item_name: 'Filament PLA Blanc', action: 'update',
  before: { quantity: 3, openedQuantity: 1, openedLevel: 62, isOpened: true, minQuantity: 1 },
  after: { quantity: 3, openedQuantity: 1, openedLevel: 58, openedRemainingG: 580, isOpened: true, minQuantity: 1 },
  entry: { type: StockMovementType.REMOVAL, note: 'Impression « roue » (Bambu X1C 1) : 11,8 g' }, old_data: null, ...over,
});
const members = [{ id: '2', name: 'Léa', email: 'lea@l.fr', role: 'Membre', canManageStock: true }] as never;

describe('Journal du stock', () => {
  it('changements lisibles', () => {
    expect(describeChange(row())).toEqual(['Niveau 62 % → 58 %', 'Restant — → 580 g']);
    expect(describeChange(row({ before: { quantity: 3 }, after: { quantity: 2 } }))).toEqual(['Quantité 3 → 2']);
    expect(describeChange(row({ action: 'delete', before: { quantity: 4 }, after: null }))).toEqual(['Article supprimé (quantité 4)']);
    expect(describeReason(row())).toBe('Impression « roue » (Bambu X1C 1) : 11,8 g');
    expect(describeReason(row({ entry: { type: StockMovementType.REMOVAL, project: 'Robot' } }))).toBe('Retrait · projet : Robot');
    expect(describeReason(row({ entry: null }))).toBeNull();
  });

  it('auteur : nom du membre, sinon e-mail', () => {
    expect(actorName('LEA@l.fr', members)).toBe('Léa');
    expect(actorName('x@y.fr', members)).toBe('x@y.fr');
    expect(actorName('', members)).toBe('SQL Editor / service');
  });

  it('restauration de l\'état d\'avant', () => {
    const current = item({ openedQuantity: 1, openedLevel: 58, openedRemainingG: 580, isOpened: true });
    expect(changedSince(row(), [current])).toBe(false);
    const r = planRestore(row(), [current], 'Farid', 'Léa', NOW)!;
    expect([r.openedLevel, r.openedRemainingG, r.quantity]).toEqual([62, undefined, 3]);
    const h = r.history.at(-1)!;
    expect([h.type, h.quantityChange, h.user]).toEqual([StockMovementType.ADJUSTMENT, 0, 'Farid']);
    expect(h.note).toContain("Restauration de l'état d'avant la modification du 06/11/2026");
    expect(h.note).toContain('(Léa)');
  });

  it('article modifié depuis : signalé', () => {
    const later = item({ quantity: 2, openedQuantity: 1, openedLevel: 40, isOpened: true });
    expect(changedSince(row(), [later])).toBe(true);
    expect(planRestore(row(), [later], 'F', 'Léa', NOW)!.history.at(-1)!.quantityChange).toBe(1);
  });

  it('article supprimé : recréé', () => {
    const del = row({ action: 'delete', before: { quantity: 4 }, after: null, entry: null, old_data: item({ quantity: 4 }) });
    expect(canRestore(del, [])).toBe(true);
    expect(canRestore(del, [item()])).toBe(false);          // déjà recréé
    const r = planRestore(del, [], 'F', 'Léa', NOW)!;
    expect([r.id, r.quantity]).toEqual(['pla', 4]);
    expect(r.history.at(-1)!.note).toContain('article supprimé recréé');
  });

  it('création ou article disparu : rien à restaurer', () => {
    expect(canRestore(row({ action: 'insert', before: null }), [item()])).toBe(false);
    expect(canRestore(row(), [])).toBe(false);
  });
});
