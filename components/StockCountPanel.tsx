import React, { useMemo, useState } from 'react';
import { InventoryItem } from '../types';
import { ClipboardCheck, RotateCcw } from 'lucide-react';
import { daysSince, needsRecount } from '../services/stockUtils';

interface StockCountPanelProps {
  items: InventoryItem[];
  onApplyCounts: (counts: Record<string, number>) => void;
}

// Inventaire physique : on saisit les quantités comptées, on voit l'écart, puis on valide.
const StockCountPanel: React.FC<StockCountPanelProps> = ({ items, onApplyCounts }) => {
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [onlyToRecount, setOnlyToRecount] = useState(false);

  // Trié par emplacement pour suivre l'ordre de la tournée dans le FabLab
  const rows = useMemo(() => items
    .filter(i => !onlyToRecount || needsRecount(i))
    .sort((a, b) => a.location.localeCompare(b.location) || a.name.localeCompare(b.name)),
  [items, onlyToRecount]);

  const entered = Object.entries(counts).filter(([id, v]) => v !== '' && items.some(i => i.id === id));
  const gaps = entered.filter(([id, v]) => parseInt(v) !== items.find(i => i.id === id)!.quantity).length;
  const toRecount = items.filter(i => needsRecount(i)).length;

  const validate = () => {
    onApplyCounts(Object.fromEntries(entered.map(([id, v]) => [id, Math.max(0, parseInt(v) || 0)])));
    setCounts({});
  };

  return (
    <div className="flex flex-col h-full">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-6 py-3 bg-slate-50 border-b border-slate-100">
        <div className="text-sm text-slate-500">
          {entered.length} article{entered.length > 1 ? 's' : ''} compté{entered.length > 1 ? 's' : ''}
          {gaps > 0 && <span className="text-amber-600"> · {gaps} écart{gaps > 1 ? 's' : ''}</span>}
          {toRecount > 0 && <span> · {toRecount} à recompter</span>}
        </div>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-sm text-slate-600 cursor-pointer">
            <input type="checkbox" checked={onlyToRecount} onChange={e => setOnlyToRecount(e.target.checked)} />
            Seulement à recompter
          </label>
          {entered.length > 0 && (
            <button onClick={() => setCounts({})} className="flex items-center gap-1 px-3 py-2 text-sm text-slate-500 hover:bg-slate-100 rounded-lg">
              <RotateCcw className="w-4 h-4" /> Effacer
            </button>
          )}
          <button
            onClick={validate}
            disabled={entered.length === 0}
            className="flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-lg text-sm font-medium hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <ClipboardCheck className="w-4 h-4" /> Valider le comptage
          </button>
        </div>
      </div>

      <div className="overflow-auto flex-1">
        <table className="w-full text-left text-sm text-slate-600">
          <thead className="bg-slate-50 text-slate-700 font-semibold sticky top-0 z-10">
            <tr>
              <th className="px-6 py-3">Emplacement</th>
              <th className="px-6 py-3">Nom</th>
              <th className="px-6 py-3 text-center">Stock enregistré</th>
              <th className="px-6 py-3 text-center">Quantité comptée</th>
              <th className="px-6 py-3 text-center">Écart</th>
              <th className="px-6 py-3">Dernier comptage</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map(item => {
              const raw = counts[item.id] ?? '';
              const diff = raw === '' ? null : (parseInt(raw) || 0) - item.quantity;
              return (
                <tr key={item.id} className="hover:bg-slate-50">
                  <td className="px-6 py-3 text-slate-500">{item.location}</td>
                  <td className="px-6 py-3 font-medium text-slate-900">{item.name}</td>
                  <td className="px-6 py-3 text-center font-mono">{item.quantity}</td>
                  <td className="px-6 py-3 text-center">
                    <input
                      type="number"
                      min="0"
                      aria-label={`Quantité comptée pour ${item.name}`}
                      className="w-20 px-2 py-1 border border-slate-300 rounded-lg text-center font-mono focus:ring-2 focus:ring-indigo-500 outline-none"
                      value={raw}
                      onChange={e => setCounts({ ...counts, [item.id]: e.target.value })}
                    />
                  </td>
                  <td className="px-6 py-3 text-center font-mono font-bold">
                    {diff === null ? <span className="text-slate-300">—</span>
                      : diff === 0 ? <span className="text-emerald-600">OK</span>
                      : <span className={diff > 0 ? 'text-blue-600' : 'text-rose-600'}>{diff > 0 ? '+' : ''}{diff}</span>}
                  </td>
                  <td className="px-6 py-3 text-xs">
                    {item.lastCountedAt
                      ? <span className={needsRecount(item) ? 'text-amber-600' : 'text-slate-500'}>
                          {new Date(item.lastCountedAt).toLocaleDateString('fr-FR')} (il y a {daysSince(item.lastCountedAt)} j)
                        </span>
                      : <span className="text-amber-600">Jamais compté</span>}
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr><td colSpan={6} className="px-6 py-12 text-center text-slate-400">Aucun article à recompter.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default StockCountPanel;
