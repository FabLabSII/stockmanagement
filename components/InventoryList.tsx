
import React, { useState, useMemo } from 'react';
import { InventoryItem, Category, StockStatus, TeamMember } from '../types';
import { Search, Filter, Plus, Minus, AlertTriangle, CheckCircle, PackageX, History, Trash2, Lock, Pencil, Download, QrCode, Printer, PackageOpen } from 'lucide-react';
import { printTable } from '../services/printService';

interface InventoryListProps {
  items: InventoryItem[];
  onUpdateQuantity: (id: string, delta: number, project?: string, opened?: boolean) => void;
  onDeleteItem: (id: string) => void;
  onViewHistory: (item: InventoryItem) => void;
  onEditItem?: (item: InventoryItem) => void;
  onShowQR?: (item: InventoryItem) => void;
  onOpenUnit?: (id: string) => void;
  currentUser: TeamMember;
}

const InventoryList: React.FC<InventoryListProps> = ({ items, onUpdateQuantity, onDeleteItem, onViewHistory, onEditItem, onShowQR, onOpenUnit, currentUser }) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<Category | 'All'>('All');
  const [pendingUpdate, setPendingUpdate] = useState<{ itemId: string; delta: number; opened: boolean } | null>(null);
  const [pendingProject, setPendingProject] = useState('');
  const [stateTab, setStateTab] = useState<'sealed' | 'opened'>('sealed');

  const filteredItems = useMemo(() => {
    return items.filter(item => {
      const searchLower = searchTerm.toLowerCase();
      const matchesSearch = item.name.toLowerCase().includes(searchLower) ||
                            item.description.toLowerCase().includes(searchLower) ||
                            (item.brand || '').toLowerCase().includes(searchLower) ||
                            (item.color || '').toLowerCase().includes(searchLower) ||
                            (item.reference || '').toLowerCase().includes(searchLower);
      const matchesCategory = selectedCategory === 'All' || item.category === selectedCategory;
      return matchesSearch && matchesCategory;
    });
  }, [items, searchTerm, selectedCategory]);

  // Nombre d'unités entamées (compat. anciens articles n'ayant que le booléen isOpened)
  const getOpenedCount = (item: InventoryItem) =>
    Math.min(item.quantity, item.openedQuantity ?? (item.isOpened ? 1 : 0));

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

  const getStatus = (item: InventoryItem): StockStatus => {
    if (item.quantity === 0) return StockStatus.OUT_OF_STOCK;
    if (item.quantity <= item.minQuantity) return StockStatus.LOW_STOCK;
    return StockStatus.IN_STOCK;
  };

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
          </div>
        </div>
      </div>

      {/* Sous-onglets : non entamés / entamés */}
      <div className="flex gap-1 px-6 border-b border-slate-100">
        {([
          { key: 'sealed', label: 'Non entamés', count: sealedRows.length, active: 'border-indigo-500 text-indigo-600', badge: 'bg-indigo-50 text-indigo-600' },
          { key: 'opened', label: 'Entamés', count: openedRows.length, active: 'border-amber-500 text-amber-600', badge: 'bg-amber-100 text-amber-700' },
        ] as const).map(tab => (
          <button
            key={tab.key}
            onClick={() => setStateTab(tab.key)}
            className={`flex items-center gap-2 px-4 py-3 -mb-px border-b-2 text-sm font-medium transition-colors ${stateTab === tab.key ? tab.active : 'border-transparent text-slate-500 hover:text-slate-700'}`}
          >
            {tab.label}
            <span className={`px-1.5 py-0.5 rounded-full text-xs ${stateTab === tab.key ? tab.badge : 'bg-slate-100 text-slate-500'}`}>{tab.count}</span>
          </button>
        ))}
      </div>

      {/* Table */}
      <div className="overflow-auto flex-1">
        <table className="w-full text-left text-sm text-slate-600">
          <thead className="bg-slate-50 text-slate-700 font-semibold sticky top-0 z-10">
            <tr>
              <th className="px-6 py-4">Nom</th>
              <th className="px-6 py-4">Catégorie</th>
              <th className="px-6 py-4">Emplacement</th>
              <th className="px-6 py-4 text-center">Quantité</th>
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
                          {opened ? null : count !== item.quantity && (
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
                    </td>
                    <td className="px-6 py-4 text-right">
                       <div className="flex items-center justify-end gap-2">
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
    </div>
  );
};

export default InventoryList;
