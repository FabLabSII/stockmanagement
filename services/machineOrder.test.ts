import { describe, it, expect } from 'vitest';
import { nextMachineOrder, reorderMachines, sortMachines } from './machineOrder';
import type { Machine } from '../types';

const m = (id: string, order?: number) => ({ id, name: id, model: '', status: 'Opérationnel', location: '', ...(order != null ? { order } : {}) }) as unknown as Machine;
const ids = (ms: Machine[]) => ms.map(x => x.id).join(',');

describe('Ordre du parc machines', () => {
  it('tri : rang d\'abord, fiches sans rang ensuite dans leur ordre d\'origine', () => {
    expect(ids(sortMachines([m('a'), m('b', 1), m('c'), m('d', 0)]))).toBe('d,b,a,c');
    expect(ids(sortMachines([m('a'), m('b'), m('c')]))).toBe('a,b,c');
  });

  it('déplacement : toutes les fiches reçoivent un rang', () => {
    const list = [m('a'), m('b'), m('c'), m('d')];
    const changed = reorderMachines(list, 'd', 'a');
    const merged = list.map(x => changed.find(c => c.id === x.id) ?? x);
    expect(ids(sortMachines(merged))).toBe('d,a,b,c');
    expect(merged.map(x => x.order)).toEqual([1, 2, 3, 0]);
  });

  it('seules les fiches dont le rang change sont renvoyées', () => {
    const list = [m('a', 0), m('b', 1), m('c', 2), m('d', 3)];
    expect(ids(reorderMachines(list, 'b', 'c'))).toBe('c,b');
    expect(reorderMachines(list, 'b', 'b')).toEqual([]);
    expect(reorderMachines(list, 'x', 'b')).toEqual([]);
  });

  it('nouvelle fiche : à la fin', () => {
    expect(nextMachineOrder([])).toBe(0);
    expect(nextMachineOrder([m('a', 0), m('b', 5)])).toBe(6);
    expect(nextMachineOrder([m('a'), m('b'), m('c')])).toBe(3);   // après les fiches sans rang
  });
});
