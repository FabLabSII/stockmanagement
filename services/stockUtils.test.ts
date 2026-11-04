import { describe, it, expect } from 'vitest';
import { InventoryItem, Category, StockMovementType, StockStatus } from '../types';
import {
  getOpenedCount, applyStockMovement, openUnit, needsOrder, suggestedOrderQty,
  safePurchaseUrl, applyCount, needsRecount, daysSince, consumedInWindow,
  daysUntilStockout, isDormant, lastMovementDate, setOpenedLevel, equivalentUnits,
  expiryStatus, daysUntilExpiry, openedSinceDays, openedTooLong, hasConservationAlert,
  getStockStatus, matchesStatusFilter, sortItems, consumptionByProject, NO_PROJECT
} from './stockUtils';

const NOW = new Date('2026-10-01T12:00:00.000Z');

const makeItem = (over: Partial<InventoryItem> = {}): InventoryItem => ({
  id: 'x', name: 'PLA', description: '', category: Category.CONSUMABLES,
  quantity: 5, minQuantity: 2, location: 'Réserve', lastUpdated: '2026-01-01',
  history: [], ...over,
});

describe('entamés / non entamés', () => {
  it('compte les entamés, avec compat. isOpened', () => {
    expect(getOpenedCount(makeItem({ openedQuantity: 2 }))).toBe(2);
    expect(getOpenedCount(makeItem({ isOpened: true }))).toBe(1);
    expect(getOpenedCount(makeItem({ quantity: 1, openedQuantity: 3 }))).toBe(1);
  });

  it('retirer un entamé décrémente quantité et entamés', () => {
    const r = applyStockMovement(makeItem({ openedQuantity: 2 }), -1, 'Test', 'Projet A', true, NOW);
    expect(r.quantity).toBe(4);
    expect(r.openedQuantity).toBe(1);
    expect(r.history.at(-1)).toMatchObject({ type: StockMovementType.REMOVAL, quantityChange: -1, project: 'Projet A' });
  });

  it('retirer un non entamé ne touche pas aux entamés', () => {
    const r = applyStockMovement(makeItem({ openedQuantity: 2 }), -1, 'Test', undefined, false, NOW);
    expect(r.quantity).toBe(4);
    expect(r.openedQuantity).toBe(2);
  });

  it('ne descend pas sous zéro', () => {
    const item = makeItem({ quantity: 0 });
    expect(applyStockMovement(item, -1, 'Test', undefined, false, NOW)).toBe(item);
  });

  it('entamer une unité garde la quantité totale', () => {
    const r = openUnit(makeItem({ openedQuantity: 1 }), NOW);
    expect(r.quantity).toBe(5);
    expect(r.openedQuantity).toBe(2);
    const full = makeItem({ quantity: 2, openedQuantity: 2 });
    expect(openUnit(full, NOW)).toBe(full);
  });
});

describe('à commander', () => {
  it('détecte les articles au seuil ou en dessous', () => {
    expect(needsOrder(makeItem({ quantity: 2, minQuantity: 2 }))).toBe(true);
    expect(needsOrder(makeItem({ quantity: 3, minQuantity: 2 }))).toBe(false);
  });
  it('suggère de remonter à deux fois le seuil', () => {
    expect(suggestedOrderQty(makeItem({ quantity: 1, minQuantity: 3 }))).toBe(5);
    expect(suggestedOrderQty(makeItem({ quantity: 9, minQuantity: 3 }))).toBe(0);
  });
  it("n'accepte que les liens http(s)", () => {
    expect(safePurchaseUrl(makeItem({ purchaseUrl: ' https://shop.fr/pla ' }))).toBe('https://shop.fr/pla');
    expect(safePurchaseUrl(makeItem({ purchaseUrl: 'javascript:alert(1)' }))).toBeUndefined();
    expect(safePurchaseUrl(makeItem())).toBeUndefined();
  });
});

