import React, { useEffect, useRef, useState } from 'react';
import { X, Box, Camera, Trash2, Loader2, Save, ImageOff, Clock, User, AlertTriangle, Send, Search } from 'lucide-react';
import { PrintJob, Reservation, TeamMember, AppSettings, InventoryItem } from '../types';
import { sendNotification } from '../services/notificationService';
import { PrintArchive, PRINT_RESULT_LABEL } from '../services/printerStatus';
import { FilamentUsage } from './SpoolBadges';
import { usedFilaments } from '../services/filamentStock';
import FilamentDeduction from './FilamentDeduction';
import { PieceThumb, JobObjects } from './PieceThumb';
import { modelTitle, plateText, useThumbnailUrls } from '../services/jobMeta';
import { canDeletePrintJob, canEditPrintJob, canForwardPrintJob, forwardCandidates, forwardContent, isCameraPhoto, sanitizeDetails, MAX_PRINT_PHOTOS } from '../services/printJobs';

interface PrintJobModalProps {
  job: PrintJob;
  archive: PrintArchive;
  currentUser: TeamMember;
  reservation?: Reservation;
  projects: string[];
  members?: TeamMember[];
  settings?: AppSettings;
  /** Inventaire : déduction du filament consommé (absent : bloc masqué) */
  items?: InventoryItem[];
  onApplyItems?: (changed: InventoryItem[]) => void;
  onClose: () => void;
}

const RESULT_BADGE: Record<PrintJob['result'], string> = {
  finished:  'bg-emerald-50 text-emerald-700 border-emerald-200',
  failed:    'bg-rose-50 text-rose-700 border-rose-200',
  cancelled: 'bg-slate-50 text-slate-500 border-slate-200',
};

const fmt = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

const durationLabel = (job: PrintJob) => {
  if (!job.started_at) return null;
  const min = Math.max(0, Math.round((new Date(job.ended_at).getTime() - new Date(job.started_at).getTime()) / 60000));
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
};

const inputCls = 'w-full px-3 py-2 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500 outline-none disabled:bg-slate-50 disabled:text-slate-500';
const labelCls = 'text-[10px] font-black text-slate-400 uppercase tracking-widest';

