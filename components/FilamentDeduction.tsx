import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PackageMinus, Loader2, CheckCircle2, AlertTriangle, Undo2, ArrowRight, Bell, Ban, X } from 'lucide-react';
import { FilamentUse, InventoryItem, PrintJob, StockDeduction, TeamMember } from '../types';
import { PrintArchive } from '../services/printerStatus';
import { deductionCandidates, describeStock, itemSwatch, planDeduction, planRevert, spoolName, suggestItem } from '../services/filamentStock';
import { SpoolDot } from './SpoolBadges';
import FilamentItemPicker from './FilamentItemPicker';
import ConfirmModal from './ConfirmModal';
import { PieceThumb } from './PieceThumb';
import { objectsText, useThumbnailUrls } from '../services/jobMeta';

// Fiche d'une impression : retrait du filament consommé du stock, validé d'un clic
// (bobine de l'inventaire proposée automatiquement, grammes préremplis), et annulation.
interface FilamentDeductionProps {
  job: PrintJob;
  items: InventoryItem[];
  currentUser: TeamMember;
  archive: PrintArchive;
  onApplyItems: (changed: InventoryItem[]) => void;
}

interface Line { use: FilamentUse; itemId: string; grams: string }

const labelCls = 'text-[10px] font-black text-slate-400 uppercase tracking-widest';
const parseGrams = (s: string) => { const n = parseFloat(s.replace(',', '.').trim()); return Number.isFinite(n) && n > 0 ? n : 0; };
const fmtG = (g: number) => `${g.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} g`;
const fmtDate = (iso: string) => new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const spoolLabel = (u: FilamentUse) => [u.slot, spoolName(u)].filter(Boolean).join(' · ');

const RESULT_LABEL: Record<PrintJob['result'], string> = { finished: 'terminée', failed: 'échouée', cancelled: 'annulée' };

// Fenêtre de confirmation : tout ce qui va changer dans le stock, avant validation
const DeductionConfirm: React.FC<{
  job: PrintJob; deduction: StockDeduction; items: InventoryItem[]; skipped: FilamentUse[];
  missing: Array<{ name: string; grams: number }>; onConfirm: () => void; onClose: () => void; thumbUrl?: string;
}> = ({ job, deduction, items, skipped, missing, onConfirm, onClose, thumbUrl }) => {
  const confirmRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    confirmRef.current?.focus();
    // Échap ferme cette fenêtre seulement (pas la fiche de l'impression en dessous)
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); closeRef.current(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  const total = deduction.lines.reduce((sum, l) => sum + l.grams, 0);
  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="ded-title" onClick={e => e.stopPropagation()}
        className="bg-white rounded-xl shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden">
        <div className="p-5 border-b border-slate-100 flex items-start justify-between gap-3">
          <PieceThumb url={thumbUrl} meta={job.job_meta} jobName={job.job_name} size="sm" />
          <div className="min-w-0 flex-1">
            <h3 id="ded-title" className="font-bold text-slate-800 flex items-center gap-2"><PackageMinus className="w-5 h-5 text-indigo-600" /> Confirmer la déduction du stock</h3>
            <p className="text-xs text-slate-500 mt-1">
              Impression « {job.job_name || 'sans nom'} » — {job.printer_name}, {RESULT_LABEL[job.result]} le {fmtDate(job.ended_at)}
            </p>
            {objectsText(job.job_meta) && <p className="text-xs text-slate-400 truncate" title={`Objets : ${objectsText(job.job_meta)}`}>Objets : {objectsText(job.job_meta)}</p>}
          </div>
          <button type="button" onClick={onClose} className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg" aria-label="Fermer"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-5 space-y-3 overflow-y-auto">
          <ul className="space-y-3">
            {deduction.lines.map((l, i) => {
              const item = items.find(it => it.id === l.item_id);
              const emptied = l.before.quantity - l.after.quantity;
              const crossesMin = item && l.before.quantity > item.minQuantity && l.after.quantity <= item.minQuantity;
              return (
                <li key={i} className="p-3 rounded-xl border border-slate-200 space-y-1.5">
                  <div className="flex items-center gap-2">
                    <SpoolDot color={item ? itemSwatch(item) : null} className="w-4 h-4" />
                    <span className="flex-1 min-w-0 font-medium text-slate-800 truncate">{l.item_name}</span>
                    <span className="font-bold text-slate-900 tabular-nums">− {fmtG(l.grams)}</span>
                  </div>
                  <p className="text-xs text-slate-600">
                    {describeStock(l.before)} <ArrowRight className="inline w-3 h-3" /> <span className="font-semibold">{describeStock(l.after)}</span>
                  </p>
                  {l.slot && <p className="text-[11px] text-slate-400">Bobine {l.slot}{l.uuid ? ' (RFID)' : ''}</p>}
                  {emptied > 0 && <p className="text-[11px] text-amber-700">{emptied} bobine{emptied > 1 ? 's' : ''} terminée{emptied > 1 ? 's' : ''} : retirée{emptied > 1 ? 's' : ''} du stock.</p>}
                  {l.linked && <p className="text-[11px] text-slate-500">Cette bobine RFID sera reconnue comme « {l.item_name} » aux prochaines impressions.</p>}
                  {crossesMin && <p className="text-[11px] text-amber-700 flex items-center gap-1"><Bell className="w-3 h-3" /> Passage sous le seuil d'alerte ({item!.minQuantity}) : une alerte « stock faible » sera envoyée.</p>}
                </li>
              );
            })}
          </ul>
          {skipped.map((u, i) => (
            <p key={i} className="text-xs text-slate-500 flex items-center gap-1.5"><Ban className="w-3.5 h-3.5" />
              {spoolLabel(u)} : non déduite.</p>
          ))}
          {missing.map(m => (
            <p key={m.name} className="text-xs text-rose-600 flex items-start gap-1.5"><AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />
              Stock insuffisant : {fmtG(m.grams)} de plus que le stock de {m.name}.</p>
          ))}
          <p className="text-[11px] text-slate-400">Par {deduction.by}. La déduction pourra être annulée depuis la fiche de l'impression.</p>
        </div>
        <div className="bg-slate-50 px-5 py-4 flex justify-end gap-2 border-t border-slate-100">
          <button type="button" onClick={onClose}
            className="px-4 py-2 text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 font-medium text-sm">Annuler</button>
          <button type="button" ref={confirmRef} onClick={onConfirm}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 font-medium text-sm">
            <PackageMinus className="w-4 h-4" /> Déduire {fmtG(total)}
          </button>
        </div>
      </div>
    </div>
  );
};

