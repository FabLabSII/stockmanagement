import { describe, it, expect } from 'vitest';
import { matchPrinter, nameScore } from './printerMatch';
import type { Machine } from '../types';

const m = (id: string, name: string, over: Partial<Machine> = {}) => ({ id, name, model: 'X1 Carbon', ...over }) as Machine;
const P = [{ serial: 'S302', name: 'Bambu X1C 1' }, { serial: 'S370', name: 'Bambu X1C 2' }];

describe('Correspondance fiche Machine ↔ imprimante', () => {
  it('numéros d\'exemplaire', () => {
    expect(nameScore('Bambu X1C 1', 'Bambu X1C 2')).toBe(0);
    expect(nameScore('Bambu X1C n°2', 'Bambu X1C 2')).toBe(3);
    expect(nameScore('Bambu X1C', 'Bambu X1C 2')).toBe(2);
  });

  it('deux X1C : chacune la sienne', () => {
    expect(matchPrinter(m('a', 'Bambu X1C 1'), P)?.serial).toBe('S302');
    expect(matchPrinter(m('b', 'Bambu X1C n°2'), P)?.serial).toBe('S370');
  });

  it('nom ambigu : aucune plutôt qu\'une mauvaise', () => {
    expect(matchPrinter(m('a', 'Bambu X1C'), P)).toBeUndefined();
  });

  it('numéro de série prioritaire, et imprimante déjà rattachée écartée', () => {
    const machines = [m('a', 'Imprimante salle B', { serialNumber: 'S302' }), m('b', 'Bambu X1C')];
    expect(matchPrinter(machines[0], P, machines)?.serial).toBe('S302');
    expect(matchPrinter(machines[1], P, machines)?.serial).toBe('S370');
  });

  it('ancien nom « Bambu A1 » : plus de correspondance par le nom', () => {
    expect(matchPrinter(m('a', 'Bambu A1 (FabLab)', { model: '' }), P)).toBeUndefined();
  });
});
