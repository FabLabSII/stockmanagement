import { beforeAll, describe, expect, it } from 'vitest';
import { buildFeed, dayLabel, feedStats, isUpcomingReservation, limitFeed, localDay, printsOnDay } from './activity';
import { FabLabLocation, Machine, MachineStatus, PrinterStatus, PrintJob, Reservation } from '../types';

beforeAll(() => { process.env.TZ = 'Europe/Paris'; });

const NOW = new Date('2026-11-09T15:00:00+01:00');   // lundi 9 novembre, 15 h à Paris

const machines: Machine[] = [
  { id: 'm1', name: 'Bambu X1C 1', model: 'X1C', serialNumber: 'SER302', status: MachineStatus.OPERATIONAL, location: FabLabLocation.TLE },
  { id: 'm2', name: 'Bambu X1C 2', model: 'X1C', serialNumber: 'SER370', status: MachineStatus.OPERATIONAL, location: FabLabLocation.TLE },
  { id: 'm3', name: 'Découpe laser', model: 'Trotec', status: MachineStatus.OPERATIONAL, location: FabLabLocation.TLE },
];

const FIL = [{ slot: 'A1', type: 'PLA', brand: null, color: 'FFFFFF', uuid: null, weight: 1000, remain_start: null, remain_end: null, used_g: 12, used_m: 4, source: 'fichier' }];
const job = (id: number, ended: string, over: Partial<PrintJob> = {}): PrintJob => ({
  id, printer_serial: 'SER302', printer_name: 'Bambu X1C 1', job_name: `piece_${id}`, result: 'finished',
  started_at: null, ended_at: ended, error_code: null, reservation_id: null, reserved_by: null, ...over,
});
const res = (id: string, start: string, end: string, over: Partial<Reservation> = {}): Reservation => ({
  id, machineId: 'm1', machineName: 'Bambu X1C 1', reservedBy: 'Léa Martin', reservedClass: '1ère STI2D',
  dateStart: start, dateEnd: end, purpose: 'Robot suiveur', status: 'Confirmée', ...over,
});

const JOBS = [
  job(1, '2026-11-09T13:30:00Z', { filaments: FIL }),                                            // aujourd'hui 14 h 30, à déduire
  job(2, '2026-11-09T08:00:00Z', { printer_serial: 'SER370', printer_name: 'Bambu X1C 2', result: 'failed',
    job_meta: { objects: [{ name: 'engrenage', count: 2 }] } }),                                   // aujourd'hui 9 h
  job(3, '2026-11-08T16:00:00Z', { reservation_id: 'r-past', reserved_by: 'Léa Martin', filaments: FIL,
    stock_deduction: { at: '', by: 'Farid', lines: [] } }),                                        // hier, déjà déduite
  job(4, '2026-10-20T10:00:00Z', { result: 'cancelled' }),
];
const RES = [
  res('r-past', '2026-11-08T14:00', '2026-11-08T18:00', { status: 'Terminée' }),
  res('r-next', '2026-11-12T10:00', '2026-11-12T12:00', { machineId: 'm3', machineName: 'Découpe laser', reservedClass: 'Tle SI', purpose: 'Boîtier' }),
  res('r-soon', '2026-11-10T08:00', '2026-11-10T10:00'),
  res('r-forgot', '2026-11-02T08:00', '2026-11-02T10:00'),                                        // jamais clôturée
];
const feed = (over: Partial<Parameters<typeof buildFeed>[0]> = {}) =>
  buildFeed({ jobs: JOBS, reservations: RES, machines, filter: 'all', machineId: 'all', query: '', now: NOW, ...over });

