import { describe, it, expect } from 'vitest';
import { Category, FilamentUse, InventoryItem, PrintJob, StockMovementType } from '../types';
import {
  colorName, consumeFilament, deductionCandidates, describeStock, isFilamentItem, itemSwatch, needsDeduction,
  planDeduction, planRevert, rankItems, restoreFilament, shortStock, spoolName, suggestItem, usedFilaments,
} from './filamentStock';
import { applyStockMovement, openUnit, setOpenedLevel } from './stockUtils';
import { calibrateByWeight, openedGrams } from './filamentStock';

const NOW = new Date('2026-11-06T10:00:00Z');
const item = (over: Partial<InventoryItem> = {}): InventoryItem => ({
  id: 'pla-rouge', name: 'Filament PLA Basic Rouge', description: 'Bobine 1 kg', category: Category.CONSUMABLES,
  quantity: 3, minQuantity: 1, location: 'Réserve', lastUpdated: '2026-11-01', brand: 'Bambu Lab', color: 'Rouge',
  history: [], ...over,
});
const use = (over: Partial<FilamentUse> = {}): FilamentUse => ({
  slot: 'A1', type: 'PLA', brand: 'PLA Basic', color: 'C12E1F', uuid: null, weight: 1000,
  remain_start: null, remain_end: null, used_g: 12.5, used_m: 4.2, source: 'fichier', ...over,
});
const job = (over: Partial<PrintJob> = {}): PrintJob => ({
  id: 7, printer_serial: 'X1', printer_name: 'Bambu X1C', job_name: 'roue', result: 'finished',
  started_at: '2026-11-06T08:00:00Z', ended_at: '2026-11-06T09:00:00Z', error_code: null,
  reservation_id: null, reserved_by: null, filaments: [use()], ...over,
} as PrintJob);

describe('Articles de filament', () => {
  it('reconnaît les bobines de l\'inventaire', () => {
    expect(isFilamentItem(item())).toBe(true);
    expect(isFilamentItem(item({ name: 'Résine grise', description: 'Flacon 1 L' }))).toBe(false);
    expect(isFilamentItem(item({ name: 'PETG noir', description: '' }))).toBe(true);
    expect(isFilamentItem(item({ category: Category.TOOLS, name: 'Spatule plateau', description: '' }))).toBe(false);
    expect(isFilamentItem(item({ name: 'Divers', description: '', spoolNetWeightG: 750 }))).toBe(true);
  });

  it('nomme la couleur d\'une bobine', () => {
    expect(colorName('C12E1F')).toBe('rouge');
    expect(colorName('000000')).toBe('noir');
    expect(colorName('FFFFFF')).toBe('blanc');
    expect(colorName('1F3A93')).toBe('bleu');
    expect(colorName(null)).toBeNull();
  });
});

describe('Proposition de l\'article', () => {
  const items = [
    item(),
    item({ id: 'pla-noir', name: 'Filament PLA Noir', color: 'Noir' }),
    item({ id: 'petg-rouge', name: 'Filament PETG Rouge', color: 'Rouge' }),
    item({ id: 'resine', name: 'Résine standard', description: 'Flacon' }),
  ];
  it('matière + couleur', () => {
    expect(suggestItem(use(), items)?.id).toBe('pla-rouge');
    expect(suggestItem(use({ color: '000000' }), items)?.id).toBe('pla-noir');
    expect(suggestItem(use({ type: 'PETG', brand: null }), items)?.id).toBe('petg-rouge');
  });
  it('jamais une autre matière', () => {
    expect(suggestItem(use({ type: 'TPU' }), items)).toBeNull();
  });
  it('bobine RFID déjà associée : reconnue en priorité', () => {
    const known = [...items, item({ id: 'pla-special', name: 'Bobine du club', color: '', rfidSpools: ['ABC'] })];
    expect(suggestItem(use({ uuid: 'ABC', color: '000000' }), known)?.id).toBe('pla-special');
  });
});

