import React, { useMemo, useState } from 'react';
import { InventoryItem } from '../types';
import { ChevronRight, ChevronDown, Download, FolderKanban } from 'lucide-react';
import { consumptionByProject, NO_PROJECT } from '../services/stockUtils';

interface ProjectConsumptionPanelProps {
  items: InventoryItem[];
}

const PERIODS: { label: string; days: number | null }[] = [
  { label: '30 derniers jours', days: 30 },
  { label: '90 derniers jours', days: 90 },
  { label: '12 derniers mois', days: 365 },
  { label: 'Tout l\'historique', days: null },
];

// Ce qu'a consommé chaque projet / classe, d'après le champ « Projet / Motif » saisi lors des retraits
const ProjectConsumptionPanel: React.FC<ProjectConsumptionPanelProps> = ({ items }) => {
  const [period, setPeriod] = useState(1);
  const [expanded, setExpanded] = useState<string | null>(null);

  const groups = useMemo(() => consumptionByProject(items, PERIODS[period].days), [items, period]);
  const totalUnits = groups.reduce((s, g) => s + g.units, 0);
  const totalCost = groups.reduce((s, g) => s + g.cost, 0);

  const exportCSV = () => {
    const rows = [
      ['Projet', 'Article', 'Unités sorties', 'Coût estimé (€)'],
      ...groups.flatMap(g => g.items.map(i => [g.project, i.name, String(i.units), i.cost.toFixed(2)])),
    ];
    const csv = rows.map(r => r.map(c => `"${c.replace(/"/g, '""')}"`).join(';')).join('\n');
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `consommation_projets_${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col h-full">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-6 py-3 bg-slate-50 border-b border-slate-100">
        <div className="text-sm text-slate-500">
          {groups.length} projet{groups.length > 1 ? 's' : ''} · {totalUnits} unité{totalUnits > 1 ? 's' : ''} sortie{totalUnits > 1 ? 's' : ''} · {totalCost.toFixed(2)} €
        </div>
        <div className="flex items-center gap-3">
          <select
            aria-label="Période"
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-indigo-500 outline-none"
            value={period}
            onChange={e => setPeriod(parseInt(e.target.value))}
          >
            {PERIODS.map((p, i) => <option key={p.label} value={i}>{p.label}</option>)}
          </select>
          {groups.length > 0 && (
            <button onClick={exportCSV} className="flex items-center gap-2 px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-600 hover:bg-slate-50">
              <Download className="w-4 h-4" /> CSV
            </button>
          )}
        </div>
      </div>

      <div className="overflow-auto flex-1">
        {groups.length === 0 ? (
          <div className="p-12 text-center text-slate-400">
            <FolderKanban className="w-10 h-10 mx-auto mb-3 opacity-20" />
            <p>Aucune sortie de stock sur cette période.</p>
          </div>
        ) : (
          <table className="w-full text-left text-sm text-slate-600">
            <thead className="bg-slate-50 text-slate-700 font-semibold sticky top-0 z-10">
              <tr>
                <th className="px-6 py-3">Projet / Classe</th>
                <th className="px-6 py-3 text-center">Unités sorties</th>
                <th className="px-6 py-3 text-right">Coût estimé</th>
                <th className="px-6 py-3">Part</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {groups.map(g => {
                const open = expanded === g.project;
                return (
                  <React.Fragment key={g.project}>
                    <tr className="hover:bg-slate-50 cursor-pointer" onClick={() => setExpanded(open ? null : g.project)}>
                      <td className="px-6 py-3 font-medium text-slate-900">
                        <span className="inline-flex items-center gap-1">
                          {open ? <ChevronDown className="w-4 h-4 text-slate-400" /> : <ChevronRight className="w-4 h-4 text-slate-400" />}
                          <span className={g.project === NO_PROJECT ? 'italic text-slate-400' : ''}>{g.project}</span>
                          <span className="text-xs text-slate-400 font-normal">· {g.items.length} article{g.items.length > 1 ? 's' : ''}</span>
                        </span>
                      </td>
                      <td className="px-6 py-3 text-center font-mono font-bold">{g.units}</td>
                      <td className="px-6 py-3 text-right font-medium">{g.cost.toFixed(2)} €</td>
                      <td className="px-6 py-3 w-48">
                        <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden" title={`${Math.round(g.units / totalUnits * 100)} % des sorties`}>
                          <div className="h-full bg-indigo-500" style={{ width: `${g.units / totalUnits * 100}%` }} />
                        </div>
                      </td>
                    </tr>
                    {open && g.items.map(i => (
                      <tr key={g.project + i.id} className="bg-slate-50/60 text-xs">
                        <td className="pl-14 pr-6 py-2 text-slate-600">{i.name}</td>
                        <td className="px-6 py-2 text-center font-mono">{i.units}</td>
                        <td className="px-6 py-2 text-right">{i.cost.toFixed(2)} €</td>
                        <td />
                      </tr>
                    ))}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};

export default ProjectConsumptionPanel;
