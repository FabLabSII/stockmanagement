import React, { useState, useMemo } from 'react';
import { SupabaseClient } from '@supabase/supabase-js';
import {
  InventoryItem, Category, Machine,
  LoanRecord, Reservation, MaintenanceTicket,
  MachineStatus, StockMovementType,
} from '../types';
import BambuStatusWidget from './BambuStatusWidget';
import type { CommandOutcome, PrinterCommand } from '../services/printerStatus';
import {
  PieChart, Pie, Cell, ResponsiveContainer, Tooltip,
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Legend,
} from 'recharts';
import {
  Package, AlertOctagon, DollarSign, Cpu,
  BookOpen, CalendarClock, Wrench,
  AlertTriangle, CheckCircle, ArrowRight, Clock,
  TrendingUp,
} from 'lucide-react';

interface DashboardProps {
  items: InventoryItem[];
  machines: Machine[];
  loans: LoanRecord[];
  reservations: Reservation[];
  maintenanceTickets: MaintenanceTicket[];
  onChangeView: (view: string) => void;
  supabase?: SupabaseClient;
  onPrinterCommand?: (serial: string, command: PrinterCommand) => Promise<CommandOutcome>;
}

// Palette catégorielle de la charte LGB — ordre fixe, jamais recyclé.
// Slot 1 = rose de marque #E8175D, slot 3 = orange LGB #F7941D.
// Validée sur fond blanc : écart CVD adjacent min ΔE 10.8, vision normale 19.5.
// #F7941D est sous 3:1 vs le blanc — admis car chaque part porte son libellé
// et sa valeur dans la légende (règle de relief).
const COLORS = ['#E8175D', '#0369A1', '#F7941D', '#047857', '#7C3AED', '#A16207', '#0891B2', '#4D7C0F'];

// Abbreviations for long category labels on bar charts
const CAT_SHORT: Record<string, string> = {
  'Électronique':           'Électronique',
  'Consommables 3D/CNC':   'Consommables',
  'Petit Outillage (Main)': 'Outillage',
  'Matières Premières':     'Matières',
  'Mobilier':               'Mobilier',
  'Autre':                  'Autre',
};

