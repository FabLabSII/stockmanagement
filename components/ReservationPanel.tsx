
import React, { useState, useMemo } from 'react';
import { Reservation, Machine, TeamMember, ReservationStatus, PrinterStatus, PrintJob, InventoryItem, AppSettings } from '../types';
import { ACTIVE_PRINT_STATES, PrintArchive } from '../services/printerStatus';
import { knownProjects } from '../services/printJobs';
import { matchPrinter } from '../services/printerMatch';
import { buildFeed, feedStats, FeedFilter, jobsOfMachine, limitFeed, localDay, printsOnDay } from '../services/activity';
import { useThumbnailUrls } from '../services/jobMeta';
import PrintJobModal from './PrintJobModal';
import ActivityFeed, { FeedLegend, PRINT_STYLE, RESERVATION_STYLE } from './ActivityFeed';
import ConfirmModal from './ConfirmModal';
import { CalendarClock, Plus, AlertTriangle, ChevronLeft, ChevronRight, List, Box, Search, Printer, PackageMinus, Activity } from 'lucide-react';

interface ReservationPanelProps {
  reservations: Reservation[];
  machines: Machine[];
  members: TeamMember[];
  currentUser: TeamMember;
  onAddReservation: (r: Omit<Reservation, 'id'>) => void;
  onUpdateReservationStatus: (id: string, status: ReservationStatus) => void;
  printerStatuses?: PrinterStatus[];
  printArchive?: PrintArchive;
  items?: InventoryItem[];
  /** Applique les articles modifiés par une déduction de filament */
  onApplyItems?: (changed: InventoryItem[]) => void;
  settings?: AppSettings;
}

const fmtShort = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

const MONTH_FR = ['Janvier','Février','Mars','Avril','Mai','Juin','Juillet','Août','Septembre','Octobre','Novembre','Décembre'];
const PAGE = 60;   // éléments du fil affichés d'abord (puis « Afficher plus »)

const FILTERS: Array<{ id: FeedFilter; label: string }> = [
  { id: 'all', label: 'Tout' },
  { id: 'prints', label: 'Impressions' },
  { id: 'reservations', label: 'Réservations' },
  { id: 'deduct', label: 'À déduire' },
];

