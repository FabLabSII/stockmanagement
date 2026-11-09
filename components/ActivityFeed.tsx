import React from 'react';
import {
  Box, CalendarClock, Camera, CheckCircle, CheckCircle2, XCircle, Ban, Pencil, Trash2, PlayCircle, Archive,
  GraduationCap, User, Printer,
} from 'lucide-react';
import { PrinterStatus, PrintJob, Reservation, ReservationStatus, TeamMember } from '../types';
import { FeedDay } from '../services/activity';
import { canDeletePrintJob } from '../services/printJobs';
import { needsDeduction } from '../services/filamentStock';
import { modelTitle, objectsText } from '../services/jobMeta';
import { PieceThumb } from './PieceThumb';

// Fil d'activité des machines : impressions (couleur selon le résultat) et réservations (violet) réunies.

export const PRINT_STYLE: Record<PrintJob['result'], { label: string; bar: string; badge: string; dot: string; chip: string; Icon: typeof CheckCircle2 }> = {
  finished:  { label: 'Terminée', bar: 'bg-emerald-500', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200', dot: 'bg-emerald-500', chip: 'bg-emerald-100 text-emerald-800', Icon: CheckCircle2 },
  failed:    { label: 'Échouée',  bar: 'bg-rose-500',    badge: 'bg-rose-50 text-rose-700 border-rose-200',          dot: 'bg-rose-500',    chip: 'bg-rose-100 text-rose-800',       Icon: XCircle },
  cancelled: { label: 'Annulée',  bar: 'bg-slate-300',   badge: 'bg-slate-50 text-slate-500 border-slate-200',       dot: 'bg-slate-400',   chip: 'bg-slate-100 text-slate-600',     Icon: Ban },
};
export const RESERVATION_STYLE = { bar: 'bg-violet-500', dot: 'bg-violet-500', chip: 'bg-violet-100 text-violet-800' };

const STATUS_BADGE: Record<ReservationStatus, string> = {
  'Confirmée':  'bg-violet-50 text-violet-700 border-violet-200',
  'En attente': 'bg-amber-50 text-amber-700 border-amber-200',
  'En cours':   'bg-blue-50 text-blue-700 border-blue-200',
  'Terminée':   'bg-slate-50 text-slate-500 border-slate-200',
  'Annulée':    'bg-slate-50 text-slate-400 border-slate-200 line-through',
};

const hhmm = (d: string | Date) => new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const shortDay = (d: string) => new Date(d).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
const duration = (job: PrintJob) => {
  if (!job.started_at) return null;
  const min = Math.max(0, Math.round((new Date(job.ended_at).getTime() - new Date(job.started_at).getTime()) / 60000));
  return min >= 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}` : `${min} min`;
};

/** Légende des couleurs du fil et du calendrier */
export const FeedLegend: React.FC = () => (
  <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500" aria-label="Légende des couleurs">
    <li className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-blue-500" /> Impression en cours</li>
    <li className="flex items-center gap-1.5"><span className={`w-2.5 h-2.5 rounded-full ${PRINT_STYLE.finished.dot}`} /> Terminée</li>
    <li className="flex items-center gap-1.5"><span className={`w-2.5 h-2.5 rounded-full ${PRINT_STYLE.failed.dot}`} /> Échouée</li>
    <li className="flex items-center gap-1.5"><span className={`w-2.5 h-2.5 rounded-full ${PRINT_STYLE.cancelled.dot}`} /> Annulée</li>
    <li className="flex items-center gap-1.5"><span className={`w-2.5 h-2.5 rounded-full ${RESERVATION_STYLE.dot}`} /> Réservation</li>
  </ul>
);

/** Impression liée à une réservation : pastille cliquable */
export const JobChip: React.FC<{ job: PrintJob; onOpen: () => void }> = ({ job, onOpen }) => (
  <button type="button" onClick={e => { e.stopPropagation(); onOpen(); }}
    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium max-w-full hover:brightness-95 ${PRINT_STYLE[job.result].chip}`}
    title={`${PRINT_STYLE[job.result].label} à ${hhmm(job.ended_at)} — ouvrir la fiche`}>
    <Box className="w-3 h-3 shrink-0" />
    <span className="truncate">{job.job_name || 'Sans nom'}</span>
    {!!job.photos?.length && <Camera className="w-3 h-3 shrink-0 opacity-70" />}
  </button>
);