describe('Consommation du filament', () => {
  it('entame une bobine pleine', () => {
    const r = consumeFilament(item(), 125, 'Farid', 'Impression « roue »', { now: NOW });
    expect([r.item.quantity, r.item.openedQuantity, r.item.openedLevel, r.emptied]).toEqual([3, 1, 88, 0]);
    expect(r.item.openedAt).toBe(NOW.toISOString());
    const h = r.item.history.at(-1)!;
    expect([h.type, h.quantityChange, h.remainingQuantity]).toEqual([StockMovementType.REMOVAL, 0, 3]);
    expect(h.note).toBe('Impression « roue » : 125 g · bobine entamée à 88 % (875 g)');
    expect(r.item.openedRemainingG).toBe(875);
  });

  it('termine une bobine et entame la suivante', () => {
    const r = consumeFilament(item({ openedQuantity: 1, openedLevel: 5, isOpened: true }), 80, 'Farid', 'x', { now: NOW });
    expect([r.item.quantity, r.item.openedQuantity, r.item.openedLevel, r.emptied]).toEqual([2, 1, 97, 1]);
    expect(r.item.history.at(-1)!.quantityChange).toBe(-1);
  });

  it('dernière bobine terminée', () => {
    const r = consumeFilament(item({ quantity: 1, openedQuantity: 1, openedLevel: 2, isOpened: true }), 20, 'F', 'x', { now: NOW });
    expect([r.item.quantity, r.item.openedQuantity, r.item.isOpened, r.item.openedLevel]).toEqual([0, 0, false, undefined]);
    expect(r.missingG).toBe(0);
  });

  it('stock insuffisant signalé', () => {
    const r = consumeFilament(item({ quantity: 1, openedQuantity: 1, openedLevel: 2, isOpened: true }), 50, 'F', 'x', { now: NOW });
    expect(r.item.quantity).toBe(0);
    expect(r.missingG).toBe(30);
    expect(consumeFilament(item({ quantity: 0 }), 10, 'F', 'x').missingG).toBe(10);
  });

  it('poids net de l\'article', () => {
    const r = consumeFilament(item({ spoolNetWeightG: 250 }), 50, 'F', 'x', { now: NOW });
    expect(r.item.openedLevel).toBe(80);
  });

  it('% réel de la bobine RFID', () => {
    const r = consumeFilament(item({ openedQuantity: 1, openedLevel: 90, isOpened: true }), 12, 'F', 'x', { rfidRemain: 74, now: NOW });
    expect(r.item.openedLevel).toBe(74);
  });

  it('plusieurs bobines entamées : niveau moyen', () => {
    const r = consumeFilament(item({ openedQuantity: 2, openedLevel: 50, isOpened: true }), 100, 'F', 'x', { now: NOW });
    expect([r.item.openedQuantity, r.item.openedLevel]).toEqual([2, 45]);
  });

  it('remise de filament', () => {
    const r = restoreFilament(item({ openedQuantity: 1, openedLevel: 97, quantity: 2, isOpened: true }), 80);
    expect([r.quantity, r.openedQuantity, r.openedLevel]).toEqual([3, 2, 53]);
    expect(restoreFilament(item(), 50)).toEqual(item());      // aucune bobine entamée : rien à faire
  });
});

describe('Déduction d\'une impression', () => {
  it('candidats : mesure du pont, sinon saisie de la fiche', () => {
    expect(deductionCandidates(job())[0].used_g).toBe(12.5);
    expect(deductionCandidates(job({ filaments: [use({ used_g: null, source: null })], filament_g: 30 }))[0].used_g).toBe(30);
    const manual = deductionCandidates(job({ filaments: null, filament_g: 42, material: 'PETG noir' }));
    expect([manual[0].type, manual[0].used_g]).toEqual(['PETG', 42]);
    expect(deductionCandidates(job({ filaments: null }))).toEqual([]);
  });

  it('à déduire ?', () => {
    expect(needsDeduction(job())).toBe(true);
    expect(needsDeduction(job({ filaments: [use({ used_g: null })] }))).toBe(false);
    expect(needsDeduction(job({ stock_deduction: { by: 'F', at: '', lines: [] } }))).toBe(false);
  });

  it('déduit, mémorise la bobine RFID, puis annule exactement', () => {
    const items = [item(), item({ id: 'pla-noir', name: 'Filament PLA Noir', color: 'Noir' })];
    const j = job({ filaments: [use({ uuid: 'RFID1', remain_end: 87 }), use({ slot: 'A2', color: '000000', used_g: 5 })] });
    const plan = planDeduction(j, [
      { use: j.filaments![0], itemId: 'pla-rouge', grams: 12.5 },
      { use: j.filaments![1], itemId: 'pla-noir', grams: 5 },
    ], items, 'Farid', NOW);
    expect(plan.items.map(i => i.id)).toEqual(['pla-rouge', 'pla-noir']);
    const rouge = plan.items[0];
    expect([rouge.openedQuantity, rouge.openedLevel, rouge.rfidSpools]).toEqual([1, 87, ['RFID1']]);
    expect(plan.deduction.lines[0]).toMatchObject({ item_name: 'Filament PLA Basic Rouge', grams: 12.5, uuid: 'RFID1', linked: true,
      before: { quantity: 3 }, after: { quantity: 3, openedQuantity: 1, openedLevel: 87 } });
    expect(plan.deduction).toMatchObject({ by: 'Farid', at: NOW.toISOString() });
    expect(plan.items[0].history.at(-1)!.note).toContain('Impression « roue » (Bambu X1C)');

    const merged = items.map(i => plan.items.find(p => p.id === i.id) ?? i);
    const back = planRevert(plan.deduction, merged, 'Farid', 'roue', NOW);
    const r2 = back.find(i => i.id === 'pla-rouge')!;
    expect([r2.quantity, r2.openedQuantity, r2.openedLevel, r2.openedAt, r2.rfidSpools]).toEqual([3, undefined, undefined, undefined, []]);
    expect(r2.history.at(-1)!.note).toBe('Annulation de la déduction — impression « roue » : 12,5 g remis');
  });

  it('deux bobines du même article', () => {
    const j = job({ filaments: [use(), use({ slot: 'A3' })] });
    const plan = planDeduction(j, [
      { use: j.filaments![0], itemId: 'pla-rouge', grams: 100 },
      { use: j.filaments![1], itemId: 'pla-rouge', grams: 100 },
    ], [item()], 'F', NOW);
    expect(plan.items).toHaveLength(1);
    expect(plan.items[0].openedLevel).toBe(80);
    expect(plan.deduction.lines[1].before.openedLevel).toBe(90);
    const back = planRevert(plan.deduction, plan.items, 'F', 'roue', NOW);
    expect([back[0].quantity, back[0].openedQuantity]).toEqual([3, undefined]);
  });

  it('annulation après une autre modification de l\'article : filament remis', () => {
    const plan = planDeduction(job(), [{ use: use(), itemId: 'pla-rouge', grams: 100 }], [item()], 'F', NOW);
    const touched = setOpenedLevel(plan.items[0], 70);            // niveau corrigé à la main entre-temps
    const [back] = planRevert(plan.deduction, [touched], 'F', 'roue', NOW);
    expect([back.quantity, back.openedQuantity, back.openedLevel]).toEqual([3, 1, 80]);
  });

  it('lignes ignorées : sans article ou sans grammes', () => {
    const plan = planDeduction(job(), [{ use: use(), itemId: 'inconnu', grams: 5 }, { use: use(), itemId: 'pla-rouge', grams: 0 }], [item()], 'F');
    expect(plan.deduction.lines).toEqual([]);
  });

  it('texte de l\'état du stock', () => {
    expect(describeStock({ quantity: 3, openedQuantity: 1, openedLevel: 62 })).toBe('3 bobines dont 1 entamée à 62 %');
    expect(describeStock({ quantity: 1 })).toBe('1 bobine');
  });
});

