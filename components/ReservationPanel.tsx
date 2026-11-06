
import React, { useState, useMemo } from 'react';
import { Reservation, Machine, TeamMember, ReservationStatus, PrinterStatus, PrintJob, InventoryItem, AppSettings } from '../types';
import { PRINT_RESULT_LABEL, PrintArchive } from '../services/printerStatus';
import { canDeletePrintJob, isCameraPhoto, knownProjects, matchesPrintSearch } from '../services/printJobs';
import { needsDeduction } from '../services/filamentStock';
import { matchPrinter } from '../services/printerMatch';
import PrintJobModal from './PrintJobModal';
import { PieceThumb } from './PieceThumb';
import { modelTitle, objectsText, useThumbnailUrls } from '../services/jobMeta';
import ConfirmModal from './ConfirmModal';
import { CalendarClock, Plus, CheckCircle, XCircle, AlertTriangle, ChevronLeft, ChevronRight, List, Archive, PlayCircle, Box, Camera, Pencil, Trash2, Search, GraduationCap } from 'lucide-react';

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

const RESULT_STYLES: Record<PrintJob['result'], string> = {
  finished:  'bg-emerald-50 text-emerald-700 border-emerald-200',
  failed:    'bg-rose-50 text-rose-700 border-rose-200',
  cancelled: 'bg-slate-50 text-slate-500 border-slate-200',
};

const fmtShort = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

const duration = (job: PrintJob) => {
  if (!job.started_at) return '';
  const min = Math.max(0, Math.round((new Date(job.ended_at).getTime() - new Date(job.started_at).getTime()) / 60000));
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
};

