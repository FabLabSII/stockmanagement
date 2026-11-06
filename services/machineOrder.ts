import { arrayMove } from '@dnd-kit/sortable';
import { Machine } from '../types';

// Ordre des fiches de « Parc Machines », choisi par glisser-déposer (champ `order`).
// Les fiches sans rang (anciennes, ou créées ailleurs) suivent, dans leur ordre d'origine.

export const sortMachines = (machines: Machine[]): Machine[] =>
  machines
    .map((m, i) => ({ m, i }))
    .sort((a, b) => {
      const oa = a.m.order, ob = b.m.order;
      if (oa != null && ob != null && oa !== ob) return oa - ob;
      if (oa != null && ob == null) return -1;
      if (oa == null && ob != null) return 1;
      return a.i - b.i;
    })
    .map(x => x.m);

/** Déplace `activeId` à la place de `overId` ; renvoie seulement les fiches dont le rang change */
export const reorderMachines = (machines: Machine[], activeId: string, overId: string): Machine[] => {
  const sorted = sortMachines(machines);
  const from = sorted.findIndex(m => m.id === activeId);
  const to = sorted.findIndex(m => m.id === overId);
  if (from < 0 || to < 0 || from === to) return [];
  return arrayMove(sorted, from, to).flatMap((m, i): Machine[] => (m.order === i ? [] : [{ ...m, order: i }]));
};

/** Rang d'une nouvelle fiche : à la fin */
export const nextMachineOrder = (machines: Machine[]) =>
  machines.length ? Math.max(machines.length - 1, ...machines.map(m => m.order ?? -1)) + 1 : 0;