describe('Sélecteur d\'article', () => {
  const items = [
    item(),
    item({ id: 'pla-noir', name: 'Filament PLA Noir mat', color: '' }),
    item({ id: 'pla-bleu', name: 'Filament PLA', color: 'Bleu marine', quantity: 0 }),
    item({ id: 'placf', name: 'Filament PLA-CF Noir', color: 'Noir' }),
    item({ id: 'petg', name: 'Filament PETG Rouge', color: 'Rouge' }),
    item({ id: 'vis', name: 'Vis M3', category: Category.TOOLS, description: '' }),
  ];

  it('couleur d\'un article : champ couleur, sinon nom', () => {
    expect(itemSwatch(items[0])).toBe('C12E1F');
    expect(itemSwatch(items[1])).toBe('1A1A1A');
    expect(itemSwatch(items[2])).toBe('0A50C8');
    expect(itemSwatch({ name: 'PLA', color: '#12ab34' })).toBe('12AB34');
    expect(itemSwatch({ name: 'Filament PLA', color: '' })).toBeNull();
  });

  it('même matière seulement, la plus probable en tête', () => {
    expect(rankItems(use(), items).map(i => i.id)).toEqual(['pla-rouge', 'pla-noir', 'pla-bleu']);
    expect(rankItems(use({ type: 'PETG', brand: null }), items).map(i => i.id)).toEqual(['petg']);
  });

  it('PLA-CF : le PLA-CF, pas le PLA simple', () => {
    expect(rankItems(use({ type: 'PLA-CF', brand: null, color: '000000' }), items).map(i => i.id)).toEqual(['placf']);
    expect(suggestItem(use({ type: 'PLA-CF', brand: null, color: '000000' }), items)?.id).toBe('placf');
  });

  it('résumé du stock', () => {
    expect(shortStock({ quantity: 3, openedQuantity: 1, openedLevel: 62 })).toBe('3 bobines · 1 entamée à 62 %');
    expect(shortStock({ quantity: 0 })).toBe('épuisé');
    expect(shortStock({ quantity: 4, openedQuantity: 2, openedLevel: 40 })).toBe('4 bobines · 2 entamées à 40 %');
  });
});