describe('inventaire physique', () => {
  it('sans écart : date le comptage, sans mouvement', () => {
    const r = applyCount(makeItem(), 5, 'Test', NOW);
    expect(r.quantity).toBe(5);
    expect(r.history).toHaveLength(0);
    expect(r.lastCountedAt).toBe(NOW.toISOString());
  });
  it('avec écart : ajuste et trace un mouvement Ajustement', () => {
    const r = applyCount(makeItem(), 3, 'Test', NOW);
    expect(r.quantity).toBe(3);
    expect(r.history.at(-1)).toMatchObject({ type: StockMovementType.ADJUSTMENT, quantityChange: -2, remainingQuantity: 3, project: 'Inventaire physique' });
  });
  it('borne les entamés au stock compté', () => {
    expect(applyCount(makeItem({ openedQuantity: 4 }), 2, 'Test', NOW).openedQuantity).toBe(2);
  });
  it('signale les articles à recompter', () => {
    expect(needsRecount(makeItem(), NOW)).toBe(true);
    expect(needsRecount(makeItem({ lastCountedAt: '2026-09-01T00:00:00Z' }), NOW)).toBe(false);
    expect(needsRecount(makeItem({ lastCountedAt: '2026-06-01T00:00:00Z' }), NOW)).toBe(true);
    expect(daysSince('2026-09-30T12:00:00Z', NOW)).toBe(1);
  });
});

const hist = (daysAgo: number, change: number, type = change > 0 ? StockMovementType.ADDITION : StockMovementType.REMOVAL) =>
  ({ id: String(Math.random()), date: new Date(NOW.getTime() - daysAgo * 86400000).toISOString(), type, quantityChange: change, remainingQuantity: 0, user: 'T' });

describe('consommation', () => {
  it('somme les retraits des 30 derniers jours seulement', () => {
    const item = makeItem({ history: [hist(40, -10), hist(20, -3), hist(5, -3), hist(3, 4)] });
    expect(consumedInWindow(item, NOW)).toBe(6);
  });
  it('estime les jours avant rupture', () => {
    // 6 unités / 30 j = 0,2 / j ; stock 5 → 25 j
    expect(daysUntilStockout(makeItem({ history: [hist(20, -3), hist(5, -3)] }), NOW)).toBe(25);
    expect(daysUntilStockout(makeItem(), NOW)).toBeNull();
  });
  it('repère les articles dormants, sans compter les ajustements', () => {
    const old = makeItem({ history: [hist(400, 5, StockMovementType.CREATION), hist(10, 0, StockMovementType.ADJUSTMENT)] });
    expect(lastMovementDate(old)).toBe(old.history[0].date);
    expect(isDormant(old, NOW)).toBe(true);
    expect(isDormant(makeItem({ history: [hist(400, 5), hist(30, -1)] }), NOW)).toBe(false);
    expect(isDormant(makeItem({ quantity: 0, history: [hist(400, 5)] }), NOW)).toBe(false);
  });
});

describe('niveau des entamés', () => {
  it('entamer la première unité part de 100 %', () => {
    expect(openUnit(makeItem(), NOW).openedLevel).toBe(100);
    expect(openUnit(makeItem({ openedQuantity: 1, openedLevel: 40 }), NOW).openedLevel).toBe(40);
  });
  it('finir la dernière unité entamée efface le niveau', () => {
    const r = applyStockMovement(makeItem({ openedQuantity: 1, openedLevel: 10 }), -1, 'T', undefined, true, NOW);
    expect(r.openedQuantity).toBe(0);
    expect(r.openedLevel).toBeUndefined();
  });
  it('borne et arrondit le niveau', () => {
    expect(setOpenedLevel(makeItem(), 130).openedLevel).toBe(100);
    expect(setOpenedLevel(makeItem(), -5).openedLevel).toBe(0);
    expect(setOpenedLevel(makeItem(), 33.4).openedLevel).toBe(33);
  });
  it('calcule les unités équivalentes', () => {
    expect(equivalentUnits(makeItem({ openedQuantity: 2, openedLevel: 25 }))).toBe(3.5);
    expect(equivalentUnits(makeItem({ openedQuantity: 2 }))).toBe(5);
  });
});

