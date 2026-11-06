import { InventoryItem, StockHistoryEntry, StockMovementType, StockStatus } from '../types';

// Logique de stock pure (sans React ni Supabase) : partagée par App, les composants et les tests.

const today = (now: Date) => now.toISOString().split('T')[0];

export const createHistoryEntry = (
  type: StockMovementType, change: number, remaining: number, user: string, project?: string, now = new Date()
): StockHistoryEntry => ({
  id: now.getTime().toString() + Math.random().toString(36).substr(2, 5),
  date: now.toISOString(),
  type, quantityChange: change, remainingQuantity: remaining, user,
  ...(project ? { project } : {})
});

// Nombre d'unités entamées (compat. anciens articles n'ayant que le booléen isOpened)
export const getOpenedCount = (item: InventoryItem) =>
  Math.min(item.quantity, item.openedQuantity ?? (item.isOpened ? 1 : 0));

// Ajout / retrait d'une unité. `opened` : le mouvement concerne une unité entamée.
export const applyStockMovement = (
  item: InventoryItem, delta: number, user: string, project?: string, opened = false, now = new Date()
): InventoryItem => {
  const newQuantity = Math.max(0, item.quantity + delta);
  if (newQuantity === item.quantity) return item;
  const entry = createHistoryEntry(delta > 0 ? StockMovementType.ADDITION : StockMovementType.REMOVAL, delta, newQuantity, user, project, now);
  const prevOpened = item.openedQuantity ?? (item.isOpened ? 1 : 0);
  const newOpened = Math.max(0, Math.min(newQuantity, opened ? prevOpened + delta : prevOpened));
  const openedFields = (item.openedQuantity !== undefined || newOpened !== prevOpened || opened)
    ? { openedQuantity: newOpened, isOpened: newOpened > 0 }
    : {};
  const result = { ...item, quantity: newQuantity, ...openedFields, lastUpdated: today(now), history: [...item.history, entry] };
  // Plus aucune unité entamée : le niveau n'a plus de sens. Ajout d'une unité entamée à partir de zéro : pleine.
  if (newOpened === 0) { delete result.openedLevel; delete result.openedAt; }
  else if (opened && delta > 0 && prevOpened === 0) { result.openedLevel = 100; result.openedAt = now.toISOString(); }
  // Grammes exacts (pesée) : plus valables si le nombre de bobines entamées change à la main
  if (newOpened !== prevOpened) delete result.openedRemainingG;
  return result;
};

// Entamer une unité : bascule une unité non entamée vers les entamées (quantité totale inchangée)
export const openUnit = (item: InventoryItem, now = new Date()): InventoryItem => {
  const opened = getOpenedCount(item);
  if (opened >= item.quantity) return item;
  // Première unité entamée : on part d'un niveau plein
  const level = opened === 0 ? 100 : item.openedLevel;
  const openedAt = opened === 0 ? now.toISOString() : item.openedAt;
  const result: InventoryItem = {
    ...item, isOpened: true, openedQuantity: opened + 1,
    ...(level !== undefined ? { openedLevel: level } : {}),
    ...(openedAt ? { openedAt } : {}),
    lastUpdated: today(now),
  };
  // Grammes exacts connus : on ajoute une bobine pleine (poids net de l'article, 1000 g par défaut)
  if (item.openedRemainingG != null && opened > 0) {
    const net = item.spoolNetWeightG && item.spoolNetWeightG > 0 ? item.spoolNetWeightG : 1000;
    result.openedRemainingG = Math.round((item.openedRemainingG + net) * 10) / 10;
    result.openedLevel = Math.min(100, Math.round(result.openedRemainingG / ((opened + 1) * net) * 100));
  } else delete result.openedRemainingG;
  return result;
};

// --- Approvisionnement ---

export const needsOrder = (item: InventoryItem) => item.quantity <= item.minQuantity;

// Quantité suggérée : de quoi remonter à deux fois le seuil minimum
export const suggestedOrderQty = (item: InventoryItem) => Math.max(0, item.minQuantity * 2 - item.quantity);

