import { Machine } from '../types';

// Correspondance fiche Machine (FabStock) ↔ imprimante du pont (printer_status). Même règle dans le pont
// (tools/raspberry/bambu_bridge.py, best_machines) :
//   1. numéro de série identique (fiable même après un renommage) ;
//   2. sinon, noms : au moins deux mots en commun, la meilleure correspondance l'emporte, jamais deux numéros
//      différents (« X1C 1 » ≠ « X1C 2 »), et aucune en cas d'égalité (plutôt rien qu'une mauvaise imprimante).

interface PrinterRef { serial: string; name: string }

// Mots en minuscules ; numéro d'exemplaire « n°1 », « no1 », « #1 » ramené à « 1 »
const words = (s: string) => s.toLowerCase().replace(/[()]/g, ' ').split(/\s+/).filter(Boolean).map(w => w.replace(/^(?:n°|no|#)(\d+)$/, '$1'));
const numbers = (ws: string[]) => new Set(ws.filter(w => /^\d+$/.test(w)));

/** Nombre de mots communs, 0 si les numéros d'exemplaire diffèrent */
export const nameScore = (a: string, b: string) => {
  const wa = words(a), wb = words(b);
  const na = numbers(wa), nb = numbers(wb);
  if (na.size && nb.size && ![...na].some(n => nb.has(n))) return 0;
  return wa.filter(w => wb.includes(w)).length;
};

/** Imprimante correspondant à une fiche Machine. `machines` : toutes les fiches, pour écarter les imprimantes
 *  déjà rattachées à une autre fiche par numéro de série. */
export const matchPrinter = <P extends PrinterRef>(machine: Machine, printers: P[], machines: Machine[] = []): P | undefined => {
  if (machine.serialNumber) {
    const bySerial = printers.find(p => p.serial === machine.serialNumber);
    if (bySerial) return bySerial;
  }
  const claimed = new Set(machines.filter(m => m.id !== machine.id && m.serialNumber).map(m => m.serialNumber));
  const label = `${machine.name} ${machine.model || ''}`;
  let best: P | undefined, bestScore = 1, tie = false;
  for (const p of printers) {
    if (claimed.has(p.serial)) continue;
    const score = nameScore(label, p.name);
    if (score > bestScore) { best = p; bestScore = score; tie = false; }
    else if (score === bestScore && best) tie = true;
  }
  return tie ? undefined : best;
};