// Pastille « pièce imprimée » (nom, résultat, heure de fin) ; ouvre la fiche de l'impression
const JobChip: React.FC<{ job: PrintJob; onOpen: () => void }> = ({ job, onOpen }) => (
  <button
    type="button"
    onClick={onOpen}
    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium max-w-full hover:brightness-95 ${RESULT_STYLES[job.result]}`}
    title={`${PRINT_RESULT_LABEL[job.result]} le ${fmtShort(job.ended_at)}${duration(job) ? ` (${duration(job)})` : ''}${job.error_code ? ` · erreur ${job.error_code}` : ''}${job.project ? `\nProjet : ${job.project}` : ''}\nCliquer pour voir ou compléter`}
  >
    <Box className="w-3 h-3 shrink-0" />
    <span className="truncate">{job.job_name || 'Sans nom'}</span>
    {!!job.photos?.length && <Camera className="w-3 h-3 shrink-0 opacity-70" />}
  </button>
);

const STATUS_STYLES: Record<ReservationStatus, string> = {
  'Confirmée':  'bg-emerald-100 text-emerald-700 border-emerald-200',
  'En attente': 'bg-amber-100 text-amber-700 border-amber-200',
  'Annulée':    'bg-rose-100 text-rose-700 border-rose-200',
  'Terminée':   'bg-slate-100 text-slate-600 border-slate-200',
  'En cours':   'bg-blue-100 text-blue-700 border-blue-200',
};

const CAL_COLORS = [
  'bg-indigo-200 text-indigo-900',
  'bg-emerald-200 text-emerald-900',
  'bg-violet-200 text-violet-900',
  'bg-amber-200 text-amber-900',
  'bg-rose-200 text-rose-900',
  'bg-cyan-200 text-cyan-900',
  'bg-blue-200 text-blue-900',
  'bg-orange-200 text-orange-900',
];

const MONTH_FR = ['Janvier','Février','Mars','Avril','Mai','Juin','Juillet','Août','Septembre','Octobre','Novembre','Décembre'];

const ReservationPanel: React.FC<ReservationPanelProps> = ({
  reservations, machines, members, currentUser, onAddReservation, onUpdateReservationStatus, printerStatuses = [], printArchive, items = [], onApplyItems, settings
}) => {
  const printJobs = printArchive?.jobs ?? [];
  const [openJobId, setOpenJobId] = useState<number | null>(null);
  const [deletingJob, setDeletingJob] = useState<PrintJob | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const [archiveSearch, setArchiveSearch] = useState('');
  const openJob = printJobs.find(j => j.id === openJobId) ?? null;
  const projects = useMemo(() => knownProjects(printJobs, items), [printJobs, items]);

  const jobsByReservation = useMemo(() => {
    const map = new Map<string, PrintJob[]>();
    for (const j of printJobs) {
      if (j.reservation_id) map.set(j.reservation_id, [...(map.get(j.reservation_id) ?? []), j]);
    }
    return map;
  }, [printJobs]);
  const [showArchive, setShowArchive] = useState(true); // rubrique dépliée par défaut
  const [isAdding, setIsAdding] = useState(false);
  const [filterMachine, setFilterMachine] = useState<string>('all');
  const archiveRows = useMemo(() => {
    const machine = machines.find(m => m.id === filterMachine);
    // Imprimante de la fiche : numéro de série, sinon meilleure correspondance de noms (impressions archivées)
    const printers = [...new Map([...printJobs].reverse().map(j => [j.printer_serial, { serial: j.printer_serial, name: j.printer_name }])).values()];   // nom le plus récent
    const printer = machine ? matchPrinter(machine, printers, machines) : undefined;
    return printJobs.filter(j =>
      (!machine || (printer ? j.printer_serial === printer.serial : machine.name === j.printer_name)) &&
      matchesPrintSearch(j, archiveSearch));
  }, [printJobs, machines, filterMachine, archiveSearch]);
  const archiveThumbs = useThumbnailUrls(printArchive?.thumbnailUrls,
    showArchive ? archiveRows.slice(0, 100).map(j => j.job_meta?.thumb) : []);
  const [filterStatus, setFilterStatus] = useState<'upcoming' | 'all'>('upcoming');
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

  const machineColorMap = useMemo(() => {
    const map: Record<string, string> = {};
    machines.forEach((m, i) => { map[m.id] = CAL_COLORS[i % CAL_COLORS.length]; });
    return map;
  }, [machines]);

  const filteredReservations = useMemo(() => {
    let result = reservations;
    if (filterMachine !== 'all') result = result.filter(r => r.machineId === filterMachine);
    if (filterStatus === 'upcoming') result = result.filter(r => r.status !== 'Annulée' && r.status !== 'Terminée');
    return result.sort((a, b) => a.dateStart.localeCompare(b.dateStart));
  }, [reservations, filterMachine, filterStatus]);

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

  const upcomingCount = reservations.filter(r => r.status === 'Confirmée' || r.status === 'En attente').length;

  // ── Calendrier ────────────────────────────────────────────────────────────────
  const calFirstDow = (new Date(calYear, calMonth, 1).getDay() + 6) % 7; // Lun = 0
  const calDaysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
  const calCells: (number | null)[] = [
    ...Array(calFirstDow).fill(null),
    ...Array.from({ length: calDaysInMonth }, (_, i) => i + 1),
  ];
  const todayStr = today.toISOString().split('T')[0];

  const navMonth = (delta: number) => {
    const d = new Date(calYear, calMonth + delta);
    setCalYear(d.getFullYear());
    setCalMonth(d.getMonth());
  };

  const calReservationsForDay = (day: number) => {
    const dateStr = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const dayStart = dateStr + 'T00:00';
    const dayEnd   = dateStr + 'T23:59';
    return reservations.filter(r =>
      r.status !== 'Annulée' &&
      r.dateStart <= dayEnd &&
      r.dateEnd   >= dayStart
    );
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-3 gap-4">
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm text-center">
          <p className="text-2xl font-bold text-indigo-600">{upcomingCount}</p>
          <p className="text-xs text-slate-500 mt-1 font-medium uppercase tracking-wider">À venir</p>
        </div>
        <div className="bg-white p-4 rounded-xl border border-emerald-200 shadow-sm text-center">
          <p className="text-2xl font-bold text-emerald-600">{reservations.filter(r => r.status === 'Terminée').length}</p>
          <p className="text-xs text-slate-500 mt-1 font-medium uppercase tracking-wider">Terminées</p>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm text-center">
          <p className="text-2xl font-bold text-slate-800">{machines.length}</p>
          <p className="text-xs text-slate-500 mt-1 font-medium uppercase tracking-wider">Machines</p>
        </div>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-slate-200">
        {/* Header */}
        <div className="p-6 border-b border-slate-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
              <CalendarClock className="w-5 h-5 text-indigo-600" />
              Réservations Machines
            </h2>
            <p className="text-sm text-slate-500 mt-1">Planifiez l'utilisation des équipements par classe.</p>
          </div>
          <div className="flex gap-2 flex-wrap">
            {/* Vue toggle */}
            <div className="flex rounded-lg border border-slate-200 overflow-hidden text-xs">
              <button onClick={() => setCalViewMode('list')}
                className={`px-3 py-2 font-medium transition-colors flex items-center gap-1 ${calViewMode === 'list' ? 'bg-indigo-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}>
                <List className="w-3 h-3" /> Liste
              </button>
              <button onClick={() => setCalViewMode('calendar')}
                className={`px-3 py-2 font-medium transition-colors flex items-center gap-1 ${calViewMode === 'calendar' ? 'bg-indigo-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}>
                <CalendarClock className="w-3 h-3" /> Calendrier
              </button>
            </div>

            {calViewMode === 'list' && (
              <>
                <div className="flex rounded-lg border border-slate-200 overflow-hidden text-xs">
                  {(['upcoming', 'all'] as const).map(f => (
                    <button key={f} onClick={() => setFilterStatus(f)}
                      className={`px-3 py-2 font-medium transition-colors ${filterStatus === f ? 'bg-indigo-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}>
                      {f === 'upcoming' ? 'À venir' : 'Toutes'}
                    </button>
                  ))}
                </div>
                <select className="px-3 py-2 border border-slate-200 rounded-lg text-xs bg-white"
                  value={filterMachine} onChange={e => setFilterMachine(e.target.value)}>
                  <option value="all">Toutes les machines</option>
                  {machines.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </>
            )}

            {isAdmin && (
              <button onClick={() => { setIsAdding(!isAdding); setConflict(null); }}
                className="flex items-center gap-2 px-4 py-2 bg-indigo-50 text-indigo-600 rounded-lg hover:bg-indigo-100 transition-colors font-medium border border-indigo-100">
                <Plus className="w-4 h-4" />
                Réserver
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

        {/* ── Vue Calendrier ──────────────────────────────────────────────────── */}
        {calViewMode === 'calendar' && (
          <div className="p-4">
            {/* Navigation mois */}
            <div className="flex items-center justify-between mb-4 px-2">
              <button onClick={() => navMonth(-1)}
                className="p-2 hover:bg-slate-100 rounded-lg transition-colors text-slate-600">
                <ChevronLeft className="w-5 h-5" />
              </button>
              <span className="font-bold text-slate-800 capitalize text-base">
                {MONTH_FR[calMonth]} {calYear}
              </span>
              <button onClick={() => navMonth(1)}
                className="p-2 hover:bg-slate-100 rounded-lg transition-colors text-slate-600">
                <ChevronRight className="w-5 h-5" />
              </button>
            </div>

            {/* Légende machines */}
            {machines.length > 0 && (
              <div className="flex flex-wrap gap-2 mb-4 px-2">
                {machines.map((m, i) => (
                  <span key={m.id} className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${CAL_COLORS[i % CAL_COLORS.length]}`}>
                    {m.name}
                  </span>
                ))}
              </div>
            )}

            {/* En-têtes jours */}
            <div className="grid grid-cols-7 gap-1 mb-1">
              {['Lun','Mar','Mer','Jeu','Ven','Sam','Dim'].map(d => (
                <div key={d} className="text-center text-[10px] font-bold text-slate-400 uppercase py-1">{d}</div>
              ))}
            </div>

            {/* Grille */}
            <div className="grid grid-cols-7 gap-1">
              {calCells.map((day, i) => {
                if (day === null) return <div key={`pad-${i}`} />;
                const dayRes = calReservationsForDay(day);
                const dateStr = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                const isToday = dateStr === todayStr;
                return (
                  <div key={day}
                    className={`min-h-[72px] border rounded-lg p-1.5 transition-colors ${isToday ? 'border-indigo-400 bg-indigo-50' : 'border-slate-100 hover:bg-slate-50'}`}>
                    <div className={`text-xs font-bold mb-1 ${isToday ? 'text-indigo-600' : 'text-slate-400'}`}>{day}</div>
                    {dayRes.map(r => (
                      <div key={r.id}
                        className={`${machineColorMap[r.machineId] || 'bg-slate-200 text-slate-800'} rounded px-1 py-0.5 text-[9px] truncate mb-0.5 font-semibold cursor-default`}
                        title={`${r.machineName} — ${r.reservedBy} (${r.reservedClass})\n${r.purpose}\n${r.status}`}>
                        {r.machineName}
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ── Vue Liste ───────────────────────────────────────────────────────── */}
        {calViewMode === 'list' && (
          <div className="overflow-x-auto">
            {filteredReservations.length === 0 ? (
              <div className="p-12 text-center text-slate-400">
                <CalendarClock className="w-10 h-10 mx-auto mb-3 opacity-20" />
                <p>Aucune réservation {filterStatus === 'upcoming' ? 'à venir' : ''}.</p>
              </div>
            ) : (
              <table className="w-full text-left text-sm text-slate-600">
                <thead className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200">
                  <tr>
                    <th className="px-6 py-4">Machine</th>
                    <th className="px-6 py-4">Réservé par</th>
                    <th className="px-6 py-4">Créneau</th>
                    <th className="px-6 py-4">Objet</th>
                    <th className="px-6 py-4">Statut</th>
                    {isAdmin && <th className="px-6 py-4 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredReservations.map(r => (
                    <tr key={r.id} className="hover:bg-slate-50 transition-colors">
                      <td className="px-6 py-4 font-medium text-slate-900">{r.machineName}</td>
                      <td className="px-6 py-4">
                        <div>{r.reservedBy}</div>
                        <div className="text-xs text-slate-400">{r.reservedClass}</div>
                      </td>
                      <td className="px-6 py-4 text-slate-500">
                        <div>{new Date(r.dateStart).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</div>
                        <div className="text-xs">→ {new Date(r.dateEnd).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</div>
                      </td>
                      <td className="px-6 py-4 max-w-[220px]">
                        <div className="truncate">{r.purpose}</div>
                        {jobsByReservation.has(r.id) && (
                          <div className="flex flex-wrap gap-1 mt-1">
                            {jobsByReservation.get(r.id)!.map(j => <JobChip key={j.id} job={j} onOpen={() => setOpenJobId(j.id)} />)}
                          </div>
                        )}
                      </td>
                      <td className="px-6 py-4">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border ${STATUS_STYLES[r.status]}`}>
                          {r.status}
                        </span>
                      </td>
                      {isAdmin && (
                        <td className="px-6 py-4 text-right">
                          <div className="flex items-center justify-end gap-2">
                            {r.status === 'Confirmée' && (
                              <>
                                <button onClick={() => onUpdateReservationStatus(r.id, 'En cours')}
                                  className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg transition-colors" title="Marquer en cours">
                                  <PlayCircle className="w-4 h-4" />
                                </button>
                                <button onClick={() => onUpdateReservationStatus(r.id, 'Terminée')}
                                  className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg transition-colors" title="Marquer terminée (archiver)">
                                  <Archive className="w-4 h-4" />
                                </button>
                                <button onClick={() => onUpdateReservationStatus(r.id, 'Annulée')}
                                  className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg transition-colors" title="Annuler">
                                  <XCircle className="w-4 h-4" />
                                </button>
                              </>
                            )}
                            {r.status === 'En cours' && (
                              <>
                                <button onClick={() => onUpdateReservationStatus(r.id, 'Terminée')}
                                  className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg transition-colors" title="Marquer terminée (archiver)">
                                  <Archive className="w-4 h-4" />
                                </button>
                                <button onClick={() => onUpdateReservationStatus(r.id, 'Annulée')}
                                  className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg transition-colors" title="Annuler">
                                  <XCircle className="w-4 h-4" />
                                </button>
                              </>
                            )}
                            {r.status === 'En attente' && (
                              <button onClick={() => onUpdateReservationStatus(r.id, 'Confirmée')}
                                className="p-1.5 text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors" title="Confirmer">
                                <CheckCircle className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

      {/* ── Archive des impressions (pont Raspberry du FabLab) ─────────────── */}
      {printJobs.length > 0 && (
        <div className="bg-white rounded-xl shadow-sm border border-slate-200">
          <button
            onClick={() => setShowArchive(!showArchive)}
            className="w-full flex items-center justify-between p-4 sm:px-6 text-left"
          >
            <span className="font-bold text-slate-800 flex items-center gap-2">
              <Box className="w-4 h-4 text-indigo-600" /> Impressions archivées
              <span className="px-1.5 py-0.5 rounded-full text-xs bg-slate-100 text-slate-500 font-medium">{printJobs.length}</span>
            </span>
            <ChevronRight className={`w-4 h-4 text-slate-400 transition-transform ${showArchive ? 'rotate-90' : ''}`} />
          </button>
          {showArchive && (
            <div className="border-t border-slate-100">
              <div className="p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center gap-2">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input type="search" value={archiveSearch} onChange={e => setArchiveSearch(e.target.value)}
                    placeholder="Rechercher : pièce, projet, classe, élève…"
                    className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-lg text-sm" />
                </div>
                <span className="text-xs text-slate-400">
                  {archiveRows.length} impression{archiveRows.length > 1 ? 's' : ''}{archiveRows.length > 100 ? ' (100 premières affichées)' : ''}
                  {filterMachine !== 'all' ? ' · filtrées par machine' : ''}
                </span>
              </div>
              {archiveError && (
                <div className="mx-4 sm:mx-6 mb-3 p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-600 text-sm flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" /> {archiveError}
                </div>
              )}
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm text-slate-600">
                  <thead className="bg-slate-50 text-slate-700 font-semibold">
                    <tr>
                      <th className="px-6 py-3">Fin</th>
                      <th className="px-6 py-3">Imprimante</th>
                      <th className="px-6 py-3">Pièce</th>
                      <th className="px-6 py-3 min-w-[260px]">Projet</th>
                      <th className="px-6 py-3">Durée</th>
                      <th className="px-6 py-3">Résultat</th>
                      <th className="px-6 py-3">Réservation</th>
                      <th className="px-6 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {archiveRows.slice(0, 100).map(j => (
                      <tr key={j.id} className="hover:bg-slate-50 cursor-pointer" onClick={() => setOpenJobId(j.id)}>
                        <td className="px-6 py-3 text-slate-500 whitespace-nowrap">{fmtShort(j.ended_at)}</td>
                        <td className="px-6 py-3">{j.printer_name}</td>
                        <td className="px-6 py-3 font-medium text-slate-900 min-w-[220px] max-w-[340px]">
                          <div className="flex items-center gap-2.5">
                            <PieceThumb url={j.job_meta?.thumb ? archiveThumbs[j.job_meta.thumb] : null} meta={j.job_meta} jobName={j.job_name} size="xs" placeholder />
                            <div className="min-w-0">
                              <span className="inline-flex items-center gap-1.5 max-w-full">
                                <span className="truncate">{j.job_name || <span className="text-slate-400 italic font-normal">Sans nom</span>}</span>
                                {!!j.photos?.length && (
                                  <span className="inline-flex items-center gap-0.5 text-[10px] text-slate-400 font-normal shrink-0" title={`${j.photos.length} photo(s)${j.photos.some(isCameraPhoto) ? ', dont la photo de fin prise par la caméra' : ''}`}>
                                    <Camera className="w-3 h-3" />{j.photos.length}
                                  </span>
                                )}
                              </span>
                              {modelTitle(j.job_name, j.job_meta) && (
                                <div className="text-xs text-slate-500 font-normal truncate" title={`Modèle : ${modelTitle(j.job_name, j.job_meta)}`}>
                                  {modelTitle(j.job_name, j.job_meta)}
                                </div>
                              )}
                              {objectsText(j.job_meta) && (
                                <div className="text-xs text-slate-400 font-normal truncate" title={`Objets : ${objectsText(j.job_meta)}`}>
                                  {objectsText(j.job_meta)}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-6 py-3 min-w-[260px] max-w-[420px]">
                          {j.project ? <div className="line-clamp-2 text-slate-800" title={j.project}>{j.project}</div> : <span className="text-slate-300">—</span>}
                          {j.class_name && <div className="text-xs text-slate-400 flex items-center gap-1"><GraduationCap className="w-3 h-3" />{j.class_name}</div>}
                        </td>
                        <td className="px-6 py-3 text-slate-500 whitespace-nowrap">{duration(j) || '—'}</td>
                        <td className="px-6 py-3">
                          <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium border ${RESULT_STYLES[j.result]}`} title={j.error_code ? `Code erreur ${j.error_code}` : undefined}>
                            {PRINT_RESULT_LABEL[j.result]}
                          </span>
                          {j.stock_deduction ? (
                            <div className="text-[10px] text-emerald-600 mt-0.5" title={`Filament déduit du stock par ${j.stock_deduction.by}`}>Stock ✓</div>
                          ) : needsDeduction(j) ? (
                            <div className="text-[10px] text-amber-600 font-semibold mt-0.5" title="Filament consommé à déduire du stock (ouvrir la fiche)">À déduire</div>
                          ) : null}
                        </td>
                        <td className="px-6 py-3 text-slate-500">
                          {j.reserved_by || <span className="text-slate-300">Hors réservation</span>}
                          {j.launched_by && j.launched_by !== j.reserved_by && <div className="text-xs text-slate-400">lancée par {j.launched_by}</div>}
                        </td>
                        <td className="px-6 py-3 text-right whitespace-nowrap" onClick={e => e.stopPropagation()}>
                          <button onClick={() => setOpenJobId(j.id)} title="Voir et compléter (projet, photos…)"
                            className="p-1.5 text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors">
                            <Pencil className="w-4 h-4" />
                          </button>
                          {canDeletePrintJob(j, currentUser) && (
                            <button onClick={() => { setArchiveError(null); setDeletingJob(j); }} title="Supprimer (impression annulée)"
                              className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg transition-colors">
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                    {archiveRows.length === 0 && (
                      <tr><td colSpan={8} className="px-6 py-8 text-center text-slate-400">Aucune impression ne correspond.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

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