describe('fil d\'activité', () => {
  it('réservations à venir en tête, puis jour par jour, le plus récent d\'abord', () => {
    const f = feed();
    expect(f.upcoming.map(r => r.id)).toEqual(['r-soon', 'r-next']);
    expect(f.days.map(d => d.label)).toEqual(["Aujourd'hui", 'Hier', 'Lundi 2 novembre', 'Mardi 20 octobre']);
    expect(f.days[0].items.map(i => i.key)).toEqual(['p1', 'p2']);
    expect(f.days[1].items.map(i => i.key)).toEqual(['p3', 'rr-past']);   // impression de 17 h, réservation de 14 h
    expect([f.days[1].prints, f.days[1].reservations]).toEqual([1, 1]);
    expect(f.total).toBe(8);
  });
  it('la réservation passée garde ses impressions', () => {
    const r = feed().days[1].items.find(i => i.kind === 'reservation');
    expect(r?.kind === 'reservation' && r.prints.map(j => j.id)).toEqual([3]);
  });
  it('une réservation jamais clôturée mais passée n\'est plus « à venir »', () => {
    expect(isUpcomingReservation(RES[3], NOW)).toBe(false);
    expect(feed().days.find(d => d.day === '2026-11-02')?.items[0].key).toBe('rr-forgot');
  });
  it('filtres : impressions, réservations, à déduire', () => {
    const prints = feed({ filter: 'prints' });
    expect([prints.upcoming.length, prints.days.flatMap(d => d.items).every(i => i.kind === 'print')]).toEqual([0, true]);
    const reservations = feed({ filter: 'reservations' });
    expect(reservations.upcoming.length).toBe(2);
    expect(reservations.days.flatMap(d => d.items).map(i => i.key)).toEqual(['rr-past', 'rr-forgot']);
    expect(feed({ filter: 'deduct' }).days.flatMap(d => d.items).map(i => i.key)).toEqual(['p1']);
  });
  it('par machine : impressions par numéro de série, réservations par fiche', () => {
    const x2 = feed({ machineId: 'm2' });
    expect(x2.days.flatMap(d => d.items).map(i => i.key)).toEqual(['p2']);
    expect(x2.upcoming).toEqual([]);
    expect(feed({ machineId: 'm3' }).upcoming.map(r => r.id)).toEqual(['r-next']);
  });
  it('recherche : objet d\'une impression, classe ou projet d\'une réservation', () => {
    expect(feed({ query: 'engrenage' }).days.flatMap(d => d.items).map(i => i.key)).toEqual(['p2']);
    expect(feed({ query: 'tle si' }).upcoming.map(r => r.id)).toEqual(['r-next']);
    expect(feed({ query: 'boitier' }).upcoming.map(r => r.id)).toEqual(['r-next']);   // sans accent
  });
  it('« Afficher plus » : limite par élément, jours compris', () => {
    const days = limitFeed(feed().days, 3);
    expect(days.map(d => d.items.length)).toEqual([2, 1]);
  });
});

describe('dates', () => {
  it('jour local d\'une impression (fuseau de Paris)', () => {
    expect(localDay('2026-11-08T23:30:00Z')).toBe('2026-11-09');
  });
  it('libellés des jours', () => {
    expect(dayLabel('2026-11-09', NOW)).toBe("Aujourd'hui");
    expect(dayLabel('2026-11-08', NOW)).toBe('Hier');
    expect(dayLabel('2025-12-24', NOW)).toBe('Mercredi 24 décembre 2025');
  });
  it('calendrier : une impression de nuit occupe les deux jours', () => {
    const night = job(9, '2026-11-10T05:00:00Z', { started_at: '2026-11-09T20:00:00Z' });
    expect([printsOnDay([night], '2026-11-09').length, printsOnDay([night], '2026-11-10').length, printsOnDay([night], '2026-11-11').length]).toEqual([1, 1, 0]);
  });
});

describe('chiffres du haut de page', () => {
  it('en cours, impressions des 7 derniers jours, à déduire, réservations à venir', () => {
    const statuses = [{ state: 'RUNNING' }, { state: 'IDLE' }, { state: 'PAUSED' }] as PrinterStatus[];
    expect(feedStats(JOBS, RES, statuses, NOW)).toEqual({ live: 2, upcoming: 2, prints7: 3, failed7: 1, toDeduct: 1 });
  });
});
