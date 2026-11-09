import { Machine, PrinterStatus, PrintJob, Reservation, ReservationStatus } from '../types';
import { matchPrinter } from './printerMatch';
import { matchesPrintSearch } from './printJobs';
import { needsDeduction } from './filamentStock';
import { ACTIVE_PRINT_STATES } from './printerStatus';

// Fil d'activité des machines : impressions (fréquentes) et réservations (plus rares) réunies,
// par jour, les plus récentes d'abord ; réservations à venir en tête.

export type FeedFilter = 'all' | 'prints' | 'reservations' | 'deduct';

export type FeedItem =
  | { kind: 'print'; key: string; t: number; job: PrintJob }
  | { kind: 'reservation'; key: string; t: number; reservation: Reservation; prints: PrintJob[] };

export interface FeedDay { day: string; label: string; items: FeedItem[]; prints: number; reservations: number }

export interface Feed { upcoming: Reservation[]; days: FeedDay[]; total: number }

const OPEN: ReservationStatus[] = ['Confirmée', 'En attente', 'En cours'];
const pad = (n: number) => String(n).padStart(2, '0');

/** « 2026-11-09T14:05 » : heure locale, au format des créneaux de réservation */
export const localIso = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Jour local « 2026-11-09 » d'une date ISO (impressions, en UTC) */
export const localDay = (iso: string) => localIso(new Date(iso)).slice(0, 10);

/** Réservation à venir ou en cours : ouverte et créneau pas encore terminé */
export const isUpcomingReservation = (r: Reservation, now: Date) => OPEN.includes(r.status) && r.dateEnd >= localIso(now);

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export const matchesReservationSearch = (r: Reservation, query: string) => {
  const q = norm(query.trim());
  if (!q) return true;
  const hay = norm([r.machineName, r.reservedBy, r.reservedClass, r.purpose, r.status].filter(Boolean).join(' '));
  return q.split(/\s+/).every(w => hay.includes(w));
};

/** Impressions d'une fiche Machine : numéro de série, sinon meilleure correspondance de noms */
export const jobsOfMachine = (jobs: PrintJob[], machine: Machine | undefined, machines: Machine[]) => {
  if (!machine) return jobs;
  const printers = [...new Map([...jobs].reverse().map(j => [j.printer_serial, { serial: j.printer_serial, name: j.printer_name }])).values()];
  const printer = matchPrinter(machine, printers, machines);
  return jobs.filter(j => (printer ? j.printer_serial === printer.serial : machine.name === j.printer_name));
};

const DAY_FMT: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long' };

/** « Aujourd'hui », « Hier », « lundi 3 novembre » (année ajoutée si ce n'est pas l'année en cours) */
export const dayLabel = (day: string, now: Date) => {
  const today = localIso(now).slice(0, 10);
  const y = new Date(now); y.setDate(y.getDate() - 1);
  if (day === today) return "Aujourd'hui";
  if (day === localIso(y).slice(0, 10)) return 'Hier';
  const d = new Date(`${day}T12:00`);
  const label = d.toLocaleDateString('fr-FR', d.getFullYear() === now.getFullYear() ? DAY_FMT : { ...DAY_FMT, year: 'numeric' });
  return label.charAt(0).toUpperCase() + label.slice(1);
};

interface FeedInput {
  jobs: PrintJob[];
  reservations: Reservation[];
  machines: Machine[];
  filter: FeedFilter;
  machineId: string;   // 'all' ou id de la fiche
  query: string;
  now: Date;
}

export const buildFeed = ({ jobs, reservations, machines, filter, machineId, query, now }: FeedInput): Feed => {
  const machine = machines.find(m => m.id === machineId);
  const showPrints = filter !== 'reservations';
  const showReservations = filter === 'all' || filter === 'reservations';
  const byReservation = new Map<string, PrintJob[]>();
  jobs.forEach(j => { if (j.reservation_id) byReservation.set(j.reservation_id, [...(byReservation.get(j.reservation_id) ?? []), j]); });

  const res = showReservations
    ? reservations.filter(r => (!machine || r.machineId === machine.id) && matchesReservationSearch(r, query))
    : [];
  const upcoming = res.filter(r => isUpcomingReservation(r, now)).sort((a, b) => a.dateStart.localeCompare(b.dateStart));

  const items: FeedItem[] = [];
  if (showPrints) {
    jobsOfMachine(jobs, machine, machines)
      .filter(j => matchesPrintSearch(j, query) && (filter !== 'deduct' || needsDeduction(j)))
      .forEach(j => items.push({ kind: 'print', key: `p${j.id}`, t: new Date(j.ended_at).getTime(), job: j }));
  }
  res.filter(r => !isUpcomingReservation(r, now))
    .forEach(r => items.push({ kind: 'reservation', key: `r${r.id}`, t: new Date(r.dateStart).getTime(), reservation: r, prints: byReservation.get(r.id) ?? [] }));
  items.sort((a, b) => b.t - a.t);

  const days: FeedDay[] = [];
  for (const it of items) {
    const day = it.kind === 'print' ? localDay(it.job.ended_at) : it.reservation.dateStart.slice(0, 10);
    let group = days[days.length - 1];
    if (!group || group.day !== day) {
      group = { day, label: dayLabel(day, now), items: [], prints: 0, reservations: 0 };
      days.push(group);
    }
    group.items.push(it);
    if (it.kind === 'print') group.prints++; else group.reservations++;
  }
  return { upcoming, days, total: items.length + upcoming.length };
};

/** Garde les `limit` premiers éléments du fil (pagination « Afficher plus »), jours compris */
export const limitFeed = (days: FeedDay[], limit: number): FeedDay[] => {
  const out: FeedDay[] = [];
  let left = limit;
  for (const d of days) {
    if (left <= 0) break;
    const items = d.items.slice(0, left);
    left -= items.length;
    out.push({ ...d, items });
  }
  return out;
};

export interface FeedStats { live: number; upcoming: number; prints7: number; failed7: number; toDeduct: number }

/** Chiffres du haut de page : en cours, réservations à venir, impressions des 7 derniers jours, à déduire */
export const feedStats = (jobs: PrintJob[], reservations: Reservation[], statuses: PrinterStatus[], now: Date): FeedStats => {
  const since = now.getTime() - 7 * 24 * 3600 * 1000;
  const recent = jobs.filter(j => new Date(j.ended_at).getTime() >= since);
  return {
    live: statuses.filter(s => ACTIVE_PRINT_STATES.includes(s.state)).length,
    upcoming: reservations.filter(r => isUpcomingReservation(r, now)).length,
    prints7: recent.length,
    failed7: recent.filter(j => j.result === 'failed').length,
    toDeduct: jobs.filter(needsDeduction).length,
  };
};

/** Impressions qui occupent un jour du calendrier (début et fin en heure locale) */
export const printsOnDay = (jobs: PrintJob[], day: string) =>
  jobs.filter(j => localDay(j.started_at ?? j.ended_at) <= day && localDay(j.ended_at) >= day);