// Impressions (pont Raspberry du FabLab) et réservations des machines, réunies dans un même fil d'activité
const ReservationPanel: React.FC<ReservationPanelProps> = ({
  reservations, machines, members, currentUser, onAddReservation, onUpdateReservationStatus, printerStatuses = [], printArchive, items = [], onApplyItems, settings
}) => {
  const printJobs = printArchive?.jobs ?? [];
  const [openJobId, setOpenJobId] = useState<number | null>(null);
  const [deletingJob, setDeletingJob] = useState<PrintJob | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [feedFilter, setFeedFilter] = useState<FeedFilter>('all');
  const [limit, setLimit] = useState(PAGE);
  const openJob = printJobs.find(j => j.id === openJobId) ?? null;
  const projects = useMemo(() => knownProjects(printJobs, items), [printJobs, items]);

  const [isAdding, setIsAdding] = useState(false);
  const [filterMachine, setFilterMachine] = useState<string>('all');
  const [conflict, setConflict] = useState<string | null>(null);
  const [selectedMember, setSelectedMember] = useState<string>(currentUser.name);
  const [customReservedBy, setCustomReservedBy] = useState('');
  const [calViewMode, setCalViewMode] = useState<'list' | 'calendar'>('list');
  const today = new Date();
  const [calYear, setCalYear] = useState(today.getFullYear());
  const [calMonth, setCalMonth] = useState(today.getMonth());
  const [form, setForm] = useState({
    machineId: '',
    reservedBy: currentUser.name,
    reservedClass: '',
    dateStart: '',
    dateEnd: '',
    purpose: '',
    status: 'Confirmée' as ReservationStatus
  });

  const isAdmin = currentUser.role === 'Admin' || currentUser.role === 'Membre';

  const selectedMachineLiveStatus = useMemo(() => {
    if (!form.machineId || !printerStatuses.length) return null;
    const machine = machines.find(m => m.id === form.machineId);
    if (!machine) return null;
    return matchPrinter(machine, printerStatuses, machines) ?? null;
  }, [form.machineId, machines, printerStatuses]);
  const now = new Date().toISOString().slice(0, 16);

  // ── Fil d'activité ────────────────────────────────────────────────────────────
  const feed = useMemo(() => buildFeed({ jobs: printJobs, reservations, machines, filter: feedFilter, machineId: filterMachine, query, now: new Date() }),
    [printJobs, reservations, machines, feedFilter, filterMachine, query]);
  const shownDays = useMemo(() => limitFeed(feed.days, limit), [feed.days, limit]);
  const shownCount = shownDays.reduce((n, d) => n + d.items.length, 0);
  const stats = useMemo(() => feedStats(printJobs, reservations, printerStatuses, new Date()), [printJobs, reservations, printerStatuses]);
  const machineFilter = machines.find(m => m.id === filterMachine);
  const live = useMemo(() => printerStatuses.filter(p => ACTIVE_PRINT_STATES.includes(p.state) &&
    (!machineFilter || matchPrinter(machineFilter, [p], machines)) && feedFilter !== 'reservations' && feedFilter !== 'deduct'),
    [printerStatuses, machineFilter, machines, feedFilter]);
  const byReservation = useMemo(() => {
    const map = new Map<string, PrintJob[]>();
    printJobs.forEach(j => { if (j.reservation_id) map.set(j.reservation_id, [...(map.get(j.reservation_id) ?? []), j]); });
    return map;
  }, [printJobs]);
  const thumbs = useThumbnailUrls(printArchive?.thumbnailUrls, [
    ...shownDays.flatMap(d => d.items.map(it => (it.kind === 'print' ? it.job.job_meta?.thumb : null))),
    ...live.map(p => p.job_meta?.thumb),
  ]);
  const pick = (f: FeedFilter) => { setFeedFilter(f); setLimit(PAGE); setCalViewMode('list'); };

  const checkConflict = (machineId: string, start: string, end: string): boolean =>
    reservations.some(r =>
      r.machineId === machineId &&
      r.status !== 'Annulée' &&
      r.status !== 'Terminée' &&
      r.dateStart < end &&
      r.dateEnd > start
    );

  const resolvedReservedBy = selectedMember === 'autre' ? customReservedBy : selectedMember;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setConflict(null);
    if (!resolvedReservedBy.trim()) { setConflict('Veuillez renseigner le nom du réservant.'); return; }
    if (form.dateEnd <= form.dateStart) {
      setConflict('La date de fin doit être postérieure à la date de début.');
      return;
    }
    if (checkConflict(form.machineId, form.dateStart, form.dateEnd)) {
      const machine = machines.find(m => m.id === form.machineId);
      setConflict(`Conflit : ${machine?.name} est déjà réservée sur ce créneau.`);
      return;
    }
    const machine = machines.find(m => m.id === form.machineId);
    onAddReservation({ ...form, reservedBy: resolvedReservedBy.trim(), machineName: machine?.name || '' });
    setForm({ machineId: '', reservedBy: currentUser.name, reservedClass: '', dateStart: '', dateEnd: '', purpose: '', status: 'Confirmée' });
    setSelectedMember(currentUser.name);
    setCustomReservedBy('');
    setIsAdding(false);
  };

  // ── Calendrier : réservations (violet) et impressions (couleur du résultat) ─────
  const calFirstDow = (new Date(calYear, calMonth, 1).getDay() + 6) % 7; // Lun = 0
  const calDaysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
  const calCells: (number | null)[] = [
    ...Array(calFirstDow).fill(null),
    ...Array.from({ length: calDaysInMonth }, (_, i) => i + 1),
  ];
  const todayStr = localDay(today.toISOString());
  const calJobs = useMemo(() => jobsOfMachine(printJobs, machineFilter, machines), [printJobs, machineFilter, machines]);

  const navMonth = (delta: number) => {
    const d = new Date(calYear, calMonth + delta);
    setCalYear(d.getFullYear());
    setCalMonth(d.getMonth());
  };

  const calReservationsForDay = (dateStr: string) =>
    reservations.filter(r =>
      r.status !== 'Annulée' &&
      (!machineFilter || r.machineId === machineFilter.id) &&
      r.dateStart <= dateStr + 'T23:59' &&
      r.dateEnd   >= dateStr + 'T00:00'
    );

  const KPI = 'bg-white p-4 rounded-xl border shadow-sm text-left transition-shadow hover:shadow-md focus:ring-2 focus:ring-indigo-500 outline-none';

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <button type="button" onClick={() => pick('prints')} className={`${KPI} ${stats.live ? 'border-blue-200' : 'border-slate-200'}`}>
          <p className="text-2xl font-bold text-blue-600 flex items-center gap-2">{stats.live}{stats.live > 0 && <span className="w-2 h-2 rounded-full bg-blue-500 animate-pulse" />}</p>
          <p className="text-xs text-slate-500 mt-1 font-medium uppercase tracking-wider">En cours</p>
        </button>
        <button type="button" onClick={() => pick('prints')} className={`${KPI} border-emerald-200`}>
          <p className="text-2xl font-bold text-emerald-600">{stats.prints7}</p>
          <p className="text-xs text-slate-500 mt-1 font-medium uppercase tracking-wider">Impressions · 7 j{stats.failed7 ? <span className="normal-case tracking-normal text-rose-500"> · {stats.failed7} échouée{stats.failed7 > 1 ? 's' : ''}</span> : null}</p>
        </button>
        <button type="button" onClick={() => pick('deduct')} className={`${KPI} ${stats.toDeduct ? 'border-amber-200' : 'border-slate-200'}`}>
          <p className={`text-2xl font-bold ${stats.toDeduct ? 'text-amber-600' : 'text-slate-400'}`}>{stats.toDeduct}</p>
          <p className="text-xs text-slate-500 mt-1 font-medium uppercase tracking-wider">À déduire du stock</p>
        </button>
        <button type="button" onClick={() => pick('reservations')} className={`${KPI} border-violet-200`}>
          <p className="text-2xl font-bold text-violet-600">{stats.upcoming}</p>
          <p className="text-xs text-slate-500 mt-1 font-medium uppercase tracking-wider">Réservations à venir</p>
        </button>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
        {/* Header */}
        <div className="p-4 sm:p-6 border-b border-slate-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
              <Activity className="w-5 h-5 text-indigo-600" />
              Impressions et réservations
            </h2>
            <p className="text-sm text-slate-500 mt-1">Tout ce qui se passe sur les machines du FabLab, jour après jour.</p>
          </div>
          <div className="flex gap-2 flex-wrap">
            <div className="flex rounded-lg border border-slate-200 overflow-hidden text-xs" role="group" aria-label="Affichage">
              <button type="button" onClick={() => setCalViewMode('list')} aria-pressed={calViewMode === 'list'}
                className={`px-3 py-2 font-medium transition-colors flex items-center gap-1 ${calViewMode === 'list' ? 'bg-indigo-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}>
                <List className="w-3 h-3" /> Fil
              </button>
              <button type="button" onClick={() => setCalViewMode('calendar')} aria-pressed={calViewMode === 'calendar'}
                className={`px-3 py-2 font-medium transition-colors flex items-center gap-1 ${calViewMode === 'calendar' ? 'bg-indigo-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}>
                <CalendarClock className="w-3 h-3" /> Calendrier
              </button>
            </div>
            {isAdmin && (
              <button type="button" onClick={() => { setIsAdding(!isAdding); setConflict(null); }}
                className="flex items-center gap-2 px-4 py-2 bg-violet-50 text-violet-700 rounded-lg hover:bg-violet-100 transition-colors font-medium border border-violet-100 text-sm">
                <Plus className="w-4 h-4" />
                Réserver une machine
              </button>
            )}
          </div>
        </div>

        {/* Formulaire ajout */}
        {isAdding && isAdmin && (
          <div className="p-6 bg-slate-50 border-b border-slate-100 animate-in fade-in slide-in-from-top-4 duration-300">
            {conflict && (
              <div className="mb-4 p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-600 text-sm flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" /> {conflict}
              </div>
            )}
            {selectedMachineLiveStatus?.state === 'RUNNING' && (
              <div className="mb-4 p-3 bg-blue-50 border border-blue-200 rounded-xl text-blue-700 text-sm flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Cette machine est <strong>actuellement en impression</strong>
                  {selectedMachineLiveStatus.percent > 0 ? ` (${selectedMachineLiveStatus.percent}%` : ''}
                  {selectedMachineLiveStatus.remaining_min > 0 ? `, ~${selectedMachineLiveStatus.remaining_min} min restantes)` : selectedMachineLiveStatus.percent > 0 ? ')' : ''}.
                  Vérifiez qu'elle sera libre au moment de votre créneau.
                </span>
              </div>
            )}
            {selectedMachineLiveStatus?.state === 'PAUSED' && (
              <div className="mb-4 p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-700 text-sm flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                Cette machine est <strong>en pause</strong> — une impression est suspendue.
              </div>
            )}
            <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Machine</label>
                <select required className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm bg-white"
                  value={form.machineId} onChange={e => setForm({ ...form, machineId: e.target.value })}>
                  <option value="">Sélectionner...</option>
                  {machines.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Réservé par</label>
                <select className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm bg-white"
                  value={selectedMember} onChange={e => setSelectedMember(e.target.value)}>
                  <option value="">Sélectionner...</option>
                  {members.map(m => (
                    <option key={m.id} value={m.name}>{m.name} ({m.role})</option>
                  ))}
                  <option value="autre">Autre...</option>
                </select>
                {selectedMember === 'autre' && (
                  <input required type="text" placeholder="Nom Prénom" className="w-full mt-2 px-3 py-2 border border-indigo-300 rounded-xl text-sm"
                    value={customReservedBy} onChange={e => setCustomReservedBy(e.target.value)} />
                )}
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Classe</label>
                <input required type="text" placeholder="Ex: Tle SI, 1ère STI2D..." className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
                  value={form.reservedClass} onChange={e => setForm({ ...form, reservedClass: e.target.value })} />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Début</label>
                <input required type="datetime-local" min={now} className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
                  value={form.dateStart} onChange={e => setForm({ ...form, dateStart: e.target.value })} />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Fin</label>
                <input required type="datetime-local" min={form.dateStart || now} className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
                  value={form.dateEnd} onChange={e => setForm({ ...form, dateEnd: e.target.value })} />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Objet / Projet</label>
                <input required type="text" placeholder="Description du projet" className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
                  value={form.purpose} onChange={e => setForm({ ...form, purpose: e.target.value })} />
              </div>
              <div className="md:col-span-2 lg:col-span-3 flex justify-end gap-3 pt-2">
                <button type="button" onClick={() => setIsAdding(false)}
                  className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-xl text-sm font-medium">Annuler</button>
                <button type="submit"
                  className="px-6 py-2 bg-slate-900 text-white rounded-xl text-sm font-bold hover:bg-slate-800">
                  Confirmer la réservation
                </button>
              </div>
            </form>
          </div>
        )}


        {/* Filtres */}
        <div className="px-4 sm:px-6 py-3 border-b border-slate-100 space-y-2.5">
          <div className="flex flex-col md:flex-row md:items-center gap-2">
            {calViewMode === 'list' && (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Afficher">
                {FILTERS.map(f => (
                  <button key={f.id} type="button" onClick={() => pick(f.id)} aria-pressed={feedFilter === f.id}
                    className={`px-3 py-1.5 rounded-full border text-xs font-medium transition-colors flex items-center gap-1 ${feedFilter === f.id ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}>
                    {f.id === 'prints' && <Printer className="w-3 h-3" />}
                    {f.id === 'reservations' && <CalendarClock className="w-3 h-3" />}
                    {f.id === 'deduct' && <PackageMinus className="w-3 h-3" />}
                    {f.label}
                    {f.id === 'deduct' && stats.toDeduct > 0 && <span className="px-1 rounded bg-amber-100 text-amber-700 text-[10px] font-bold">{stats.toDeduct}</span>}
                  </button>
                ))}
              </div>
            )}
            <select className="px-3 py-2 border border-slate-200 rounded-lg text-xs bg-white md:w-48" aria-label="Machine"
              value={filterMachine} onChange={e => { setFilterMachine(e.target.value); setLimit(PAGE); }}>
              <option value="all">Toutes les machines</option>
              {machines.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
            {calViewMode === 'list' && (
              <div className="relative flex-1 min-w-0 md:min-w-[14rem]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input type="search" value={query} onChange={e => { setQuery(e.target.value); setLimit(PAGE); }} aria-label="Rechercher"
                  placeholder="Pièce, objet, projet, classe, personne…"
                  className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-lg text-sm" />
              </div>
            )}
          </div>
          <FeedLegend />
        </div>

        {archiveError && (
          <div className="mx-4 sm:mx-6 mt-3 p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-600 text-sm flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" /> {archiveError}
          </div>
        )}

        {/* ── Vue Calendrier ──────────────────────────────────────────────────── */}
        {calViewMode === 'calendar' && (
          <div className="p-4">
            <div className="flex items-center justify-between mb-4 px-2">
              <button type="button" onClick={() => navMonth(-1)} aria-label="Mois précédent"
                className="p-2 hover:bg-slate-100 rounded-lg transition-colors text-slate-600">
                <ChevronLeft className="w-5 h-5" />
              </button>
              <span className="font-bold text-slate-800 capitalize text-base">
                {MONTH_FR[calMonth]} {calYear}
              </span>
              <button type="button" onClick={() => navMonth(1)} aria-label="Mois suivant"
                className="p-2 hover:bg-slate-100 rounded-lg transition-colors text-slate-600">
                <ChevronRight className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-7 gap-1 mb-1">
              {['Lun','Mar','Mer','Jeu','Ven','Sam','Dim'].map(d => (
                <div key={d} className="text-center text-[10px] font-bold text-slate-400 uppercase py-1">{d}</div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1">
              {calCells.map((day, i) => {
                if (day === null) return <div key={`pad-${i}`} />;
                const dateStr = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                const dayRes = calReservationsForDay(dateStr);
                const dayJobs = printsOnDay(calJobs, dateStr);
                const entries = [
                  ...dayRes.map(r => ({ key: `r${r.id}`, cls: RESERVATION_STYLE.chip, label: r.machineName, icon: CalendarClock, open: undefined as undefined | (() => void),
                    title: `Réservation — ${r.machineName}\n${r.reservedBy}${r.reservedClass ? ` (${r.reservedClass})` : ''}\n${r.purpose}\n${r.status}` })),
                  ...dayJobs.map(j => ({ key: `p${j.id}`, cls: PRINT_STYLE[j.result].chip, label: j.job_name || 'Sans nom', icon: Box, open: () => setOpenJobId(j.id),
                    title: `Impression ${PRINT_STYLE[j.result].label.toLowerCase()} — ${j.job_name || 'sans nom'}\n${j.printer_name}, fin ${fmtShort(j.ended_at)}` })),
                ];
                const isToday = dateStr === todayStr;
                return (
                  <div key={day}
                    className={`min-h-[72px] border rounded-lg p-1 sm:p-1.5 transition-colors ${isToday ? 'border-indigo-400 bg-indigo-50' : 'border-slate-100 hover:bg-slate-50'}`}>
                    <div className={`text-xs font-bold mb-1 ${isToday ? 'text-indigo-600' : 'text-slate-400'}`}>{day}</div>
                    {entries.slice(0, 3).map(e => (
                      <button type="button" key={e.key} onClick={e.open} disabled={!e.open} title={e.title}
                        className={`${e.cls} w-full rounded px-1 py-0.5 text-[9px] font-semibold mb-0.5 flex items-center gap-0.5 text-left ${e.open ? 'hover:brightness-95' : 'cursor-default'}`}>
                        <e.icon className="w-2.5 h-2.5 shrink-0" /><span className="truncate">{e.label}</span>
                      </button>
                    ))}
                    {entries.length > 3 && <div className="text-[9px] text-slate-400 font-semibold px-1">+ {entries.length - 3}</div>}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ── Fil d'activité ──────────────────────────────────────────────────── */}
        {calViewMode === 'list' && (
          <ActivityFeed
            live={live}
            upcoming={feed.upcoming}
            days={shownDays}
            thumbs={thumbs}
            currentUser={currentUser}
            isAdmin={isAdmin}
            printsOfReservation={id => byReservation.get(id) ?? []}
            onOpenJob={setOpenJobId}
            onDeleteJob={j => { setArchiveError(null); setDeletingJob(j); }}
            onStatus={onUpdateReservationStatus}
            hasMore={shownCount < feed.days.reduce((n, d) => n + d.items.length, 0)}
            onShowMore={() => setLimit(limit + PAGE)}
            empty={query ? 'Aucune impression ni réservation ne correspond à la recherche.'
              : feedFilter === 'deduct' ? 'Aucune impression à déduire du stock.'
              : feedFilter === 'reservations' ? 'Aucune réservation.'
              : feedFilter === 'prints' ? 'Aucune impression enregistrée pour le moment.'
              : 'Aucune impression ni réservation pour le moment.'}
          />
        )}
      </div>

      {openJob && printArchive && (
        <PrintJobModal
          key={openJob.id}
          job={openJob}
          archive={printArchive}
          currentUser={currentUser}
          reservation={reservations.find(r => r.id === openJob.reservation_id)}
          projects={projects}
          members={members}
          settings={settings}
          items={items}
          onApplyItems={onApplyItems}
          onClose={() => setOpenJobId(null)}
        />
      )}
      <ConfirmModal
        isOpen={!!deletingJob}
        title="Supprimer l'impression annulée"
        message={deletingJob ? `« ${deletingJob.job_name || 'Sans nom'} » (${deletingJob.printer_name}, ${fmtShort(deletingJob.ended_at)}) sera retirée de l'archive, avec ses photos.` : ''}
        onConfirm={() => { const j = deletingJob; if (j && printArchive) printArchive.remove(j).then(err => setArchiveError(err)); }}
        onClose={() => setDeletingJob(null)}
      />
    </div>
  );
};

export default ReservationPanel;
