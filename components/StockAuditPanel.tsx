import React, { useMemo, useState } from 'react';
import { ScrollText, RefreshCw, Search, Undo2, AlertTriangle, CheckCircle2, X } from 'lucide-react';
import { SupabaseClient } from '@supabase/supabase-js';
import { InventoryItem, StockAuditEntry, TeamMember } from '../types';
import { actorName, AUDIT_LIMIT, canRestore, changedSince, describeChange, describeReason, planRestore, useStockAudit } from '../services/stockAudit';

// Journal de toutes les modifications du stock (quantité, entamés, %, grammes, ajouts et suppressions),
// tenu par la base. Permet de restaurer l'état d'un article avant une modification.
interface StockAuditPanelProps {
  supabase: SupabaseClient | null | undefined;
  items: InventoryItem[];
  members: TeamMember[];
  currentUser: TeamMember;
  onRestore: (restored: InventoryItem) => void;
}

const fmt = (iso: string) => new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const ACTION_STYLE: Record<StockAuditEntry['action'], string> = {
  insert: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  update: 'bg-slate-50 text-slate-600 border-slate-200',
  delete: 'bg-rose-50 text-rose-600 border-rose-200',
};
const ACTION_LABEL: Record<StockAuditEntry['action'], string> = { insert: 'Création', update: 'Modification', delete: 'Suppression' };

