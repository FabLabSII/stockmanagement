
import React, { useState, useMemo } from 'react';
import { InventoryItem, Category, StockStatus, TeamMember } from '../types';
import { Search, Filter, Plus, Minus, AlertTriangle, CheckCircle, PackageX, History, Trash2, Lock, Pencil, Download, QrCode, Printer, PackageOpen, ArrowUpDown, ArrowUp, ArrowDown, Scale } from 'lucide-react';
import { printTable } from '../services/printService';
import { getOpenedCount, needsOrder, needsRecount, daysUntilStockout, consumedInWindow, isDormant, lastMovementDate, daysSince, CONSUMPTION_WINDOW_DAYS, equivalentUnits, LOW_LEVEL_PCT,
  expiryStatus, daysUntilExpiry, openedSinceDays, openedTooLong, hasConservationAlert,
  getStockStatus, matchesStatusFilter, sortItems, StatusFilter, SortKey } from '../services/stockUtils';
import OrderPanel from './OrderPanel';
import WeighSpoolsModal from './WeighSpoolsModal';
import { isFilamentItem } from '../services/filamentStock';
import StockCountPanel from './StockCountPanel';
import ProjectConsumptionPanel from './ProjectConsumptionPanel';

interface InventoryListProps {
  items: InventoryItem[];
  onUpdateQuantity: (id: string, delta: number, project?: string, opened?: boolean) => void;
  onDeleteItem: (id: string) => void;
  onViewHistory: (item: InventoryItem) => void;
  onEditItem?: (item: InventoryItem) => void;
  onShowQR?: (item: InventoryItem) => void;
  onOpenUnit?: (id: string) => void;
  onApplyCounts?: (counts: Record<string, number>) => void;
  onSetOpenedLevel?: (id: string, pct: number) => void;
  /** Étalonnage par pesée des bobines entamées (filament) : article mis à jour */
  onCalibrateItem?: (updated: InventoryItem) => void;
  /** Journal du stock (affiché dans un onglet dédié, seulement s'il est fourni) */
  journal?: React.ReactNode;
  currentUser: TeamMember;
}

