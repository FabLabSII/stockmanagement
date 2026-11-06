import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Scale, X, ArrowRight, AlertTriangle } from 'lucide-react';
import { InventoryItem } from '../types';
import { calibrateByWeight, describeStock, EMPTY_SPOOL_G, itemSwatch, spoolWeight } from '../services/filamentStock';
import { getOpenedCount } from '../services/stockUtils';
import { SpoolDot } from './SpoolBadges';

// Étalonnage par pesée des bobines entamées d'un article de filament : on pose chaque bobine sur une balance,
// FabStock retire le poids de la bobine vide et en déduit les grammes restants exacts (et le %).
interface WeighSpoolsModalProps {
  item: InventoryItem;
  user: string;
  onSave: (updated: InventoryItem) => void;
  onClose: () => void;
}

const num = (s: string) => { const n = parseFloat(s.replace(',', '.').trim()); return Number.isFinite(n) && n >= 0 ? n : null; };
const fmtG = (g: number) => `${Math.round(g).toLocaleString('fr-FR')} g`;
const inputCls = 'w-28 px-3 py-2 border border-slate-300 rounded-lg text-right tabular-nums focus:ring-2 focus:ring-indigo-500 outline-none';

const WeighSpoolsModal: React.FC<WeighSpoolsModalProps> = ({ item, user, onSave, onClose }) => {
  const count = Math.max(1, getOpenedCount(item));
  const net = spoolWeight(item);
  const [tare, setTare] = useState(item.spoolTareG != null ? String(item.spoolTareG) : '');
  const [weights, setWeights] = useState<string[]>(() => Array(count).fill(''));
  const firstRef = useRef<HTMLInputElement>(null);
  useEffect(() => { firstRef.current?.focus(); }, []);

  const tareG = num(tare);
  const grossList = weights.map(num);
  const ready = tareG != null && grossList.every(g => g != null && g > 0);
  const result = useMemo(
    () => (ready ? calibrateByWeight(item, grossList as number[], tareG!, user) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ready, tare, weights, item, user]);
  const tooLight = ready && grossList.some(g => (g as number) < tareG!);

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4" onClick={onClose}>
      <form role="dialog" aria-modal="true" aria-labelledby="weigh-title" onClick={e => e.stopPropagation()}
        onSubmit={e => { e.preventDefault(); if (result) onSave(result.item); }}
        onKeyDown={e => { if (e.key === 'Escape') onClose(); }}
        className="bg-white rounded-xl shadow-2xl w-full max-w-md max-h-[90vh] flex flex-col overflow-hidden">
        <div className="p-5 border-b border-slate-100 flex items-start justify-between gap-3">
          <div>
            <h3 id="weigh-title" className="font-bold text-slate-800 flex items-center gap-2"><Scale className="w-5 h-5 text-indigo-600" /> Peser les bobines entamées</h3>
            <p className="text-xs text-slate-500 mt-1 flex items-center gap-1.5"><SpoolDot color={itemSwatch(item)} /> {item.name} — {describeStock(item)}</p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg" aria-label="Fermer"><X className="w-5 h-5" /></button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          <p className="text-xs text-slate-500">Posez chaque bobine entamée sur la balance et indiquez son poids, bobine comprise. FabStock retire le poids de la bobine vide pour obtenir les grammes de filament restants.</p>
          <div className="space-y-2">
            {weights.map((w, i) => {
              const rest = result?.remaining[i];
              return (
                <div key={i} className="flex items-center gap-3">
                  <label htmlFor={`weigh-${i}`} className="flex-1 text-sm text-slate-700">{count > 1 ? `Bobine entamée ${i + 1}` : 'Bobine entamée'} : poids pesé</label>
                  <input id={`weigh-${i}`} ref={i === 0 ? firstRef : undefined} inputMode="decimal" value={w} placeholder="ex. 412"
                    onChange={e => setWeights(weights.map((x, j) => (j === i ? e.target.value : x)))} className={inputCls} />
                  <span className="text-xs text-slate-500 w-4">g</span>
                  <span className="w-24 text-right text-xs tabular-nums">
                    {rest != null ? (rest < EMPTY_SPOOL_G ? <span className="text-amber-700">vide</span> : <span className="font-semibold text-slate-700">{fmtG(rest)} restants</span>) : ''}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="pt-3 border-t border-slate-100 space-y-2">
            <div className="flex items-center gap-3">
              <label htmlFor="weigh-tare" className="flex-1 text-sm text-slate-700">Poids d'une bobine vide</label>
              <input id="weigh-tare" inputMode="decimal" value={tare} placeholder="à peser" onChange={e => setTare(e.target.value)} className={inputCls} />
              <span className="text-xs text-slate-500 w-4">g</span>
              <span className="w-24" />
            </div>
            <p className="text-[11px] text-slate-400">
              {item.spoolTareG != null ? 'Valeur mémorisée pour cet article lors de la dernière pesée.' : 'Pesez une fois une bobine vide du même modèle : la valeur sera mémorisée pour cet article.'}
              {' '}Filament neuf par bobine : {fmtG(net)} (fiche de l'article).
            </p>
          </div>

          {tooLight && (
            <p className="text-xs text-amber-700 flex items-start gap-1.5"><AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />
              Un poids pesé est inférieur au poids de la bobine vide : vérifiez la balance ou le poids de la bobine vide.</p>
          )}
          {result && (
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 text-sm text-slate-700">
              {describeStock(item)} <ArrowRight className="inline w-3.5 h-3.5" /> <span className="font-semibold">{describeStock(result.item)}</span>
              {result.emptied > 0 && <p className="text-[11px] text-amber-700 mt-1">{result.emptied} bobine{result.emptied > 1 ? 's' : ''} vide{result.emptied > 1 ? 's' : ''} : retirée{result.emptied > 1 ? 's' : ''} du stock.</p>}
            </div>
          )}
        </div>

        <div className="bg-slate-50 px-5 py-4 flex justify-end gap-2 border-t border-slate-100">
          <button type="button" onClick={onClose} className="px-4 py-2 text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 font-medium text-sm">Annuler</button>
          <button type="submit" disabled={!result}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 font-medium text-sm disabled:opacity-40">
            <Scale className="w-4 h-4" /> Enregistrer la pesée
          </button>
        </div>
      </form>
    </div>
  );
};

export default WeighSpoolsModal;