// N'affiche un lien d'achat que s'il s'agit d'une vraie URL http(s)
export const safePurchaseUrl = (item: InventoryItem) =>
  item.purchaseUrl && /^https?:\/\//i.test(item.purchaseUrl.trim()) ? item.purchaseUrl.trim() : undefined;

// --- Inventaire physique ---

const DAY_MS = 86400000;

export const daysSince = (dateIso: string, now = new Date()) =>
  Math.floor((now.getTime() - new Date(dateIso).getTime()) / DAY_MS);

export const RECOUNT_AFTER_DAYS = 90;

// Jamais compté, ou compté il y a trop longtemps
export const needsRecount = (item: InventoryItem, now = new Date()) =>
  !item.lastCountedAt || daysSince(item.lastCountedAt, now) >= RECOUNT_AFTER_DAYS;

// Enregistre un comptage : ajuste le stock si écart (mouvement « Ajustement »), date le comptage
export const applyCount = (item: InventoryItem, counted: number, user: string, now = new Date()): InventoryItem => {
  const qty = Math.max(0, Math.floor(counted));
  const delta = qty - item.quantity;
  const counted_ = { ...item, lastCountedAt: now.toISOString() };
  if (delta === 0) return counted_;
  const entry = createHistoryEntry(StockMovementType.ADJUSTMENT, delta, qty, user, 'Inventaire physique', now);
  const openedFields = item.openedQuantity !== undefined || item.isOpened
    ? { openedQuantity: Math.min(getOpenedCount(item), qty), isOpened: Math.min(getOpenedCount(item), qty) > 0 }
    : {};
  const result = { ...counted_, quantity: qty, ...openedFields, lastUpdated: today(now), history: [...item.history, entry] };
  if (openedFields.openedQuantity === 0) { delete result.openedLevel; delete result.openedAt; }
  if (openedFields.openedQuantity !== undefined && openedFields.openedQuantity !== getOpenedCount(item)) delete result.openedRemainingG;
  return result;
};

// --- Consommation ---

export const CONSUMPTION_WINDOW_DAYS = 30;
export const DORMANT_AFTER_DAYS = 180;

// Unités sorties (retraits) sur la fenêtre glissante
export const consumedInWindow = (item: InventoryItem, now = new Date(), windowDays = CONSUMPTION_WINDOW_DAYS) =>
  item.history
    .filter(h => h.type === StockMovementType.REMOVAL && daysSince(h.date, now) < windowDays)
    .reduce((s, h) => s - h.quantityChange, 0);

// Estimation du nombre de jours avant rupture au rythme des 30 derniers jours (null : pas de conso)
export const daysUntilStockout = (item: InventoryItem, now = new Date()): number | null => {
  const perDay = consumedInWindow(item, now) / CONSUMPTION_WINDOW_DAYS;
  return perDay > 0 ? Math.floor(item.quantity / perDay) : null;
};

// Dernier vrai mouvement (les ajustements de comptage ne comptent pas comme une utilisation)
export const lastMovementDate = (item: InventoryItem): string | undefined =>
  item.history
    .filter(h => h.type !== StockMovementType.ADJUSTMENT)
    .map(h => h.date)
    .sort()
    .at(-1);

export const isDormant = (item: InventoryItem, now = new Date()) => {
  const last = lastMovementDate(item);
  return item.quantity > 0 && !!last && daysSince(last, now) >= DORMANT_AFTER_DAYS;
};

// --- Niveau des entamés ---

// Niveau choisi à la main : les grammes exacts d'une pesée précédente ne sont plus valables
export const setOpenedLevel = (item: InventoryItem, pct: number): InventoryItem => {
  const out = { ...item, openedLevel: Math.min(100, Math.max(0, Math.round(pct))) };
  delete out.openedRemainingG;
  return out;
};

// Stock en « unités équivalentes » : non entamés + entamés × niveau restant (niveau inconnu : 100 %)
export const equivalentUnits = (item: InventoryItem) => {
  const opened = getOpenedCount(item);
  return item.quantity - opened + opened * (item.openedLevel ?? 100) / 100;
};

export const LOW_LEVEL_PCT = 20;

// --- Conservation ---

export const EXPIRY_WARNING_DAYS = 30;