const InventoryList: React.FC<InventoryListProps> = ({ items, onUpdateQuantity, onDeleteItem, onViewHistory, onEditItem, onShowQR, onOpenUnit, onApplyCounts, onSetOpenedLevel, onCalibrateItem, journal, currentUser }) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<Category | 'All'>('All');
  const [pendingUpdate, setPendingUpdate] = useState<{ itemId: string; delta: number; opened: boolean } | null>(null);
  const [pendingProject, setPendingProject] = useState('');
  const [weighItem, setWeighItem] = useState<InventoryItem | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' } | null>(null);
  const [stateTab, setStateTab] = useState<'sealed' | 'opened' | 'order' | 'count' | 'projects' | 'journal'>('sealed');

  const filteredItems = useMemo(() => {
    const filtered = items.filter(item => {
      const searchLower = searchTerm.toLowerCase();
      const matchesSearch = item.name.toLowerCase().includes(searchLower) ||
                            item.description.toLowerCase().includes(searchLower) ||
                            (item.brand || '').toLowerCase().includes(searchLower) ||
                            (item.color || '').toLowerCase().includes(searchLower) ||
                            (item.reference || '').toLowerCase().includes(searchLower);
      const matchesCategory = selectedCategory === 'All' || item.category === selectedCategory;
      return matchesSearch && matchesCategory && matchesStatusFilter(item, statusFilter);
    });
    return sort ? sortItems(filtered, sort.key, sort.dir) : filtered;
  }, [items, searchTerm, selectedCategory, statusFilter, sort]);

  // Clic sur un en-tête : tri croissant, puis décroissant, puis ordre d'origine
  const toggleSort = (key: SortKey) => setSort(s =>
    s?.key !== key ? { key, dir: 'asc' } : s.dir === 'asc' ? { key, dir: 'desc' } : null);

  const sortHeader = (k: SortKey, label: string, className = '') => (
    <th className={`px-6 py-4 ${className}`} aria-sort={sort?.key === k ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button onClick={() => toggleSort(k)} className="inline-flex items-center gap-1 hover:text-indigo-600 transition-colors">
        {label}
        {sort?.key !== k ? <ArrowUpDown className="w-3 h-3 opacity-30" />
          : sort.dir === 'asc' ? <ArrowUp className="w-3 h-3 text-indigo-600" /> : <ArrowDown className="w-3 h-3 text-indigo-600" />}
      </button>
    </th>
  );

  // Une ligne par état : non entamés, puis entamés (si l'article en a)
  const rows = useMemo(() => filteredItems.flatMap(item => {
    const opened = getOpenedCount(item);
    const sealed = item.quantity - opened;
    const result: { item: InventoryItem; opened: boolean; count: number }[] = [];
    if (sealed > 0 || opened === 0) result.push({ item, opened: false, count: sealed });
    if (opened > 0) result.push({ item, opened: true, count: opened });
    return result;
  }), [filteredItems]);

  const sealedRows = rows.filter(r => !r.opened);
  const openedRows = rows.filter(r => r.opened);
  const visibleRows = stateTab === 'opened' ? openedRows : sealedRows;

  const getStatus = getStockStatus;


  const getStatusColor = (status: StockStatus) => {
    switch (status) {
      case StockStatus.IN_STOCK: return 'bg-emerald-100 text-emerald-800 border-emerald-200';
      case StockStatus.LOW_STOCK: return 'bg-amber-100 text-amber-800 border-amber-200';
      case StockStatus.OUT_OF_STOCK: return 'bg-rose-100 text-rose-800 border-rose-200';
      default: return 'bg-gray-100 text-gray-800';
    }
  };

  const getStatusIcon = (status: StockStatus) => {
    switch (status) {
      case StockStatus.IN_STOCK: return <CheckCircle className="w-4 h-4 mr-1" />;
      case StockStatus.LOW_STOCK: return <AlertTriangle className="w-4 h-4 mr-1" />;
      case StockStatus.OUT_OF_STOCK: return <PackageX className="w-4 h-4 mr-1" />;
      default: return null;
    }
  };

  const confirmUpdate = () => {
    if (!pendingUpdate) return;
    onUpdateQuantity(pendingUpdate.itemId, pendingUpdate.delta, pendingProject.trim() || undefined, pendingUpdate.opened);
    setPendingUpdate(null);
    setPendingProject('');
  };

  const handlePrint = () => {
    printTable(
      'Inventaire FabLab',
      ['Nom', 'Catégorie', 'Description', 'Marque', 'Variante', 'Référence', 'Quantité', 'Entamés', 'Non entamés', 'Seuil min', 'Prix (€)', 'Valeur (€)', 'Emplacement'],
      filteredItems.map(i => [
        i.name, i.category, i.description,
        i.brand || '', i.color || '', i.reference || '',
        i.quantity,
        i.openedQuantity !== undefined ? i.openedQuantity : '',
        i.openedQuantity !== undefined ? i.quantity - i.openedQuantity : '',
        i.minQuantity,
        (i.pricePerUnit ?? 0).toFixed(2),
        (i.quantity * (i.pricePerUnit || 0)).toFixed(2),
        i.location,
      ]),
      selectedCategory !== 'All' ? selectedCategory : searchTerm ? `Filtre : "${searchTerm}"` : ''
    );
  };

  return (
    <div className="bg-white rounded-xl shadow-sm border border-slate-200 flex flex-col h-full">
      {/* Header & Filters */}
      <div className="p-6 border-b border-slate-100">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-slate-800">Inventaire</h2>
            <p className="text-sm text-slate-500 mt-0.5">
              {filteredItems.length} article{filteredItems.length > 1 ? 's' : ''}
              {' · '}
              {filteredItems.reduce((s, i) => s + i.quantity, 0)} unité{filteredItems.reduce((s, i) => s + i.quantity, 0) > 1 ? 's' : ''} en stock
              {(() => {
                const n = filteredItems.reduce((s, i) => s + getOpenedCount(i), 0);
                return n > 0 ? <span className="text-amber-500"> · {n} entamée{n > 1 ? 's' : ''}</span> : null;
              })()}
              {(() => {
                const c = filteredItems.filter(i => hasConservationAlert(i)).length;
                return c > 0 ? <span className="text-rose-500" title="Périmés, bientôt périmés ou ouverts depuis trop longtemps"> · {c} alerte{c > 1 ? 's' : ''} conservation</span> : null;
              })()}
              {(() => {
                const d = filteredItems.filter(i => isDormant(i)).length;
                return d > 0 ? <span title="Aucun mouvement depuis 6 mois"> · {d} dormant{d > 1 ? 's' : ''}</span> : null;
              })()}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            {/* CSV */}
            <button
              onClick={() => {
                const rows = [
                  ['Nom', 'Catégorie', 'Description', 'Marque', 'Variante', 'Référence', 'Quantité', 'Entamés', 'Non entamés', 'Seuil min', 'Prix unitaire (€)', 'Valeur (€)', 'Emplacement', 'Dernière MAJ'],
                  ...filteredItems.map(i => [
                    i.name, i.category, i.description,
                    i.brand || '', i.color || '', i.reference || '',
                    String(i.quantity),
                    i.openedQuantity !== undefined ? String(i.openedQuantity) : '',
                    i.openedQuantity !== undefined ? String(i.quantity - i.openedQuantity) : '',
                    String(i.minQuantity),
                    (i.pricePerUnit ?? 0).toFixed(2),
                    ((i.quantity) * (i.pricePerUnit || 0)).toFixed(2),
                    i.location, i.lastUpdated
                  ])
                ];
                const csv = rows.map(r => r.join(';')).join('\n');
                const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `inventaire_${new Date().toISOString().split('T')[0]}.csv`;
                a.click();
                URL.revokeObjectURL(url);
              }}
              className="flex items-center gap-2 px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-600 hover:bg-slate-50 transition-colors"
              title="Exporter en CSV"
            >
              <Download className="w-4 h-4" /> CSV
            </button>

            {/* PDF */}
            <button
              onClick={handlePrint}
              className="flex items-center gap-2 px-3 py-2 border border-slate-300 rounded-lg text-sm text-slate-600 hover:bg-slate-50 transition-colors"
              title="Imprimer / Exporter en PDF"
            >
              <Printer className="w-4 h-4" /> PDF
            </button>

            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
              <input
                type="text"
                placeholder="Rechercher..."
                className="pl-10 pr-4 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 w-full sm:w-64"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
            </div>

            <div className="relative">
              <Filter className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
              <select
                className="pl-10 pr-8 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 appearance-none bg-white w-full sm:w-48"
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value as Category | 'All')}
              >
                <option value="All">Toutes catégories</option>
                {Object.values(Category).map(cat => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
            </div>

            <div className="relative">
              <Filter className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
              <select
                aria-label="Filtrer par statut"
                className="pl-10 pr-8 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 appearance-none bg-white w-full sm:w-44"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
              >
                <option value="all">Tous statuts</option>
                <option value={StockStatus.IN_STOCK}>{StockStatus.IN_STOCK}</option>
                <option value={StockStatus.LOW_STOCK}>{StockStatus.LOW_STOCK}</option>
                <option value={StockStatus.OUT_OF_STOCK}>{StockStatus.OUT_OF_STOCK}</option>
                <option value="conservation">Alertes conservation</option>
                <option value="dormant">Dormants</option>
              </select>
            </div>
          </div>
        </div>
      </div>

      {/* Sous-onglets : non entamés / entamés */}
      <div className="flex gap-1 px-6 border-b border-slate-100 overflow-x-auto">
        {([
          { key: 'sealed', label: 'Non entamés', count: sealedRows.length, active: 'border-indigo-500 text-indigo-600', badge: 'bg-indigo-50 text-indigo-600' },
          { key: 'opened', label: 'Entamés', count: openedRows.length, active: 'border-amber-500 text-amber-600', badge: 'bg-amber-100 text-amber-700' },
          { key: 'order', label: 'À commander', count: filteredItems.filter(needsOrder).length, active: 'border-rose-500 text-rose-600', badge: 'bg-rose-100 text-rose-700' },
          ...(currentUser.canManageStock && onApplyCounts
            ? [{ key: 'count', label: 'Comptage', count: filteredItems.filter(i => needsRecount(i)).length, active: 'border-blue-500 text-blue-600', badge: 'bg-blue-100 text-blue-700' }] as const
            : []),
          { key: 'projects', label: 'Par projet', count: null, active: 'border-violet-500 text-violet-600', badge: '' },
          ...(journal ? [{ key: 'journal', label: 'Journal', count: null, active: 'border-slate-700 text-slate-800', badge: '' }] as const : []),
        ] as const).map(tab => (
          <button
            key={tab.key}
            onClick={() => setStateTab(tab.key)}
            className={`flex items-center gap-2 px-4 py-3 -mb-px border-b-2 text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${stateTab === tab.key ? tab.active : 'border-transparent text-slate-500 hover:text-slate-700'}`}
          >
            {tab.label}
            {tab.count !== null && <span className={`px-1.5 py-0.5 rounded-full text-xs ${stateTab === tab.key ? tab.badge : 'bg-slate-100 text-slate-500'}`}>{tab.count}</span>}
          </button>
        ))}
      </div>

      {stateTab === 'journal' && journal ? (
        journal
      ) : stateTab === 'projects' ? (
        <div className="flex-1 min-h-0">
          <ProjectConsumptionPanel items={filteredItems} />
        </div>
      ) : stateTab === 'count' && onApplyCounts ? (
        <div className="flex-1 min-h-0">
          <StockCountPanel items={filteredItems} onApplyCounts={onApplyCounts} />
        </div>
      ) : stateTab === 'order' ? (
        <div className="overflow-auto flex-1 p-6 bg-slate-50/50">
          <OrderPanel items={filteredItems} embedded />
        </div>
      ) : (
      <div className="overflow-auto flex-1">
        <table className="w-full text-left text-sm text-slate-600">
          <thead className="bg-slate-50 text-slate-700 font-semibold sticky top-0 z-10">
            <tr>
              {sortHeader('name', 'Nom')}
              {sortHeader('category', 'Catégorie')}
              {sortHeader('location', 'Emplacement')}
              {sortHeader('quantity', 'Quantité', 'text-center')}
              <th className="px-6 py-4">Statut</th>
              <th className="px-6 py-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {visibleRows.length > 0 ? (
              visibleRows.map(({ item, opened, count }) => {
                const status = getStatus(item);
                const canManage = currentUser.canManageStock;
                const sealedCount = item.quantity - getOpenedCount(item);
                const stockout = daysUntilStockout(item);
                const consumed = consumedInWindow(item);
                const dormant = isDormant(item);
                const expiry = expiryStatus(item);
                const expiryDays = daysUntilExpiry(item);
                const openDays = opened ? openedSinceDays(item) : null;

                return (
                  <tr key={`${item.id}-${opened ? 'opened' : 'sealed'}`} className={`transition-colors group ${opened ? 'bg-amber-50/40 hover:bg-amber-50' : 'hover:bg-slate-50'}`}>
                    <td
                      className={`px-6 py-4 ${canManage ? 'cursor-pointer' : ''}`}
                      onClick={() => canManage && onEditItem && onEditItem(item)}
                      title={canManage ? "Cliquer pour modifier" : ""}
                    >
                      <div className="font-medium text-slate-900 flex items-center gap-2 group-hover:text-indigo-600 transition-colors">
                        {item.name}
                        {opened && (
                          <span className="px-1.5 py-0.5 bg-amber-100 text-amber-700 text-xs rounded-full border border-amber-200">
                            Entamé
                          </span>
                        )}
                        {opened && item.openedLevel !== undefined && item.openedLevel <= LOW_LEVEL_PCT && (
                          <span className="px-1.5 py-0.5 bg-rose-50 text-rose-600 text-xs rounded-full border border-rose-200">
                            Presque vide
                          </span>
                        )}
                        {expiry && (
                          <span
                            className={`px-1.5 py-0.5 text-xs rounded-full border ${expiry === 'expired' ? 'bg-rose-50 text-rose-600 border-rose-200' : 'bg-amber-50 text-amber-700 border-amber-200'}`}
                            title={`Date de péremption : ${new Date(item.expiryDate + 'T00:00:00').toLocaleDateString('fr-FR')}`}
                          >
                            {expiry === 'expired' ? 'Périmé' : expiryDays === 0 ? "Périme aujourd'hui" : `Périme dans ${expiryDays} j`}
                          </span>
                        )}
                        {openDays !== null && (
                          <span
                            className={`px-1.5 py-0.5 text-xs rounded-full border ${openedTooLong(item) ? 'bg-rose-50 text-rose-600 border-rose-200' : 'bg-slate-50 text-slate-500 border-slate-200'}`}
                            title={item.maxOpenDays !== undefined ? `À utiliser dans les ${item.maxOpenDays} jours après ouverture` : undefined}
                          >
                            Ouvert depuis {openDays} j{openedTooLong(item) ? ` (max ${item.maxOpenDays})` : ''}
                          </span>
                        )}
                        {dormant && (
                          <span
                            className="px-1.5 py-0.5 bg-slate-100 text-slate-500 text-xs rounded-full border border-slate-200"
                            title={`Aucun mouvement depuis ${daysSince(lastMovementDate(item)!)} jours`}
                          >
                            Dormant
                          </span>
                        )}
                        {canManage && <Pencil className="w-3 h-3 opacity-0 group-hover:opacity-50" />}
                      </div>
                      <div className="text-xs text-slate-500 truncate max-w-[200px]">{item.description}</div>
                      {(item.brand || item.color || item.reference) && (
                        <div className="flex flex-wrap gap-1 mt-1">
                          {item.brand && <span className="px-1.5 py-0.5 bg-indigo-50 text-indigo-600 text-[10px] rounded border border-indigo-100 font-medium">{item.brand}</span>}
                          {item.color && <span className="px-1.5 py-0.5 bg-violet-50 text-violet-600 text-[10px] rounded border border-violet-100 font-medium">{item.color}</span>}
                          {item.reference && <span className="px-1.5 py-0.5 bg-slate-100 text-slate-500 text-[10px] rounded border border-slate-200 font-mono">{item.reference}</span>}
                        </div>
                      )}
                    </td>
                    <td className="px-6 py-4">
                      <span className="px-2 py-1 bg-slate-100 rounded-full text-xs font-medium text-slate-600 border border-slate-200">
                        {item.category}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-slate-500">
                      {item.location}
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center justify-center gap-3">
                        <button
                          onClick={(e) => { e.stopPropagation(); if (canManage && count > 0) setPendingUpdate({ itemId: item.id, delta: -1, opened }); }}
                          disabled={count <= 0 || !canManage}
                          className={`p-1 rounded-md transition-colors ${canManage ? 'hover:bg-slate-200 text-slate-500' : 'opacity-20 cursor-not-allowed text-slate-300'}`}
                          title={!canManage ? "Permissions insuffisantes" : opened ? "Retirer 1 entamé" : "Retirer 1"}
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <div className="text-center min-w-[2rem]">
                          <span className={`font-mono font-medium ${opened ? 'text-amber-600' : ''}`}>{count}</span>
                          {opened ? (
                            <div className="mt-1 flex items-center justify-center gap-1 whitespace-nowrap" onClick={e => e.stopPropagation()}>
                              <div
                                className="w-10 h-1.5 bg-slate-200 rounded-full overflow-hidden"
                                title={item.openedLevel !== undefined ? `≈ ${equivalentUnits(item).toFixed(1)} unités équivalentes en stock` : 'Niveau non renseigné'}
                              >
                                <div
                                  className={`h-full ${(item.openedLevel ?? 100) <= LOW_LEVEL_PCT ? 'bg-rose-500' : 'bg-amber-500'}`}
                                  style={{ width: `${item.openedLevel ?? 0}%` }}
                                />
                              </div>
                              {canManage && onSetOpenedLevel ? (
                                <select
                                  aria-label={`Niveau restant de ${item.name}`}
                                  className="text-[10px] bg-transparent text-slate-500 border-none p-0 cursor-pointer focus:ring-0"
                                  value={item.openedLevel ?? ''}
                                  onChange={e => e.target.value !== '' && onSetOpenedLevel(item.id, parseInt(e.target.value))}
                                >
                                  {item.openedLevel === undefined && <option value="">? %</option>}
                                  {[100, 90, 80, 70, 60, 50, 40, 30, 20, 10, 0].map(p => <option key={p} value={p}>{p} %</option>)}
                                  {item.openedLevel !== undefined && item.openedLevel % 10 !== 0 && <option value={item.openedLevel}>{item.openedLevel} %</option>}
                                </select>
                              ) : (
                                <span className="text-[10px] text-slate-500">{item.openedLevel !== undefined ? `${item.openedLevel} %` : '? %'}</span>
                              )}
                              {item.openedRemainingG != null && isFilamentItem(item) && (
                                <span className="text-[10px] text-slate-500 tabular-nums" title="Grammes de filament restants (pesée ou déductions)">· {Math.round(item.openedRemainingG)} g</span>
                              )}
                            </div>
                          ) : count !== item.quantity && (
                            <div className="text-[10px] mt-0.5 leading-tight whitespace-nowrap text-slate-400">sur {item.quantity}</div>
                          )}
                        </div>
                        <button
                          onClick={(e) => { e.stopPropagation(); if (canManage) setPendingUpdate({ itemId: item.id, delta: 1, opened }); }}
                          disabled={!canManage}
                          className={`p-1 rounded-md transition-colors ${canManage ? 'hover:bg-slate-200 text-slate-500' : 'opacity-20 cursor-not-allowed text-slate-300'}`}
                          title={!canManage ? "Permissions insuffisantes" : opened ? "Ajouter 1 entamé" : "Ajouter 1"}
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border ${getStatusColor(status)}`}>
                        {getStatusIcon(status)}
                        {status}
                      </span>
                      {stockout !== null && item.quantity > 0 && (
                        <div
                          className={`text-[11px] mt-1 whitespace-nowrap ${stockout <= Math.max(14, item.leadTimeDays ?? 0) ? 'text-amber-600 font-medium' : 'text-slate-400'}`}
                          title={`${consumed} unité${consumed > 1 ? 's' : ''} sortie${consumed > 1 ? 's' : ''} sur ${CONSUMPTION_WINDOW_DAYS} jours`}
                        >
                          ≈ {stockout} j avant rupture
                        </div>
                      )}
                    </td>
                    <td className="px-6 py-4 text-right">
                       <div className="flex items-center justify-end gap-2">
                         {opened && canManage && onCalibrateItem && isFilamentItem(item) && (
                           <button
                             onClick={(e) => { e.stopPropagation(); setWeighItem(item); }}
                             className="p-1.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors"
                             title="Peser les bobines entamées (étalonnage du niveau)"
                             aria-label={`Peser les bobines entamées de ${item.name}`}
                           >
                             <Scale className="w-4 h-4" />
                           </button>
                         )}
                         {!opened && canManage && sealedCount > 0 && (
                           <button
                             onClick={(e) => { e.stopPropagation(); onOpenUnit?.(item.id); }}
                             className="p-1.5 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded-lg transition-colors"
                             title="Entamer une unité"
                           >
                             <PackageOpen className="w-4 h-4" />
                           </button>
                         )}
                         <button
                           onClick={(e) => { e.stopPropagation(); onViewHistory(item); }}
                           className="p-1.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors"
                           title="Historique des mouvements"
                         >
                           <History className="w-4 h-4" />
                         </button>
                         <button
                           onClick={(e) => { e.stopPropagation(); onShowQR?.(item); }}
                           className="p-1.5 text-slate-400 hover:text-violet-600 hover:bg-violet-50 rounded-lg transition-colors"
                           title="Afficher le QR code"
                         >
                           <QrCode className="w-4 h-4" />
                         </button>

                         {canManage ? (
                           <>
                            <button
                                onClick={(e) => { e.stopPropagation(); onEditItem && onEditItem(item); }}
                                className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                                title="Modifier l'article"
                            >
                                <Pencil className="w-4 h-4" />
                            </button>
                             <button
                                onClick={(e) => { e.stopPropagation(); onDeleteItem(item.id); }}
                                className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                                title="Supprimer l'article"
                             >
                                <Trash2 className="w-4 h-4" />
                             </button>
                           </>
                         ) : (
                           <button
                             className="p-1.5 text-slate-200 cursor-not-allowed"
                             title="Lecture seule"
                           >
                             <Lock className="w-4 h-4" />
                           </button>
                         )}
                       </div>
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan={6} className="px-6 py-12 text-center text-slate-400">
                  {stateTab === 'opened' ? 'Aucun article entamé.' : 'Aucun élément trouvé.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      )}

      {/* Modal projet */}
      {pendingUpdate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm"
          onClick={() => { setPendingUpdate(null); setPendingProject(''); }}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl p-6 w-full max-w-sm mx-4 animate-in zoom-in-95 duration-150"
            onClick={e => e.stopPropagation()}
          >
            <h3 className="font-bold text-slate-800 text-base mb-1">
              {pendingUpdate.delta > 0 ? 'Ajout au stock' : 'Retrait du stock'}
              {pendingUpdate.opened && <span className="ml-2 px-1.5 py-0.5 bg-amber-100 text-amber-700 text-xs rounded-full border border-amber-200 align-middle">Entamé</span>}
            </h3>
            <p className="text-xs text-slate-400 mb-4">
              {items.find(i => i.id === pendingUpdate.itemId)?.name}
            </p>
            <div className="space-y-1">
              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                Projet / Motif (optionnel)
              </label>
              <input
                autoFocus
                type="text"
                placeholder="Ex: Projet robotique, Classe 1ère STI2D..."
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-indigo-400 focus:border-indigo-400 outline-none"
                value={pendingProject}
                onChange={e => setPendingProject(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') confirmUpdate();
                  if (e.key === 'Escape') { setPendingUpdate(null); setPendingProject(''); }
                }}
              />
            </div>
            <div className="flex gap-2 mt-5">
              <button
                onClick={() => { setPendingUpdate(null); setPendingProject(''); }}
                className="flex-1 py-2 text-slate-500 hover:bg-slate-100 rounded-xl text-sm font-medium transition-colors"
              >
                Annuler
              </button>
              <button
                onClick={confirmUpdate}
                className="flex-1 py-2 bg-slate-900 text-white rounded-xl text-sm font-bold hover:bg-slate-800 transition-colors"
              >
                Confirmer
              </button>
            </div>
          </div>
        </div>
      )}
      {weighItem && onCalibrateItem && (
        <WeighSpoolsModal item={weighItem} user={currentUser.name}
          onSave={updated => { onCalibrateItem(updated); setWeighItem(null); }} onClose={() => setWeighItem(null)} />
      )}
    </div>
  );
};

export default InventoryList;
