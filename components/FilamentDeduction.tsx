import React, { useMemo, useState } from 'react';
import { PackageMinus, Loader2, CheckCircle2, AlertTriangle, Undo2, ArrowRight } from 'lucide-react';
import { FilamentUse, InventoryItem, PrintJob, TeamMember } from '../types';
import { PrintArchive } from '../services/printerStatus';
import { deductionCandidates, describeStock, isFilamentItem, planDeduction, planRevert, suggestItem } from '../services/filamentStock';
import { SpoolDot } from './SpoolBadges';
import ConfirmModal from './ConfirmModal';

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
const spoolLabel = (u: FilamentUse) => [u.brand || u.type || 'Filament', u.slot].filter(Boolean).join(' · ');

const FilamentDeduction: React.FC<FilamentDeductionProps> = ({ job, items, currentUser, archive, onApplyItems }) => {
  const canManage = currentUser.canManageStock || currentUser.role === 'Admin';
  const candidates = useMemo(() => deductionCandidates(job), [job]);
  const filamentItems = useMemo(() => items.filter(isFilamentItem).sort((a, b) => a.name.localeCompare(b.name, 'fr')), [items]);
  const otherItems = useMemo(() => items.filter(i => !isFilamentItem(i)).sort((a, b) => a.name.localeCompare(b.name, 'fr')), [items]);
  const [lines, setLines] = useState<Line[]>(() => candidates.map(use => ({
    use, itemId: suggestItem(use, items)?.id ?? '', grams: use.used_g != null ? String(use.used_g).replace('.', ',') : '',
  })));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmRevert, setConfirmRevert] = useState(false);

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
              <div className="grid grid-cols-[1fr_auto] gap-2">
                <select aria-label={`Article de l'inventaire pour ${spoolLabel(l.use)}`} value={l.itemId}
                  onChange={e => set({ itemId: e.target.value })}
                  className="min-w-0 px-2 py-1.5 border border-slate-200 rounded-lg text-sm bg-white focus:ring-2 focus:ring-indigo-500 outline-none">
                  <option value="">— Ne pas déduire —</option>
                  {filamentItems.length > 0 && (
                    <optgroup label="Filaments">
                      {filamentItems.map(it => <option key={it.id} value={it.id}>{it.name}{it.color ? ` (${it.color})` : ''} — {describeStock(it)}</option>)}
                    </optgroup>
                  )}
                  {otherItems.length > 0 && (
                    <optgroup label="Autres articles">
                      {otherItems.map(it => <option key={it.id} value={it.id}>{it.name}</option>)}
                    </optgroup>
                  )}
                </select>
                <div className="flex items-center gap-1">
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
      <button type="button" disabled={busy || !plan.deduction.lines.length} onClick={deduct}
        className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 font-medium text-sm disabled:opacity-40">
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <PackageMinus className="w-4 h-4" />}
        Déduire {plan.deduction.lines.length ? fmtG(plan.deduction.lines.reduce((s, l) => s + l.grams, 0)) : ''} du stock
      </button>
      {feedback}
    </div>
  );
};

export default FilamentDeduction;