const StockAuditPanel: React.FC<StockAuditPanelProps> = ({ supabase, items, members, currentUser, onRestore }) => {
  const { rows, loading, error, reload } = useStockAudit(supabase, true);
  const [query, setQuery] = useState('');
  const [confirm, setConfirm] = useState<StockAuditEntry | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const list = useMemo(() => {
    const q = norm(query.trim());
    if (!q) return rows;
    return rows.filter(r => norm(`${r.item_name ?? ''} ${actorName(r.actor, members)} ${describeReason(r) ?? ''}`).includes(q));
  }, [rows, query, members]);

  const restore = (r: StockAuditEntry) => {
    const restored = planRestore(r, items, currentUser.name, actorName(r.actor, members));
    setConfirm(null);
    if (!restored) return;
    onRestore(restored);
    setDone(`« ${restored.name} » : état d'avant la modification du ${fmt(r.at)} restauré.`);
    setTimeout(reload, 1500);   // la restauration apparaît à son tour dans le journal
  };

  return (
    <div className="p-4 sm:p-6 space-y-4" data-testid="stock-audit">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="font-bold text-slate-800 flex items-center gap-2"><ScrollText className="w-5 h-5 text-indigo-600" /> Journal du stock</h3>
          <p className="text-xs text-slate-500">Chaque changement de quantité, d'entamés, de niveau ou de grammes, enregistré par la base ({AUDIT_LIMIT} derniers).</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Article, personne, motif…" aria-label="Filtrer le journal"
              className="pl-9 pr-3 py-2 border border-slate-200 rounded-lg text-sm w-full sm:w-64 focus:ring-2 focus:ring-indigo-500 outline-none" />
          </div>
          <button type="button" onClick={reload} disabled={loading} title="Actualiser" aria-label="Actualiser le journal"
            className="p-2 border border-slate-200 rounded-lg text-slate-500 hover:bg-slate-50 disabled:opacity-40">
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {error && <p className="text-sm text-rose-600 flex items-center gap-2"><AlertTriangle className="w-4 h-4" /> {error}</p>}
      {done && (
        <p role="status" className="text-sm text-emerald-700 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" /> {done}
          <button type="button" onClick={() => setDone(null)} aria-label="Masquer" className="ml-auto text-slate-400 hover:text-slate-600"><X className="w-4 h-4" /></button>
        </p>
      )}

      <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden bg-white">
        {list.map(r => {
          const reason = describeReason(r);
          return (
            <li key={r.id} className="px-4 py-3 flex flex-col sm:flex-row sm:items-start gap-2 sm:gap-4">
              <div className="sm:w-36 shrink-0 text-xs text-slate-500">
                <div className="tabular-nums">{fmt(r.at)}</div>
                <div className="font-medium text-slate-700 truncate" title={r.actor ?? ''}>{actorName(r.actor, members)}</div>
              </div>
              <div className="flex-1 min-w-0 space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-slate-800">{r.item_name || r.item_id}</span>
                  <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${ACTION_STYLE[r.action]}`}>{ACTION_LABEL[r.action]}</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {describeChange(r).map(c => <span key={c} className="px-2 py-0.5 rounded-md bg-slate-100 text-xs text-slate-700 tabular-nums">{c}</span>)}
                </div>
                {reason && <p className="text-xs text-slate-500">{reason}</p>}
              </div>
              <div className="shrink-0">
                {canRestore(r, items) && (
                  <button type="button" onClick={() => setConfirm(r)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-300 rounded-lg hover:bg-slate-50">
                    <Undo2 className="w-3.5 h-3.5" /> {r.action === 'delete' ? "Recréer l'article" : "Restaurer l'état d'avant"}
                  </button>
                )}
              </div>
            </li>
          );
        })}
        {!list.length && !loading && <li className="px-4 py-8 text-center text-sm text-slate-400">{query ? 'Aucune modification ne correspond.' : 'Aucune modification enregistrée pour le moment.'}</li>}
      </ul>

      {confirm && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4" onClick={() => setConfirm(null)}>
          <div role="dialog" aria-modal="true" aria-labelledby="restore-title" onClick={e => e.stopPropagation()}
            onKeyDown={e => { if (e.key === 'Escape') setConfirm(null); }}
            className="bg-white rounded-xl shadow-2xl w-full max-w-md overflow-hidden">
            <div className="p-5 space-y-3">
              <h3 id="restore-title" className="font-bold text-slate-800 flex items-center gap-2"><Undo2 className="w-5 h-5 text-indigo-600" />
                {confirm.action === 'delete' ? "Recréer l'article" : "Restaurer l'état d'avant"}</h3>
              <p className="text-sm text-slate-600">
                <span className="font-semibold">{confirm.item_name}</span> — modification du {fmt(confirm.at)} par {actorName(confirm.actor, members)} :
              </p>
              <div className="flex flex-wrap gap-1.5">
                {describeChange(confirm).map(c => <span key={c} className="px-2 py-0.5 rounded-md bg-slate-100 text-xs text-slate-700">{c}</span>)}
              </div>
              <p className="text-sm text-slate-600">
                {confirm.action === 'delete' ? "L'article sera recréé tel qu'il était avant sa suppression." : "Le stock de l'article reviendra à son état d'avant cette modification."}
              </p>
              {confirm.action === 'update' && changedSince(confirm, items) && (
                <p className="text-xs text-amber-700 flex items-start gap-1.5"><AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />
                  L'article a été modifié depuis : les modifications suivantes de son stock seront elles aussi annulées.</p>
              )}
              {confirm.entry?.note?.startsWith('Impression «') && (
                <p className="text-xs text-amber-700 flex items-start gap-1.5"><AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />
                  Il s'agit d'une déduction d'impression : préférez « Annuler la déduction » dans la fiche de l'impression, qui la remet aussi « À déduire ».</p>
              )}
              <p className="text-[11px] text-slate-400">La restauration est elle-même enregistrée dans le journal et l'historique de l'article.</p>
            </div>
            <div className="bg-slate-50 px-5 py-4 flex justify-end gap-2 border-t border-slate-100">
              <button type="button" onClick={() => setConfirm(null)} className="px-4 py-2 text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 font-medium text-sm">Annuler</button>
              <button type="button" autoFocus onClick={() => restore(confirm)}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 font-medium text-sm">
                <Undo2 className="w-4 h-4" /> {confirm.action === 'delete' ? 'Recréer' : 'Restaurer'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default StockAuditPanel;