const Dashboard: React.FC<DashboardProps> = ({
  items, machines, loans, reservations, maintenanceTickets, onChangeView, supabase, onPrinterCommand,
}) => {
  const [pieMode, setPieMode] = useState<'refs' | 'qty'>('refs');
  const today = new Date().toISOString().split('T')[0];

  // ── KPI stats ────────────────────────────────────────────────────────────
  const s = {
    totalRefs:            items.length,
    lowStock:             items.filter(i => i.quantity <= i.minQuantity).length,
    totalValue:           items.reduce((a, i) => a + i.quantity * (i.pricePerUnit || 0), 0),
    totalMachines:        machines.length,
    machinesDown:         machines.filter(m => m.status !== MachineStatus.OPERATIONAL).length,
    activeLoans:          loans.filter(l => !l.returnedAt).length,
    overdueLoans:         loans.filter(l => !l.returnedAt && l.expectedReturn < today).length,
    upcomingReservations: reservations.filter(r => r.status === 'Confirmée' || r.status === 'En attente').length,
    openTickets:          maintenanceTickets.filter(t => t.status !== 'Done').length,
  };

  // ── Camembert : références ou quantités par catégorie ────────────────────
  const categoryData = useMemo(() =>
    Object.values(Category)
      // La couleur est fixée sur la catégorie elle-même, avant le filtre : une
      // catégorie garde sa teinte même si les autres disparaissent du camembert.
      .map((cat, idx) => ({
        name: cat,
        fill: COLORS[idx % COLORS.length],
        value: pieMode === 'refs'
          ? items.filter(i => i.category === cat).length
          : items.filter(i => i.category === cat).reduce((sum, i) => sum + i.quantity, 0),
      }))
      .filter(d => d.value > 0),
  [items, pieMode]);

  // ── Barres horizontales : valeur € par catégorie ─────────────────────────
  const valueData = useMemo(() =>
    Object.values(Category).map((cat, idx) => ({
      name:   CAT_SHORT[cat] ?? cat,
      Valeur: parseFloat(
        items.filter(i => i.category === cat)
             .reduce((sum, i) => sum + i.quantity * (i.pricePerUnit || 0), 0)
             .toFixed(2)
      ),
      fill: COLORS[idx % COLORS.length],
    })).filter(d => d.Valeur > 0),
  [items]);

  // ── Barres groupées : activité des 7 derniers jours ──────────────────────
  const activityData = useMemo(() => {
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date();
      d.setDate(d.getDate() - (6 - i));
      const iso   = d.toISOString().split('T')[0];
      const label = d.toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit' });
      const entries = items.flatMap(item =>
        item.history.filter(h => h.date.startsWith(iso))
      );
      return {
        day:     label.charAt(0).toUpperCase() + label.slice(1),
        Ajouts:  entries.filter(h => h.type === StockMovementType.ADDITION).length,
        Retraits:entries.filter(h => h.type === StockMovementType.REMOVAL).length,
      };
    });
  }, [items]);

  const lowStockItems  = items.filter(i => i.quantity <= i.minQuantity).slice(0, 6);
  const overdueDisplay = loans.filter(l => !l.returnedAt && l.expectedReturn < today).slice(0, 3);

  return (
    <div className="space-y-6">

      {/* ── Statut live imprimantes Bambu ─────────────────────────────── */}
      {supabase && <BambuStatusWidget supabase={supabase} onCommand={onPrinterCommand} />}

      {/* ── Ligne 1 : Inventaire articles ─────────────────────────────── */}
      <div>
        <p className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 mb-3">Inventaire articles</p>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">

          <div onClick={() => onChangeView('inventory')}
            className="bg-white p-5 rounded-xl shadow-sm border border-slate-200 flex items-center gap-4 cursor-pointer hover:shadow-md hover:border-indigo-200 transition-all group">
            <div className="p-3 bg-indigo-50 text-indigo-600 rounded-xl shrink-0"><Package className="w-5 h-5" /></div>
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-500">Références</p>
              <p className="text-2xl font-black text-slate-800">{s.totalRefs}</p>
            </div>
            <ArrowRight className="w-4 h-4 text-slate-200 ml-auto shrink-0 group-hover:text-indigo-400 transition-colors" />
          </div>

          <div onClick={() => onChangeView('orders')}
            className={`bg-white p-5 rounded-xl shadow-sm border flex items-center gap-4 cursor-pointer hover:shadow-md transition-all group ${s.lowStock > 0 ? 'border-rose-200' : 'border-slate-200'}`}>
            <div className={`p-3 rounded-xl shrink-0 ${s.lowStock > 0 ? 'bg-rose-50 text-rose-500' : 'bg-emerald-50 text-emerald-500'}`}>
              <AlertOctagon className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-500">À réapprovisionner</p>
              <p className={`text-2xl font-black ${s.lowStock > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>{s.lowStock}</p>
              <p className="text-[10px] text-slate-400">articles sous seuil</p>
            </div>
            <ArrowRight className="w-4 h-4 text-slate-200 ml-auto shrink-0 group-hover:text-rose-400 transition-colors" />
          </div>

          <div className="bg-white p-5 rounded-xl shadow-sm border border-slate-200 flex items-center gap-4">
            <div className="p-3 bg-emerald-50 text-emerald-600 rounded-xl shrink-0"><DollarSign className="w-5 h-5" /></div>
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-500">Valeur estimée</p>
              <p className="text-2xl font-black text-slate-800">{s.totalValue.toFixed(0)} €</p>
            </div>
          </div>

          <div onClick={() => onChangeView('machines')}
            className="bg-white p-5 rounded-xl shadow-sm border border-slate-200 flex items-center gap-4 cursor-pointer hover:shadow-md hover:border-blue-200 transition-all group">
            <div className={`p-3 rounded-xl shrink-0 ${s.machinesDown > 0 ? 'bg-orange-50 text-orange-500' : 'bg-blue-50 text-blue-600'}`}>
              <Cpu className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-500">Parc machines</p>
              <p className="text-2xl font-black text-slate-800">{s.totalMachines}</p>
              <p className={`text-[10px] font-medium ${s.machinesDown > 0 ? 'text-orange-500' : 'text-slate-400'}`}>
                {s.machinesDown > 0 ? `${s.machinesDown} indisponible${s.machinesDown > 1 ? 's' : ''}` : 'Toutes opérationnelles'}
              </p>
            </div>
            <ArrowRight className="w-4 h-4 text-slate-200 ml-auto shrink-0 group-hover:text-blue-400 transition-colors" />
          </div>
        </div>
      </div>

      {/* ── Ligne 2 : Activité en cours ───────────────────────────────── */}
      <div>
        <p className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 mb-3">Activité en cours</p>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">

          <div onClick={() => onChangeView('loans')}
            className={`bg-white p-5 rounded-xl shadow-sm border flex items-center justify-between gap-4 cursor-pointer hover:shadow-md transition-all group ${s.overdueLoans > 0 ? 'border-amber-200 bg-amber-50/20' : 'border-slate-200'}`}>
            <div className="flex items-center gap-3">
              <div className={`p-3 rounded-xl shrink-0 ${s.overdueLoans > 0 ? 'bg-amber-100 text-amber-600' : 'bg-slate-100 text-slate-500'}`}>
                <BookOpen className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500">Prêts & Emprunts</p>
                <p className="text-xl font-black text-slate-800">{s.activeLoans} actif{s.activeLoans !== 1 ? 's' : ''}</p>
                {s.overdueLoans > 0 && (
                  <p className="text-xs font-bold text-amber-600 flex items-center gap-1">
                    <Clock className="w-3 h-3" /> {s.overdueLoans} en retard
                  </p>
                )}
              </div>
            </div>
            <ArrowRight className="w-4 h-4 text-slate-200 shrink-0 group-hover:text-amber-400 transition-colors" />
          </div>

          <div onClick={() => onChangeView('reservations')}
            className="bg-white p-5 rounded-xl shadow-sm border border-slate-200 flex items-center justify-between gap-4 cursor-pointer hover:shadow-md transition-all group">
            <div className="flex items-center gap-3">
              <div className="p-3 rounded-xl bg-violet-100 text-violet-600 shrink-0"><CalendarClock className="w-5 h-5" /></div>
              <div>
                <p className="text-xs font-medium text-slate-500">Activité machines</p>
                <p className="text-xl font-black text-slate-800">{s.upcomingReservations} réservation{s.upcomingReservations > 1 ? 's' : ''} à venir</p>
              </div>
            </div>
            <ArrowRight className="w-4 h-4 text-slate-200 shrink-0 group-hover:text-violet-400 transition-colors" />
          </div>

          <div onClick={() => onChangeView('maintenance')}
            className={`bg-white p-5 rounded-xl shadow-sm border flex items-center justify-between gap-4 cursor-pointer hover:shadow-md transition-all group ${s.openTickets > 0 ? 'border-orange-200' : 'border-slate-200'}`}>
            <div className="flex items-center gap-3">
              <div className={`p-3 rounded-xl shrink-0 ${s.openTickets > 0 ? 'bg-orange-100 text-orange-600' : 'bg-slate-100 text-slate-500'}`}>
                <Wrench className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500">Maintenance</p>
                <p className="text-xl font-black text-slate-800">{s.openTickets} ticket{s.openTickets !== 1 ? 's' : ''}</p>
                {s.machinesDown > 0 && (
                  <p className="text-xs font-bold text-orange-600">
                    {s.machinesDown} machine{s.machinesDown !== 1 ? 's' : ''} indisponible{s.machinesDown !== 1 ? 's' : ''}
                  </p>
                )}
              </div>
            </div>
            <ArrowRight className="w-4 h-4 text-slate-200 shrink-0 group-hover:text-orange-400 transition-colors" />
          </div>
        </div>
      </div>

      {/* ── Ligne 3 : Camembert + Alertes ─────────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">

        {/* Camembert avec toggle */}
        <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
          <div className="flex justify-between items-center mb-4">
            <h3 className="text-base font-bold text-slate-800">Répartition par catégorie</h3>
            <div className="flex rounded-lg border border-slate-200 overflow-hidden text-xs">
              <button onClick={() => setPieMode('refs')}
                className={`px-3 py-1.5 font-semibold transition-colors ${pieMode === 'refs' ? 'bg-indigo-600 text-white' : 'bg-white text-slate-500 hover:bg-slate-50'}`}>
                Références
              </button>
              <button onClick={() => setPieMode('qty')}
                className={`px-3 py-1.5 font-semibold transition-colors ${pieMode === 'qty' ? 'bg-indigo-600 text-white' : 'bg-white text-slate-500 hover:bg-slate-50'}`}>
                Quantités
              </button>
            </div>
          </div>
          {categoryData.length > 0 ? (
            <>
              <div className="h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={categoryData} cx="50%" cy="50%" innerRadius={50} outerRadius={70} paddingAngle={4} dataKey="value">
                      {categoryData.map((entry, i) => <Cell key={i} fill={entry.fill} />)}
                    </Pie>
                    <Tooltip formatter={(val, name) => [
                      `${val} ${pieMode === 'refs' ? 'référence(s)' : 'unité(s)'}`, name
                    ]} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="grid grid-cols-2 gap-1.5 mt-2">
                {categoryData.map((entry, i) => (
                  <div key={i} className="flex items-center gap-2 text-xs text-slate-600">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: entry.fill }} />
                    <span className="truncate">{entry.name}</span>
                    <span className="text-slate-400 ml-auto font-mono font-bold">{entry.value}</span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="h-48 flex items-center justify-center text-slate-300 text-sm">Aucun article enregistré</div>
          )}
        </div>

        {/* Alertes de stock */}
        <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
          <div className="flex justify-between items-center mb-4">
            <h3 className="text-base font-bold text-slate-800">Alertes de stock</h3>
            {s.lowStock > 0 && (
              <button onClick={() => onChangeView('orders')}
                className="text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1 transition-colors">
                Bon de commande <ArrowRight className="w-3 h-3" />
              </button>
            )}
          </div>
          {lowStockItems.length > 0 ? (
            <div className="space-y-2">
              {lowStockItems.map(item => {
                const isOut = item.quantity === 0;
                return (
                  <div key={item.id}
                    className={`flex items-center justify-between p-3 rounded-lg border ${isOut ? 'bg-rose-50 border-rose-100' : 'bg-amber-50 border-amber-100'}`}>
                    <div className="flex items-center gap-2 min-w-0">
                      <AlertTriangle className={`w-3.5 h-3.5 shrink-0 ${isOut ? 'text-rose-500' : 'text-amber-500'}`} />
                      <div className="min-w-0">
                        <p className="font-semibold text-sm text-slate-800 truncate">{item.name}</p>
                        <p className="text-xs text-slate-400">{item.category}</p>
                      </div>
                    </div>
                    <div className="text-right shrink-0 ml-2">
                      <p className={`text-sm font-black ${isOut ? 'text-rose-600' : 'text-amber-600'}`}>{item.quantity}</p>
                      <p className="text-xs text-slate-400">/ {item.minQuantity}</p>
                    </div>
                  </div>
                );
              })}
              {s.lowStock > 6 && (
                <p className="text-xs text-center text-slate-400 pt-1">+{s.lowStock - 6} autres articles...</p>
              )}
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center text-slate-300 py-10">
              <CheckCircle className="w-12 h-12 mb-2 opacity-30" />
              <p className="text-sm">Tous les stocks sont bons !</p>
            </div>
          )}
        </div>
      </div>

      {/* ── Ligne 4 : Valeur par catégorie + Activité 7 jours ──────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">

        {/* Barres horizontales : valeur € par catégorie */}
        <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
          <h3 className="text-base font-bold text-slate-800 mb-4 flex items-center gap-2">
            <DollarSign className="w-4 h-4 text-emerald-500" />
            Valeur du stock par catégorie
          </h3>
          {valueData.length > 0 ? (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={valueData} layout="vertical" margin={{ left: 8, right: 24, top: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#f1f5f9" />
                  <XAxis
                    type="number"
                    tick={{ fontSize: 10, fill: '#94a3b8' }}
                    tickFormatter={v => v >= 1000 ? `${(v / 1000).toFixed(1)}k€` : `${v}€`}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={76}
                    tick={{ fontSize: 10, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    formatter={(val: number) => [`${val.toFixed(2)} €`, 'Valeur']}
                    contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e2e8f0' }}
                  />
                  <Bar dataKey="Valeur" radius={[0, 4, 4, 0]}>
                    {valueData.map((entry, i) => (
                      <Cell key={i} fill={entry.fill} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-52 flex items-center justify-center text-slate-300 text-sm">
              Aucun prix renseigné dans l'inventaire
            </div>
          )}
        </div>

        {/* Barres groupées : ajouts/retraits 7 derniers jours */}
        <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
          <h3 className="text-base font-bold text-slate-800 mb-4 flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-indigo-500" />
            Activité stock — 7 derniers jours
          </h3>
          {activityData.some(d => d.Ajouts > 0 || d.Retraits > 0) ? (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={activityData} margin={{ left: -10, right: 8, top: 4, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                  <XAxis
                    dataKey="day"
                    tick={{ fontSize: 10, fill: '#94a3b8' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 10, fill: '#94a3b8' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e2e8f0' }}
                  />
                  <Legend
                    iconType="circle"
                    iconSize={8}
                    wrapperStyle={{ fontSize: 11 }}
                  />
                  {/* Couleurs sémantiques (entrée/sortie), pas catégorielles :
                      elles suivent emerald-500 / rose-600 du reste de l'interface. */}
                  <Bar dataKey="Ajouts"   fill="#10b981" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="Retraits" fill="#DC2626" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-52 flex flex-col items-center justify-center text-slate-300">
              <TrendingUp className="w-10 h-10 mb-2 opacity-20" />
              <p className="text-sm">Aucun mouvement de stock ces 7 derniers jours</p>
            </div>
          )}
        </div>
      </div>

      {/* ── Ligne 5 : Prêts en retard (conditionnel) ──────────────────── */}
      {overdueDisplay.length > 0 && (
        <div className="bg-amber-50 rounded-xl border border-amber-200 p-5">
          <div className="flex justify-between items-center mb-3">
            <h3 className="text-sm font-bold text-amber-800 flex items-center gap-2">
              <Clock className="w-4 h-4" /> Prêts en retard
            </h3>
            <button onClick={() => onChangeView('loans')}
              className="text-xs font-bold text-amber-700 hover:text-amber-900 flex items-center gap-1">
              Gérer <ArrowRight className="w-3 h-3" />
            </button>
          </div>
          <div className="space-y-2">
            {overdueDisplay.map(l => (
              <div key={l.id}
                className="flex flex-wrap justify-between items-center gap-2 text-sm bg-white/70 rounded-lg px-3 py-2 border border-amber-100">
                <span className="font-semibold text-slate-800">{l.itemName}</span>
                <span className="text-slate-500 text-xs">{l.borrowerName} ({l.borrowerClass})</span>
                <span className="text-xs font-bold text-rose-600">
                  Prévu le {new Date(l.expectedReturn + 'T00:00:00').toLocaleDateString('fr-FR')}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default Dashboard;