describe('conservation', () => {
  it('date l\'ouverture et l\'efface quand plus rien n\'est entamé', () => {
    const o = openUnit(makeItem(), NOW);
    expect(o.openedAt).toBe(NOW.toISOString());
    const later = new Date('2026-10-05T12:00:00Z');
    expect(openUnit(o, later).openedAt).toBe(NOW.toISOString()); // la plus ancienne reste
    const done = applyStockMovement({ ...o }, -1, 'T', undefined, true, later);
    expect(done.openedAt).toBeUndefined();
    expect(applyCount(makeItem({ openedQuantity: 1, openedAt: NOW.toISOString() }), 0, 'T', NOW).openedAt).toBeUndefined();
  });
  it('calcule l\'état de péremption', () => {
    expect(daysUntilExpiry(makeItem({ expiryDate: '2026-10-11' }), NOW)).toBe(10);
    expect(expiryStatus(makeItem({ expiryDate: '2026-09-30' }), NOW)).toBe('expired');
    expect(expiryStatus(makeItem({ expiryDate: '2026-10-01' }), NOW)).toBe('soon');
    expect(expiryStatus(makeItem({ expiryDate: '2026-12-31' }), NOW)).toBeNull();
    expect(expiryStatus(makeItem({ quantity: 0, expiryDate: '2026-09-01' }), NOW)).toBeNull();
  });
  it('alerte quand un produit est ouvert depuis trop longtemps', () => {
    const it = makeItem({ openedQuantity: 1, openedAt: '2026-08-01T12:00:00Z', maxOpenDays: 30 });
    expect(openedSinceDays(it, NOW)).toBe(61);
    expect(openedTooLong(it, NOW)).toBe(true);
    expect(openedTooLong({ ...it, maxOpenDays: 90 }, NOW)).toBe(false);
    expect(hasConservationAlert(it, NOW)).toBe(true);
    expect(openedSinceDays({ ...it, openedQuantity: 0 }, NOW)).toBeNull();
  });
});

describe('tri et filtres', () => {
  const a = makeItem({ id: 'a', name: 'écrou', quantity: 0, location: 'B' });
  const b = makeItem({ id: 'b', name: 'Arduino', quantity: 2, minQuantity: 2, location: 'A' });
  const c = makeItem({ id: 'c', name: 'vis', quantity: 9, location: 'A' });
  it('classe les statuts', () => {
    expect([a, b, c].map(i => getStockStatus(i))).toEqual([StockStatus.OUT_OF_STOCK, StockStatus.LOW_STOCK, StockStatus.IN_STOCK]);
    expect([a, b, c].filter(i => matchesStatusFilter(i, StockStatus.LOW_STOCK, NOW)).map(i => i.id)).toEqual(['b']);
    expect([a, b, c].filter(i => matchesStatusFilter(i, 'all', NOW))).toHaveLength(3);
    expect(matchesStatusFilter(makeItem({ expiryDate: '2026-09-01' }), 'conservation', NOW)).toBe(true);
  });
  it('trie sans tenir compte de la casse ni des accents, nom en départage', () => {
    expect(sortItems([c, a, b], 'name', 'asc').map(i => i.id)).toEqual(['b', 'a', 'c']);
    expect(sortItems([c, a, b], 'quantity', 'desc').map(i => i.id)).toEqual(['c', 'b', 'a']);
    expect(sortItems([a, c, b], 'location', 'asc').map(i => i.id)).toEqual(['b', 'c', 'a']);
  });
});