const PrintJobModal: React.FC<PrintJobModalProps> = ({ job, archive, currentUser, reservation, projects, members = [], settings, items, onApplyItems, onClose }) => {
  const canEdit = canEditPrintJob(job, currentUser);
  const canDelete = canDeletePrintJob(job, currentUser);
  const meta = job.job_meta;
  const thumbs = useThumbnailUrls(archive.thumbnailUrls, [meta?.thumb]);
  const title = modelTitle(job.job_name, meta);
  const plate = plateText(meta);
  // Préremplissage depuis la réservation quand rien n'a encore été saisi
  const [form, setForm] = useState({
    launched_by: job.launched_by ?? '',
    project: job.project ?? (job.annotated_at ? '' : reservation?.purpose ?? ''),
    class_name: job.class_name ?? (job.annotated_at ? '' : reservation?.reservedClass ?? ''),
    makers: job.makers ?? '',
    material: job.material ?? '',
    filament_g: job.filament_g != null ? String(job.filament_g).replace('.', ',') : '',
    notes: job.notes ?? '',
  });
  const [busy, setBusy] = useState<'save' | 'photo' | 'delete' | 'send' | null>(null);
  const canForward = canForwardPrintJob(currentUser);
  const { list: candidates, alreadyNotified, suggested } = forwardCandidates(job, members, currentUser);
  const [selected, setSelected] = useState<Set<string>>(new Set(suggested));
  const [note, setNote] = useState('');
  const [who, setWho] = useState('');
  const [message, setMessage] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [confirmDelete, setConfirmDelete] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const photos = job.photos ?? [];

  useEffect(() => {
    const missing = photos.filter(p => !urls[p]);
    if (!missing.length) return;
    archive.photoUrls(missing).then(u => setUrls(prev => ({ ...prev, ...u })));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photos.join('|')]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const run = async (kind: 'save' | 'photo' | 'delete' | 'send', action: () => Promise<string | null>, okText?: string) => {
    setBusy(kind); setMessage(null);
    const err = await action();
    setBusy(null);
    setMessage(err ? { type: 'error', text: err } : okText ? { type: 'ok', text: okText } : null);
    return !err;
  };

  const save = () => run('save', async () => {
    const details = sanitizeDetails(form);
    const err = await archive.saveDetails(job, details, currentUser.name);
    // Dès que « Lancée par » est enregistré, cette personne est cochée pour le transfert
    if (!err) {
      const launcher = forwardCandidates({ ...job, ...details }, members, currentUser).suggested;
      if (launcher.length) setSelected(prev => new Set([...prev, ...launcher]));
    }
    return err;
  }, 'Informations enregistrées');

  const onFiles = (files: FileList | null) => {
    if (!files?.length) return;
    run('photo', () => archive.addPhotos(job, Array.from(files), currentUser.name));
    if (fileRef.current) fileRef.current.value = '';
  };

  // Transfert : envoie le mail (état + informations complétées) puis le note dans l'archive
  const forward = () => run('send', async () => {
    const to = candidates.filter(m => selected.has(m.id));
    const r = await sendNotification(to, forwardContent(job, currentUser.name, note), settings);
    if (!r.configured) return 'EmailJS n\'est pas configuré dans FabStock : aucun mail envoyé';
    if (r.sent.length) {
      const err = await archive.markShared(job, r.sent, currentUser.name);
      if (err) return `Mail envoyé, mais non noté dans l'archive : ${err}`;
    }
    setSelected(new Set()); setNote('');
    if (r.failed.length) return `Envoyé à ${r.sent.join(', ') || 'personne'} ; échec pour ${r.failed.join(', ')}${r.error ? ` (${r.error})` : ''}`;
    return null;
  }, `Mail transféré à ${candidates.filter(m => selected.has(m.id)).map(m => m.name).join(', ')}`);

  const toggle = (id: string) => setSelected(prev => {
    const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next;
  });
  const visible = candidates.filter(m => !who.trim() || `${m.name} ${m.role}`.toLowerCase().includes(who.trim().toLowerCase()));

  const del = async () => {
    if (await run('delete', () => archive.remove(job))) onClose();
  };

  const dur = durationLabel(job);

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4 animate-in fade-in duration-200"
      onClick={() => !busy && onClose()}>
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}
        role="dialog" aria-modal="true" aria-labelledby="print-job-title">
        {/* En-tête */}
        <div className="p-5 border-b border-slate-100 flex items-start justify-between gap-4">
          {meta?.thumb && <PieceThumb url={thumbs[meta.thumb]} meta={meta} jobName={job.job_name} size="lg" zoom />}
          <div className="min-w-0 flex-1">
            <h3 id="print-job-title" className="text-lg font-bold text-slate-800 flex items-center gap-2">
              <Box className="w-5 h-5 text-indigo-600 shrink-0" />
              <span className="truncate">{job.job_name || 'Pièce sans nom'}</span>
            </h3>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
              <span className={`inline-flex px-2 py-0.5 rounded-full font-medium border ${RESULT_BADGE[job.result]}`}>
                {PRINT_RESULT_LABEL[job.result]}{job.error_code ? ` · erreur ${job.error_code}` : ''}
              </span>
              <span>{job.printer_name}</span>
              <span className="inline-flex items-center gap-1"><Clock className="w-3 h-3" />{fmt(job.started_at)} → {fmt(job.ended_at)}{dur ? ` (${dur})` : ''}</span>
              <span className="inline-flex items-center gap-1"><User className="w-3 h-3" />{job.reserved_by ? `Réservée par ${job.reserved_by}` : 'Hors réservation'}
                {job.launched_by && job.launched_by !== job.reserved_by ? ` · lancée par ${job.launched_by}` : ''}</span>
            </div>
            {(title || plate) && (
              <p className="mt-1.5 text-xs text-slate-600">
                {title && <>Modèle : <span className="font-medium">{title}</span>{meta?.designer ? ` — ${meta.designer}` : ''}</>}
                {title && plate ? ' · ' : ''}{plate}
              </p>
            )}
            <JobObjects meta={meta} className="mt-1.5" />
          </div>
          <button onClick={onClose} disabled={!!busy} className="p-2 text-slate-400 hover:bg-slate-100 rounded-lg" aria-label="Fermer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5">
          {/* Informations */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {!job.reserved_by && !job.launched_by && (
              <div className="sm:col-span-2 p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Impression lancée <strong>sans réservation</strong> : seuls les Admin ont été prévenus.
                  Indiquez qui l'a lancée{canForward ? ', enregistrez, puis transférez-lui le mail ci-dessous' : ''}.</span>
              </div>
            )}
            <div className="space-y-1 sm:col-span-2">
              <label className={labelCls} htmlFor="pj-launcher">Lancée par</label>
              <input id="pj-launcher" list="pj-members" disabled={!canEdit} className={inputCls}
                placeholder={job.reserved_by ? `${job.reserved_by} (réservation)` : 'Nom de la personne qui a lancé l\'impression'}
                value={form.launched_by} onChange={e => setForm({ ...form, launched_by: e.target.value })} />
              <datalist id="pj-members">{members.map(m => <option key={m.id} value={m.name}>{m.role}</option>)}</datalist>
            </div>
            <div className="space-y-1 sm:col-span-2">
              <label className={labelCls} htmlFor="pj-project">Projet pédagogique</label>
              <input id="pj-project" list="pj-projects" disabled={!canEdit} className={inputCls} placeholder="Ex : Robot suiveur de ligne"
                value={form.project} onChange={e => setForm({ ...form, project: e.target.value })} />
              <datalist id="pj-projects">{projects.map(p => <option key={p} value={p} />)}</datalist>
            </div>
            <div className="space-y-1">
              <label className={labelCls} htmlFor="pj-class">Classe</label>
              <input id="pj-class" disabled={!canEdit} className={inputCls} placeholder="Ex : 1ère STI2D"
                value={form.class_name} onChange={e => setForm({ ...form, class_name: e.target.value })} />
            </div>
            <div className="space-y-1">
              <label className={labelCls} htmlFor="pj-makers">Élèves / auteurs</label>
              <input id="pj-makers" disabled={!canEdit} className={inputCls} placeholder="Ex : Léa M., Tom R."
                value={form.makers} onChange={e => setForm({ ...form, makers: e.target.value })} />
            </div>
            <div className="space-y-1">
              <label className={labelCls} htmlFor="pj-material">Matière / couleur</label>
              <input id="pj-material" disabled={!canEdit} className={inputCls} placeholder="Ex : PLA rouge"
                value={form.material} onChange={e => setForm({ ...form, material: e.target.value })} />
            </div>
            <div className="space-y-1">
              <label className={labelCls} htmlFor="pj-grams">Filament utilisé (g)</label>
              <input id="pj-grams" disabled={!canEdit} inputMode="decimal" className={inputCls} placeholder="Indiqué par Bambu Studio"
                value={form.filament_g} onChange={e => setForm({ ...form, filament_g: e.target.value })} />
            </div>
            {usedFilaments(job).length > 0 && (
              <div className="space-y-1.5 sm:col-span-2 p-3 rounded-xl bg-slate-50 border border-slate-100">
                <p className={labelCls}>Bobines utilisées (mesure automatique)</p>
                <FilamentUsage entries={usedFilaments(job)} />
              </div>
            )}
            <div className="space-y-1 sm:col-span-2">
              <label className={labelCls} htmlFor="pj-notes">Remarques</label>
              <textarea id="pj-notes" disabled={!canEdit} rows={3} className={`${inputCls} resize-y`}
                placeholder="Réglages, défauts constatés, post-traitement, évaluation…"
                value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} />
            </div>
          </div>

          {/* Photos */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className={labelCls}>Photos ({photos.length}/{MAX_PRINT_PHOTOS})</span>
              {canEdit && photos.length < MAX_PRINT_PHOTOS && (
                <>
                  <button type="button" onClick={() => fileRef.current?.click()} disabled={!!busy}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-indigo-600 bg-indigo-50 border border-indigo-100 rounded-lg hover:bg-indigo-100 disabled:opacity-50">
                    {busy === 'photo' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
                    Ajouter des photos
                  </button>
                  <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" onChange={e => onFiles(e.target.files)} />
                </>
              )}
            </div>
            {photos.length === 0 ? (
              <div className="p-6 border border-dashed border-slate-200 rounded-xl text-center text-xs text-slate-400">
                <ImageOff className="w-6 h-6 mx-auto mb-1 opacity-40" />
                Aucune photo{canEdit ? ' — sur téléphone, le bouton ouvre aussi l\'appareil photo' : ''}
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {photos.map(p => (
                  <div key={p} className="relative group aspect-square rounded-xl overflow-hidden bg-slate-100 border border-slate-200">
                    {urls[p]
                      ? <a href={urls[p]} target="_blank" rel="noreferrer" title="Ouvrir en grand"><img src={urls[p]} alt={isCameraPhoto(p) ? "Photo du plateau prise par la caméra de l'imprimante" : ''} className="w-full h-full object-cover" /></a>
                      : <div className="w-full h-full flex items-center justify-center"><Loader2 className="w-5 h-5 text-slate-300 animate-spin" /></div>}
                    {isCameraPhoto(p) && (
                      <span className="absolute bottom-1 left-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-slate-900/70 text-white text-[10px] font-medium pointer-events-none"
                        title="Dernière image prise automatiquement par la caméra pendant l'impression (avant la descente du plateau)">
                        <Camera className="w-3 h-3" /> Caméra · fin d'impression
                      </span>
                    )}
                    {canEdit && (
                      <button type="button" disabled={!!busy} title="Retirer la photo"
                        onClick={() => run('photo', () => archive.removePhoto(job, p, currentUser.name))}
                        className="absolute top-1 right-1 p-1.5 bg-white/90 text-rose-600 rounded-lg shadow opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Déduction du filament consommé */}
          {items && onApplyItems && (
            <FilamentDeduction
              key={`${job.id}-${job.filament_g ?? ''}-${job.material ?? ''}-${job.filaments?.length ?? 0}`}
              job={job} items={items} currentUser={currentUser} archive={archive} onApplyItems={onApplyItems} />
          )}

          {/* Transfert du mail (Admin) */}
          {canForward && (
            <div className="space-y-2 p-4 rounded-xl border border-slate-200 bg-slate-50/60">
              <div className="flex items-center justify-between gap-2">
                <span className={labelCls}>Transférer le mail de fin</span>
                <span className="text-[11px] text-slate-400">
                  {job.reserved_by ? 'Déjà prévenus automatiquement : les Admin et la personne qui a réservé' : 'Sans réservation : seuls les Admin ont été prévenus'}
                </span>
              </div>
              {candidates.length > 8 && (
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input value={who} onChange={e => setWho(e.target.value)} placeholder="Filtrer les membres…"
                    className="w-full pl-8 pr-3 py-1.5 border border-slate-200 rounded-lg text-xs bg-white" />
                </div>
              )}
              {candidates.length === 0 ? (
                <p className="text-xs text-slate-400">Aucun autre membre de l'équipe n'a d'adresse e-mail.</p>
              ) : (
                <div className="max-h-40 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1">
                  {visible.map(m => (
                    <label key={m.id} className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-white text-sm cursor-pointer">
                      <input type="checkbox" checked={selected.has(m.id)} onChange={() => toggle(m.id)} className="accent-indigo-600" />
                      <span className="truncate">{m.name}</span>
                      <span className="text-[10px] text-slate-400 shrink-0">{m.role}</span>
                      {suggested.includes(m.id) && <span className="text-[10px] text-indigo-600 shrink-0">a lancé l'impression</span>}
                      {alreadyNotified.has(m.id) && <span className="text-[10px] text-emerald-600 shrink-0" title="A reçu le mail automatique du pont">déjà prévenu(e)</span>}
                    </label>
                  ))}
                </div>
              )}
              <textarea rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder="Message personnel (facultatif)"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white resize-y" />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-slate-400">Le mail reprend l'état de l'impression et les informations ci-dessus (enregistrez-les d'abord).</span>
                <button type="button" onClick={forward} disabled={!!busy || selected.size === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 text-white rounded-lg text-xs font-bold hover:bg-slate-800 disabled:opacity-40">
                  {busy === 'send' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  Envoyer{selected.size ? ` (${selected.size})` : ''}
                </button>
              </div>
            </div>
          )}
          {!!job.shared_with?.length && (
            <p className="text-[11px] text-slate-400">Transféré à {job.shared_with.join(', ')} — dernier envoi par {job.shared_by} le {fmt(job.shared_at)}</p>
          )}
          {job.annotated_by && (
            <p className="text-[11px] text-slate-400">Complété par {job.annotated_by} le {fmt(job.annotated_at)}</p>
          )}
          {!canEdit && (
            <p className="text-xs text-slate-400">Lecture seule : seuls les encadrants et la personne qui a réservé la machine peuvent compléter cette fiche.</p>
          )}
          {message && (
            <div className={`p-3 rounded-xl text-sm flex items-center gap-2 border ${message.type === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-rose-50 border-rose-200 text-rose-600'}`}>
              {message.type === 'error' && <AlertTriangle className="w-4 h-4 shrink-0" />} {message.text}
            </div>
          )}
        </div>

        {/* Pied */}
        <div className="bg-slate-50 px-5 py-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100">
          <div>
            {canDelete && (confirmDelete ? (
              <span className="flex items-center gap-2 text-sm">
                <span className="text-rose-600">Supprimer définitivement ?</span>
                <button onClick={del} disabled={!!busy} className="px-3 py-1.5 bg-red-600 text-white rounded-lg text-xs font-bold hover:bg-red-700">
                  {busy === 'delete' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Oui, supprimer'}
                </button>
                <button onClick={() => setConfirmDelete(false)} className="px-3 py-1.5 text-slate-600 text-xs hover:bg-slate-100 rounded-lg">Non</button>
              </span>
            ) : (
              <button onClick={() => setConfirmDelete(true)} disabled={!!busy}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-rose-600 hover:bg-rose-50 rounded-lg text-sm font-medium">
                <Trash2 className="w-4 h-4" /> Supprimer l'impression annulée
              </button>
            ))}
          </div>
          <div className="flex gap-2 ml-auto">
            <button onClick={onClose} disabled={!!busy}
              className="px-4 py-2 text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 font-medium text-sm">Fermer</button>
            {canEdit && (
              <button onClick={save} disabled={!!busy}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 font-medium text-sm disabled:opacity-50">
                {busy === 'save' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Enregistrer
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default PrintJobModal;
