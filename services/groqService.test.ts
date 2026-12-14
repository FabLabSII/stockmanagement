import { describe, expect, it } from 'vitest';
import { printContext } from './groqService';
import { PrinterStatus, PrintJob } from '../types';

const NOW = new Date('2026-12-15T15:00:00+01:00').getTime();
const FIL = [{ slot: 'A1', type: 'PLA', brand: null, color: 'FFFFFF', uuid: null, weight: 1000, remain_start: null, remain_end: null, used_g: 12, used_m: 4, source: 'fichier' }];

const job = (id: number, ended: string, over: Partial<PrintJob> = {}): PrintJob => ({
  id, printer_serial: 'S1', printer_name: 'Bambu X1C 1', job_name: `piece_${id}`, result: 'finished',
  started_at: null, ended_at: ended, error_code: null, reservation_id: null, reserved_by: null, ...over,
});
const status = (over: Partial<PrinterStatus>): PrinterStatus => ({
  serial: 'S1', name: 'Bambu X1C 1', state: 'IDLE', percent: 0, remaining_min: 0, nozzle_temp: 0, bed_temp: 0, updated_at: '', ...over,
});

describe("contexte de l'assistant IA : imprimantes et impressions", () => {
  it('état en direct de chaque imprimante, en clair', () => {
    const { printerLines } = printContext([], [
      status({ state: 'RUNNING', percent: 42, remaining_min: 55, job_name: 'support', job_meta: { objects: [{ name: 'roue', count: 2 }] } }),
      status({ name: 'Bambu X1C 2', state: 'FAILED', job_name: 'test' }),
      status({ name: 'Bambu X1C 3', state: 'OFFLINE', job_name: 'vieux' }),
    ], NOW);
    expect(printerLines).toContain('- Bambu X1C 1 — en impression (42 %, environ 55 min restantes), pièce en cours : support (objets : roue ×2)');
    expect(printerLines).toContain('- Bambu X1C 2 — libre (dernière impression interrompue : échouée ou arrêtée), dernière pièce : test');
    expect(printerLines).toContain('- Bambu X1C 3 — hors ligne (pont du FabLab sans nouvelles)');
    expect(printerLines).not.toContain('vieux');
  });

  it('impressions récentes : les plus récentes d\'abord, avec projet, personne, filament, déduction', () => {
    const { jobLines } = printContext([
      job(1, '2026-12-10T10:00:00Z', { result: 'cancelled' }),
      job(2, '2026-12-15T10:30:00Z', { started_at: '2026-12-15T09:00:00Z', project: 'Robot', class_name: '1ère STI2D', launched_by: 'Léa',
        filament_g: 11.8, material: 'PLA blanc', filaments: FIL, photos: ['camera/S1/1.jpg'], job_meta: { title: 'Support de téléphone', objects: [{ name: 'support', count: 1 }] } }),
    ], [], NOW);
    const lines = jobLines.split('\n');
    expect(lines[0]).toBe('- 15/12/2026 11:30 | Bambu X1C 1 | piece_2 (modèle : Support de téléphone) | terminée en 90 min ; projet : Robot (1ère STI2D) ; '
      + 'lancée par Léa ; 11,8 g de PLA blanc ; objets : support ; filament à déduire du stock ; 1 photo(s)');
    expect(lines[1]).toContain('piece_1 | annulée');
  });

  it('résumé : total, 7 derniers jours, échecs, à déduire', () => {
    const { summary } = printContext([
      job(1, '2026-12-14T10:00:00Z', { result: 'failed', filaments: FIL }),
      job(2, '2026-12-13T10:00:00Z', { stock_deduction: { at: '', by: 'Farid', lines: [] }, filaments: FIL }),
      job(3, '2026-11-01T10:00:00Z'),
    ], [], NOW);
    expect(summary).toBe('Impressions archivées : 3 au total ; 2 ces 7 derniers jours (dont 1 échouée(s), 0 annulée(s)) ; 1 à déduire du stock (piece_1).');
  });

  it('au plus 20 impressions détaillées', () => {
    const many = Array.from({ length: 30 }, (_, i) => job(i, `2026-12-${String(1 + (i % 14)).padStart(2, '0')}T10:00:00Z`));
    expect(printContext(many, [], NOW).jobLines.split('\n')).toHaveLength(20);
  });
});