describe('consommation par projet', () => {
  const rem = (daysAgo: number, n: number, project?: string) => ({ ...hist(daysAgo, -n), ...(project ? { project } : {}) });
  const pla = makeItem({ id: 'pla', name: 'PLA', pricePerUnit: 20, history: [rem(5, 2, 'Robot 1ère'), rem(10, 1, ' robot  1ère '), rem(200, 4, 'Drone'), rem(3, 1)] });
  const ard = makeItem({ id: 'ard', name: 'Arduino', pricePerUnit: 25, history: [rem(2, 3, 'Robot 1ère'), hist(1, 5), { ...hist(1, -2, StockMovementType.ADJUSTMENT), project: 'Inventaire physique' }] });
  it('regroupe les retraits par projet en ignorant casse et espaces', () => {
    const r = consumptionByProject([pla, ard], 30, NOW);
    expect(r.map(g => g.project)).toEqual(['Robot 1ère', NO_PROJECT]);
    expect(r[0]).toMatchObject({ units: 6, cost: 3 * 20 + 3 * 25 });
    expect(r[0].items.map(i => [i.name, i.units])).toEqual([['PLA', 3], ['Arduino', 3]]);
  });
  it('ignore ajouts et ajustements, respecte la période', () => {
    expect(consumptionByProject([ard], 30, NOW)[0].units).toBe(3);
    expect(consumptionByProject([pla], null, NOW).map(g => g.project)).toEqual(['Drone', 'Robot 1ère', NO_PROJECT]);
  });
});

import { isStatusStale, withStaleAsOffline, measureSkew, upsertStatus } from './printerStatus';

describe('statut des imprimantes (pont Raspberry)', () => {
  const at = (minAgo: number, state = 'RUNNING') => ({
    serial: 's', name: 'A1', state, percent: 40, remaining_min: 20, nozzle_temp: 220, bed_temp: 60,
    updated_at: new Date(NOW.getTime() - minAgo * 60000).toISOString(),
  });
  it('considère un statut de plus de 3 min comme périmé', () => {
    expect(isStatusStale(at(1), NOW.getTime())).toBe(false);
    expect(isStatusStale(at(4), NOW.getTime())).toBe(true);
  });
  it('affiche OFFLINE au lieu d\'une impression fantôme', () => {
    expect(withStaleAsOffline([at(4)], NOW.getTime())[0]).toMatchObject({ state: 'OFFLINE', percent: 0, remaining_min: 0 });
    expect(withStaleAsOffline([at(1)], NOW.getTime())[0].state).toBe('RUNNING');
  });
});

describe('statut live robuste', () => {
  const row = (serial: string, state = 'IDLE') => ({
    serial, name: serial, state, percent: 0, remaining_min: 0, nozzle_temp: 0, bed_temp: 0, updated_at: NOW.toISOString(),
  });
  it('mesure le décalage d\'horloge de l\'appareil', () => {
    expect(measureSkew(NOW.toISOString(), NOW.getTime() + 150_000)).toBe(150_000);   // appareil en avance de 2 min 30
    expect(measureSkew(NOW.toISOString(), NOW.getTime() - 20_000)).toBe(-20_000);    // en retard
    expect(measureSkew(NOW.toISOString(), NOW.getTime() + 3 * 3600_000)).toBeNull(); // aberrant : ignoré
    expect(measureSkew('pas une date', NOW.getTime())).toBeNull();
  });
  it('un appareil en avance de 2 min 30 ne voit plus « hors ligne » à tort', () => {
    const p = { ...row('A1'), updated_at: new Date(NOW.getTime() - 60_000).toISOString() }; // écrit il y a 60 s
    const deviceNow = NOW.getTime() + 150_000;
    expect(isStatusStale(p, deviceNow)).toBe(true);            // sans correction : 3 min 30 → hors ligne
    expect(isStatusStale(p, deviceNow - 150_000)).toBe(false); // corrigé : 60 s
  });
  it('met à jour ou ajoute une imprimante', () => {
    const list = [row('A1'), row('X1')];
    expect(upsertStatus(list, row('X1', 'RUNNING')).map(p => p.state)).toEqual(['IDLE', 'RUNNING']);
    expect(upsertStatus(list, row('P1'))).toHaveLength(3);
  });
});