// Jours restants avant la date de péremption (négatif : périmé)
export const daysUntilExpiry = (item: InventoryItem, now = new Date()): number | null =>
  item.expiryDate ? -daysSince(item.expiryDate + 'T00:00:00', new Date(today(now) + 'T00:00:00')) : null;

export const expiryStatus = (item: InventoryItem, now = new Date()): 'expired' | 'soon' | null => {
  const d = daysUntilExpiry(item, now);
  if (d === null || item.quantity === 0) return null;
  return d < 0 ? 'expired' : d <= EXPIRY_WARNING_DAYS ? 'soon' : null;
};

export const openedSinceDays = (item: InventoryItem, now = new Date()): number | null =>
  getOpenedCount(item) > 0 && item.openedAt ? daysSince(item.openedAt, now) : null;

export const openedTooLong = (item: InventoryItem, now = new Date()) => {
  const d = openedSinceDays(item, now);
  return d !== null && item.maxOpenDays !== undefined && d > item.maxOpenDays;
};

export const hasConservationAlert = (item: InventoryItem, now = new Date()) =>
  expiryStatus(item, now) !== null || openedTooLong(item, now);

// --- Tri et filtres ---

export const getStockStatus = (item: InventoryItem): StockStatus =>
  item.quantity === 0 ? StockStatus.OUT_OF_STOCK
  : item.quantity <= item.minQuantity ? StockStatus.LOW_STOCK
  : StockStatus.IN_STOCK;

export type StatusFilter = 'all' | StockStatus.IN_STOCK | StockStatus.LOW_STOCK | StockStatus.OUT_OF_STOCK | 'conservation' | 'dormant';

export const matchesStatusFilter = (item: InventoryItem, filter: StatusFilter, now = new Date()) =>
  filter === 'all' ? true
  : filter === 'conservation' ? hasConservationAlert(item, now)
  : filter === 'dormant' ? isDormant(item, now)
  : getStockStatus(item) === filter;

export type SortKey = 'name' | 'category' | 'location' | 'quantity';

export const sortItems = (items: InventoryItem[], key: SortKey, dir: 'asc' | 'desc') => {
  const sign = dir === 'asc' ? 1 : -1;
  return [...items].sort((a, b) => {
    const c = key === 'quantity' ? a.quantity - b.quantity : a[key].localeCompare(b[key], 'fr', { sensitivity: 'base' });
    return sign * (c || a.name.localeCompare(b.name, 'fr'));
  });
};

// --- Consommation par projet ---

export const NO_PROJECT = 'Sans projet';

export interface ProjectConsumption {
  project: string;
  units: number;
  cost: number;
  items: { id: string; name: string; units: number; cost: number }[];
}

// Retraits regroupés par projet (casse et espaces ignorés), sur les `sinceDays` derniers jours (null : tout)
export const consumptionByProject = (items: InventoryItem[], sinceDays: number | null, now = new Date()): ProjectConsumption[] => {
  const groups = new Map<string, ProjectConsumption>();
  for (const item of items) {
    for (const h of item.history) {
      if (h.type !== StockMovementType.REMOVAL) continue;
      if (sinceDays !== null && daysSince(h.date, now) >= sinceDays) continue;
      const label = h.project?.trim().replace(/\s+/g, ' ') || NO_PROJECT;
      const key = label.toLocaleLowerCase('fr');
      const units = -h.quantityChange;
      const cost = units * (item.pricePerUnit || 0);
      const g = groups.get(key) ?? { project: label, units: 0, cost: 0, items: [] };
      g.units += units;
      g.cost += cost;
      const line = g.items.find(i => i.id === item.id);
      if (line) { line.units += units; line.cost += cost; }
      else g.items.push({ id: item.id, name: item.name, units, cost });
      groups.set(key, g);
    }
  }
  return [...groups.values()]
    .map(g => ({ ...g, items: g.items.sort((a, b) => b.units - a.units) }))
    // « Sans projet » toujours en dernier
    .sort((a, b) => Number(a.project === NO_PROJECT) - Number(b.project === NO_PROJECT) || b.units - a.units);
};