describe('Bobines utilisées (données réelles du 06/11)', () => {
  // A1 sélectionnée un instant au démarrage, A2 réellement utilisée ; niveaux envoyés à 0 (inconnus)
  const real = [
    use({ slot: 'A2', type: 'PLA', brand: null, color: '0A50C8', used_g: 11.8, used_m: 3.97, source: 'fichier', remain_start: 0, remain_end: 0 }),
    use({ slot: 'A1', type: 'PLA', brand: null, color: 'C12E1F', used_g: null, used_m: null, source: null, remain_start: 0, remain_end: 0 }),
  ];
  it('une seule ligne : la bobine du fichier', () => {
    const out = usedFilaments({ filaments: real });
    expect(out.map(f => f.slot)).toEqual(['A2']);
    expect([out[0].remain_start, out[0].remain_end]).toEqual([null, null]);   // « 0 % → 0 % » masqué
  });
  it('sans fichier : toutes les bobines restent (à saisir)', () => {
    expect(usedFilaments({ filaments: [real[1]] }).map(f => f.slot)).toEqual(['A1']);
  });
  it('déduction : une seule bobine proposée', () => {
    expect(deductionCandidates(job({ filaments: real })).map(f => f.slot)).toEqual(['A2']);
  });
  it('impression arrêtée mesurée par le G-code : même règle (le fichier fait foi)', () => {
    const stopped = [{ ...real[0], used_g: 5.4, source: 'gcode (couche 45/120)' }, real[1]];
    expect(usedFilaments({ filaments: stopped }).map(f => [f.slot, f.used_g])).toEqual([['A2', 5.4]]);
    expect(deductionCandidates(job({ filaments: stopped }))[0].used_g).toBe(5.4);
  });
  it('nom avec la couleur', () => {
    expect(spoolName(real[0])).toBe('PLA bleu');
    expect(spoolName(use())).toBe('PLA Basic rouge');
  });
});

describe('Étalonnage par pesée', () => {
  const opened = item({ openedQuantity: 1, openedLevel: 60, isOpened: true });

  it('poids pesé − bobine vide = grammes exacts et %', () => {
    const r = calibrateByWeight(opened, [412], 250, 'Farid', NOW);
    expect([r.item.openedRemainingG, r.item.openedLevel, r.item.spoolTareG, r.item.quantity]).toEqual([162, 16, 250, 3]);
    expect(describeStock(r.item)).toBe('3 bobines dont 1 entamée à 16 % (162 g)');
    const h = r.item.history.at(-1)!;
    expect([h.type, h.quantityChange]).toEqual([StockMovementType.ADJUSTMENT, 0]);
    expect(h.note).toBe('Étalonnage par pesée (bobine vide 250 g) : 162 g restant · 16 %');
  });

  it('les déductions suivantes partent des grammes exacts', () => {
    const w = calibrateByWeight(opened, [412], 250, 'F', NOW).item;
    const r = consumeFilament(w, 11.8, 'F', 'x', { rfidRemain: 90, now: NOW });   // le % RFID ne remplace pas une pesée
    expect([r.item.openedRemainingG, r.item.openedLevel]).toEqual([150.2, 15]);
  });

  it('plusieurs bobines entamées, dont une vide', () => {
    const two = item({ openedQuantity: 2, openedLevel: 50, isOpened: true });
    const r = calibrateByWeight(two, [850, 252], 250, 'F', NOW);
    expect([r.emptied, r.item.quantity, r.item.openedQuantity, r.item.openedRemainingG, r.item.openedLevel]).toEqual([1, 2, 1, 600, 60]);
    expect(r.item.history.at(-1)!.quantityChange).toBe(-1);
  });

  it('pesée au-delà d\'une bobine pleine : plafonnée', () => {
    expect(calibrateByWeight(opened, [1400], 250, 'F', NOW).item.openedRemainingG).toBe(1000);
  });

  it('niveau changé à la main ou bobine entamée en plus : cohérent', () => {
    const w = calibrateByWeight(opened, [412], 250, 'F', NOW).item;
    expect(setOpenedLevel(w, 50).openedRemainingG).toBeUndefined();
    expect(openedGrams(setOpenedLevel(w, 50))).toBe(500);
    const o = openUnit(w, NOW);
    expect([o.openedQuantity, o.openedRemainingG, o.openedLevel]).toEqual([2, 1162, 58]);
    expect(applyStockMovement(w, -1, 'F', undefined, true, NOW).openedRemainingG).toBeUndefined();
  });

  it('annulation exacte après une pesée', () => {
    const w = calibrateByWeight(opened, [412], 250, 'F', NOW).item;
    const plan = planDeduction(job(), [{ use: use(), itemId: w.id, grams: 12.5 }], [w], 'F', NOW);
    expect(plan.items[0].openedRemainingG).toBe(149.5);
    const [back] = planRevert(plan.deduction, plan.items, 'F', 'roue', NOW);
    expect([back.openedRemainingG, back.openedLevel]).toEqual([162, 16]);
  });
});