const Bar: React.FC<{ cls: string }> = ({ cls }) => <span aria-hidden="true" className={`absolute left-0 top-2 bottom-2 w-1 rounded-r ${cls}`} />;

interface PrintRowProps { job: PrintJob; thumbUrl?: string; currentUser: TeamMember; onOpen: () => void; onDelete: () => void }

const PrintRow: React.FC<PrintRowProps> = ({ job, thumbUrl, currentUser, onOpen, onDelete }) => {
  const st = PRINT_STYLE[job.result];
  const title = modelTitle(job.job_name, job.job_meta);
  const objects = objectsText(job.job_meta);
  const dur = duration(job);
  const person = job.launched_by || job.reserved_by;
  return (
    <li data-kind="print" data-result={job.result}
      className="relative flex items-start gap-3 pl-4 pr-2 sm:pr-3 py-3 hover:bg-slate-50 cursor-pointer" onClick={onOpen}>
      <Bar cls={st.bar} />
      <time className="w-11 shrink-0 text-xs text-slate-500 tabular-nums pt-0.5" dateTime={job.ended_at} title="Fin de l'impression">{hhmm(job.ended_at)}</time>
      <PieceThumb url={thumbUrl} meta={job.job_meta} jobName={job.job_name} size="sm" placeholder />
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="font-semibold text-slate-800 truncate max-w-full">{job.job_name || <span className="italic font-normal text-slate-400">Sans nom</span>}</span>
          <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border text-[10px] font-semibold ${st.badge}`}
            title={job.error_code ? `Code erreur ${job.error_code}` : undefined}>
            <st.Icon className="w-3 h-3" /> {st.label}
          </span>
          {job.stock_deduction
            ? <span className="text-[10px] text-emerald-600" title={`Filament déduit du stock par ${job.stock_deduction.by}`}>Stock ✓</span>
            : needsDeduction(job) && <span className="px-1.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-[10px] font-semibold text-amber-700" title="Filament consommé à déduire du stock (ouvrir la fiche)">À déduire</span>}
          {!!job.photos?.length && (
            <span className="inline-flex items-center gap-0.5 text-[10px] text-slate-400" title={`${job.photos.length} photo(s)`}><Camera className="w-3 h-3" />{job.photos.length}</span>
          )}
        </div>
        <p className="text-xs text-slate-500 flex items-center gap-1 flex-wrap">
          <Printer className="w-3 h-3 shrink-0" /> {job.printer_name}{dur ? ` · ${dur}` : ''}{job.filament_g != null ? ` · ${String(job.filament_g).replace('.', ',')} g` : ''}
        </p>
        {(title || objects) && (
          <p className="text-xs text-slate-400 truncate" title={[title && `Modèle : ${title}`, objects && `Objets : ${objects}`].filter(Boolean).join('\n')}>
            {[title, objects].filter(Boolean).join(' — ')}
          </p>
        )}
        {(job.project || person || job.reservation_id) && (
          <p className="text-xs text-slate-500 flex items-center gap-x-2 gap-y-0.5 flex-wrap">
            {job.project && <span className="inline-flex items-center gap-1 min-w-0"><GraduationCap className="w-3 h-3 shrink-0" /><span className="truncate">{job.project}{job.class_name ? ` · ${job.class_name}` : ''}</span></span>}
            {person && !job.reservation_id && <span className="inline-flex items-center gap-1"><User className="w-3 h-3" />{person}</span>}
            {job.reservation_id && (
              <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium ${RESERVATION_STYLE.chip}`} title="Imprimée pendant une réservation">
                <CalendarClock className="w-3 h-3" /> Réservation{job.reserved_by ? ` · ${job.reserved_by}` : ''}
              </span>
            )}
          </p>
        )}
      </div>
      <div className="shrink-0 flex items-center" onClick={e => e.stopPropagation()}>
        <button type="button" onClick={onOpen} title="Voir et compléter (projet, photos, stock…)" aria-label={`Ouvrir la fiche de ${job.job_name || "l'impression"}`}
          className="p-1.5 text-indigo-600 hover:bg-indigo-50 rounded-lg"><Pencil className="w-4 h-4" /></button>
        {canDeletePrintJob(job, currentUser) && (
          <button type="button" onClick={onDelete} title="Supprimer (impression annulée)" aria-label="Supprimer l'impression annulée"
            className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg"><Trash2 className="w-4 h-4" /></button>
        )}
      </div>
    </li>
  );
};