const FilamentDeduction: React.FC<FilamentDeductionProps> = ({ job, items, currentUser, archive, onApplyItems }) => {
  const canManage = currentUser.canManageStock || currentUser.role === 'Admin';
  const candidates = useMemo(() => deductionCandidates(job), [job]);
  const [lines, setLines] = useState<Line[]>(() => candidates.map(use => ({
    use, itemId: suggestItem(use, items)?.id ?? '', grams: use.used_g != null ? String(use.used_g).replace('.', ',') : '',
  })));
  const [busy, setBusy] = useState(false);
  const thumbs = useThumbnailUrls(archive.thumbnailUrls, [job.job_meta?.thumb]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmRevert, setConfirmRevert] = useState(false);
  const [confirmDeduct, setConfirmDeduct] = useState(false);

  const valid = lines.filter(l => l.itemId && parseGrams(l.grams) > 0);
  const plan = useMemo(() => planDeduction(job, valid.map(l => ({ use: l.use, itemId: l.itemId, grams: parseGrams(l.grams) })), items, currentUser.name),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [job, lines, items, currentUser.name]);

  const deduct = async () => {
    if (!plan.deduction.lines.length) return;
    setBusy(true); setMsg(null);
    const err = await archive.claimDeduction(job, plan.deduction);
    if (err) setMsg({ ok: false, text: err });
    else { onApplyItems(plan.items); setMsg({ ok: true, text: 'Filament retiré du stock.' }); }
    setBusy(false);
  };

  const revert = async () => {
    if (!job.stock_deduction) return;
    setBusy(true); setMsg(null);
    const restored = planRevert(job.stock_deduction, items, currentUser.name, job.job_name ?? '');
    const err = await archive.releaseDeduction(job);
    if (err) setMsg({ ok: false, text: err });
    else { onApplyItems(restored); setMsg({ ok: true, text: 'Déduction annulée : le filament a été remis en stock.' }); }
    setBusy(false);
  };

  const box = 'space-y-3 p-4 rounded-xl border border-slate-200 bg-slate-50/60';
  const feedback = msg && (
    <p role="status" className={`text-xs flex items-start gap-1.5 ${msg.ok ? 'text-emerald-700' : 'text-rose-600'}`}>
      {msg.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-px" /> : <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />} {msg.text}
    </p>
  );

  // Déjà déduite : récapitulatif et annulation
  if (job.stock_deduction) {
    const d = job.stock_deduction;
    return (
      <div className={box} data-testid="filament-deduction">
        <div className="flex items-center justify-between gap-2">
          <span className={labelCls}>Stock de filament</span>
          <span className="text-[11px] text-emerald-700 font-semibold flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> Déduit</span>
        </div>
        <ul className="space-y-1 text-sm text-slate-700">
          {d.lines.map((l, i) => (
            <li key={i}>
              <span className="font-semibold">{fmtG(l.grams)}</span> de {l.item_name}
              <span className="block text-[11px] text-slate-400">{describeStock(l.before)} <ArrowRight className="inline w-3 h-3" /> {describeStock(l.after)}</span>
            </li>
          ))}
        </ul>
        <p className="text-[11px] text-slate-400">Par {d.by}, le {fmtDate(d.at)}</p>
        {canManage && (
          <button type="button" disabled={busy} onClick={() => setConfirmRevert(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-40">
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Undo2 className="w-3.5 h-3.5" />} Annuler la déduction
          </button>
        )}
        {feedback}
        <ConfirmModal isOpen={confirmRevert} title="Annuler la déduction du stock"
          message={`Le filament retiré pour cette impression (${d.lines.map(l => `${fmtG(l.grams)} de ${l.item_name}`).join(', ')}) sera remis en stock.`}
          onConfirm={revert} onClose={() => setConfirmRevert(false)} />
      </div>
    );
  }

  if (!candidates.length) {
    return canManage ? (
      <div className={box} data-testid="filament-deduction">
        <span className={labelCls}>Stock de filament</span>
        <p className="text-xs text-slate-500">Aucune consommation mesurée. Indiquez la matière et le filament utilisé (g) ci-dessus, enregistrez, puis déduisez-le du stock ici.</p>
      </div>
    ) : null;
  }

  if (!canManage) {
    return (
      <div className={box} data-testid="filament-deduction">
        <span className={labelCls}>Stock de filament</span>
        <p className="text-xs text-slate-500">Pas encore déduit du stock : un membre qui gère le stock doit le valider.</p>
      </div>
    );
  }

  return (
    <div className={box} data-testid="filament-deduction">
      <div className="flex items-center justify-between gap-2">
        <span className={labelCls}>Déduire du stock</span>
        <span className="text-[11px] text-amber-700 font-semibold">À valider</span>
      </div>
      <div className="space-y-3">
        {lines.map((l, i) => {
          const set = (patch: Partial<Line>) => setLines(lines.map((x, j) => (j === i ? { ...x, ...patch } : x)));
          const planned = plan.deduction.lines.find(p => p.item_id === l.itemId && p.slot === (l.use.slot ?? null));
          return (
            <div key={i} className="space-y-1.5">
              <p className="text-sm text-slate-700 flex items-center gap-2">
                <SpoolDot color={l.use.color} /> <span className="font-medium">{spoolLabel(l.use)}</span>
                {l.use.uuid && <span className="text-[10px] text-slate-400">RFID</span>}
              </p>
              <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                <FilamentItemPicker use={l.use} items={items} value={l.itemId} onChange={id => set({ itemId: id })}
                  label={`Article de l'inventaire pour ${spoolLabel(l.use)}`} />
                <div className="flex items-center gap-1 self-start">
                  <input aria-label={`Grammes pour ${spoolLabel(l.use)}`} inputMode="decimal" value={l.grams}
                    onChange={e => set({ grams: e.target.value })} placeholder="0"
                    className="w-20 px-2 py-1.5 border border-slate-200 rounded-lg text-sm text-right focus:ring-2 focus:ring-indigo-500 outline-none" />
                  <span className="text-xs text-slate-500">g</span>
                </div>
              </div>
              {planned ? (
                <p className="text-[11px] text-slate-500">{describeStock(planned.before)} <ArrowRight className="inline w-3 h-3" /> <span className="font-semibold text-slate-700">{describeStock(planned.after)}</span>
                  {planned.linked && <span className="text-slate-400"> · bobine RFID mémorisée pour cet article</span>}</p>
              ) : l.itemId && !parseGrams(l.grams) ? (
                <p className="text-[11px] text-amber-700">Indiquez les grammes consommés.</p>
              ) : !l.itemId ? (
                <p className="text-[11px] text-slate-400">Choisissez l'article de l'inventaire correspondant à cette bobine.</p>
              ) : null}
            </div>
          );
        })}
      </div>
      {plan.missing.map(m => (
        <p key={m.name} className="text-[11px] text-rose-600 flex items-start gap-1"><AlertTriangle className="w-3 h-3 shrink-0 mt-px" />
          Stock insuffisant : {fmtG(m.grams)} de plus que le stock de {m.name}. Vérifiez l'article ou mettez son stock à jour.</p>
      ))}
      <button type="button" disabled={busy || !plan.deduction.lines.length} onClick={() => setConfirmDeduct(true)}
        className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 font-medium text-sm disabled:opacity-40">
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <PackageMinus className="w-4 h-4" />}
        Déduire {plan.deduction.lines.length ? fmtG(plan.deduction.lines.reduce((s, l) => s + l.grams, 0)) : ''} du stock
      </button>
      {feedback}
      {confirmDeduct && (
        <DeductionConfirm job={job} deduction={plan.deduction} items={items} missing={plan.missing}
          thumbUrl={job.job_meta?.thumb ? thumbs[job.job_meta.thumb] : undefined}
          skipped={lines.filter(l => !(l.itemId && parseGrams(l.grams) > 0)).map(l => l.use)}
          onConfirm={() => { setConfirmDeduct(false); deduct(); }} onClose={() => setConfirmDeduct(false)} />
      )}
    </div>
  );
};

export default FilamentDeduction;