interface ReservationRowProps {
  r: Reservation; prints: PrintJob[]; upcoming?: boolean; isAdmin: boolean;
  onStatus: (id: string, status: ReservationStatus) => void; onOpenJob: (id: number) => void;
}

const ReservationRow: React.FC<ReservationRowProps> = ({ r, prints, upcoming, isAdmin, onStatus, onOpenJob }) => {
  const sameDay = r.dateStart.slice(0, 10) === r.dateEnd.slice(0, 10);
  const btn = 'p-1.5 rounded-lg transition-colors';
  return (
    <li data-kind="reservation" className={`relative flex items-start gap-3 pl-4 pr-2 sm:pr-3 py-3 ${r.status === 'Annulée' ? 'opacity-60' : 'bg-violet-50/40'}`}>
      <Bar cls={RESERVATION_STYLE.bar} />
      <div className="w-11 shrink-0 text-xs text-violet-700 tabular-nums pt-0.5 leading-tight">
        <div>{hhmm(r.dateStart)}</div>
        <div className="text-violet-400 text-[10px] whitespace-nowrap">→ {hhmm(r.dateEnd)}</div>
      </div>
      <span className="w-12 h-12 shrink-0 rounded-lg bg-violet-100 text-violet-600 flex items-center justify-center" aria-hidden="true"><CalendarClock className="w-5 h-5" /></span>
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="font-semibold text-slate-800">{r.machineName}</span>
          <span className="text-[10px] font-semibold uppercase tracking-wider text-violet-600">Réservation</span>
          <span className={`px-1.5 py-0.5 rounded-full border text-[10px] font-semibold ${STATUS_BADGE[r.status]}`}>{r.status}</span>
        </div>
        {(upcoming || !sameDay) && (
          <p className="text-xs font-semibold text-violet-700 first-letter:uppercase">
            {shortDay(r.dateStart)} · {hhmm(r.dateStart)} → {sameDay ? hhmm(r.dateEnd) : `${shortDay(r.dateEnd)} · ${hhmm(r.dateEnd)}`}
          </p>
        )}
        <p className="text-xs text-slate-600 flex items-center gap-1"><User className="w-3 h-3" />{r.reservedBy}{r.reservedClass ? ` · ${r.reservedClass}` : ''}</p>
        {r.purpose && <p className="text-xs text-slate-500 truncate" title={r.purpose}>{r.purpose}</p>}
        {prints.length > 0 && (
          <div className="flex flex-wrap gap-1 pt-0.5">{prints.map(j => <JobChip key={j.id} job={j} onOpen={() => onOpenJob(j.id)} />)}</div>
        )}
      </div>
      {isAdmin && (
        <div className="shrink-0 flex items-center">
          {r.status === 'En attente' && (
            <button type="button" onClick={() => onStatus(r.id, 'Confirmée')} className={`${btn} text-violet-600 hover:bg-violet-50`} title="Confirmer" aria-label={`Confirmer la réservation : ${r.machineName}, ${r.reservedBy}`}><CheckCircle className="w-4 h-4" /></button>
          )}
          {r.status === 'Confirmée' && (
            <button type="button" onClick={() => onStatus(r.id, 'En cours')} className={`${btn} text-blue-600 hover:bg-blue-50`} title="Marquer en cours" aria-label={`Marquer en cours : ${r.machineName}`}><PlayCircle className="w-4 h-4" /></button>
          )}
          {(r.status === 'Confirmée' || r.status === 'En cours') && (
            <>
              <button type="button" onClick={() => onStatus(r.id, 'Terminée')} className={`${btn} text-slate-400 hover:bg-slate-100`} title="Marquer terminée" aria-label={`Marquer terminée : ${r.machineName}`}><Archive className="w-4 h-4" /></button>
              <button type="button" onClick={() => onStatus(r.id, 'Annulée')} className={`${btn} text-rose-500 hover:bg-rose-50`} title="Annuler" aria-label={`Annuler la réservation : ${r.machineName}`}><XCircle className="w-4 h-4" /></button>
            </>
          )}
        </div>
      )}
    </li>
  );
};

interface ActivityFeedProps {
  live: PrinterStatus[];             // imprimantes qui impriment en ce moment
  upcoming: Reservation[];
  days: FeedDay[];
  thumbs: Record<string, string>;
  currentUser: TeamMember;
  isAdmin: boolean;
  printsOfReservation: (id: string) => PrintJob[];
  onOpenJob: (id: number) => void;
  onDeleteJob: (job: PrintJob) => void;
  onStatus: (id: string, status: ReservationStatus) => void;
  hasMore: boolean;
  onShowMore: () => void;
  empty: string;
}

const SectionTitle: React.FC<{ children: React.ReactNode; aside?: React.ReactNode }> = ({ children, aside }) => (
  <div className="bg-slate-50/80 px-4 sm:px-6 py-2 border-y border-slate-100 flex items-baseline justify-between gap-3">
    <h3 className="text-xs font-black uppercase tracking-widest text-slate-500">{children}</h3>
    {aside && <span className="text-[11px] text-slate-400">{aside}</span>}
  </div>
);

const ActivityFeed: React.FC<ActivityFeedProps> = ({
  live, upcoming, days, thumbs, currentUser, isAdmin, printsOfReservation, onOpenJob, onDeleteJob, onStatus, hasMore, onShowMore, empty,
}) => {
  const count = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;
  return (
    <div data-testid="activity-feed">
      {live.length > 0 && (
        <section aria-label="En ce moment">
          <SectionTitle>En ce moment</SectionTitle>
          <ul className="grid sm:grid-cols-2 gap-3 p-4 sm:px-6">
            {live.map(p => (
              <li key={p.serial} data-kind="live" className="relative flex items-center gap-3 rounded-xl border border-blue-100 bg-blue-50 pl-4 pr-3 py-3">
                <Bar cls="bg-blue-500 animate-pulse" />
                <PieceThumb url={p.job_meta?.thumb ? thumbs[p.job_meta.thumb] : undefined} meta={p.job_meta} jobName={p.job_name} size="sm" zoom placeholder />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-800 truncate">{p.job_name || 'Impression'}</p>
                  <p className="text-xs text-blue-700">{p.name} · {p.state === 'PAUSED' ? 'en pause' : p.state === 'RUNNING' ? `${p.percent} %` : 'préparation'}
                    {p.state === 'RUNNING' && p.remaining_min > 0 ? ` · ≈ ${p.remaining_min} min` : ''}</p>
                  {p.state === 'RUNNING' && (
                    <div className="mt-1 h-1.5 bg-white/70 rounded-full overflow-hidden"><div className="h-full bg-blue-500 rounded-full" style={{ width: `${p.percent}%` }} /></div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {upcoming.length > 0 && (
        <section aria-label="Réservations à venir">
          <SectionTitle aside={count(upcoming.length, 'réservation', 'réservations')}>À venir</SectionTitle>
          <ul className="divide-y divide-slate-100">
            {upcoming.map(r => (
              <ReservationRow key={r.id} r={r} prints={printsOfReservation(r.id)} upcoming isAdmin={isAdmin} onStatus={onStatus} onOpenJob={onOpenJob} />
            ))}
          </ul>
        </section>
      )}

      {days.map(d => (
        <section key={d.day} aria-label={d.label}>
          <SectionTitle aside={[d.prints && count(d.prints, 'impression', 'impressions'), d.reservations && count(d.reservations, 'réservation', 'réservations')].filter(Boolean).join(' · ')}>
            {d.label}
          </SectionTitle>
          <ul className="divide-y divide-slate-100">
            {d.items.map(it => it.kind === 'print'
              ? <PrintRow key={it.key} job={it.job} thumbUrl={it.job.job_meta?.thumb ? thumbs[it.job.job_meta.thumb] : undefined}
                  currentUser={currentUser} onOpen={() => onOpenJob(it.job.id)} onDelete={() => onDeleteJob(it.job)} />
              : <ReservationRow key={it.key} r={it.reservation} prints={it.prints} isAdmin={isAdmin} onStatus={onStatus} onOpenJob={onOpenJob} />)}
          </ul>
        </section>
      ))}

      {!live.length && !upcoming.length && !days.length && (
        <div className="p-12 text-center text-slate-400">
          <CalendarClock className="w-10 h-10 mx-auto mb-3 opacity-20" />
          <p>{empty}</p>
        </div>
      )}
      {hasMore && (
        <div className="p-4 text-center border-t border-slate-100">
          <button type="button" onClick={onShowMore} className="px-4 py-2 text-sm font-medium text-indigo-600 bg-indigo-50 border border-indigo-100 rounded-lg hover:bg-indigo-100">
            Afficher plus
          </button>
        </div>
      )}
    </div>
  );
};

export default ActivityFeed;
