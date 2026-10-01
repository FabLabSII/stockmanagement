
import React, { useMemo } from 'react';
import { InventoryItem } from '../types';
import { ShoppingCart, Download, CheckCircle, Printer, Info, ExternalLink, Truck } from 'lucide-react';
import { printTable } from '../services/printService';
import { needsOrder as isBelowMin, suggestedOrderQty, safePurchaseUrl } from '../services/stockUtils';

interface OrderPanelProps {
  items: InventoryItem[];
  // Affiché dans un sous-onglet de l'inventaire : sans bandeau explicatif
  embedded?: boolean;
}

const OrderPanel: React.FC<OrderPanelProps> = ({ items, embedded = false }) => {
  const needsOrder = useMemo(() => items.filter(isBelowMin), [items]);

  const estimatedCost = useMemo(() =>
    needsOrder.reduce((sum, item) => {
      const needed = suggestedOrderQty(item);
      return sum + needed * (item.pricePerUnit || 0);
    }, 0),
  [needsOrder]);

  const exportCSV = () => {
    const rows = [
      ['Article', 'Catégorie', 'Marque', 'Variante', 'Référence', 'Stock actuel', 'Seuil min', 'Qté à commander', 'Prix unitaire (€)', 'Total estimé (€)', 'Fournisseur', 'Lien d\'achat', 'Délai (j)', 'Emplacement'],
      ...needsOrder.map(item => {
        const needed = suggestedOrderQty(item);
        return [
          item.name,
          item.category,
          item.brand || '',
          item.color || '',
          item.reference || '',
          String(item.quantity),
          String(item.minQuantity),
          String(needed),
          (item.pricePerUnit ?? 0).toFixed(2),
          (needed * (item.pricePerUnit || 0)).toFixed(2),
          item.supplier || '',
          safePurchaseUrl(item) || '',
          item.leadTimeDays !== undefined ? String(item.leadTimeDays) : '',
          item.location
        ];
      })
    ];
    const csv = rows.map(r => r.join(';')).join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bon_commande_${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Explication du module */}
      {!embedded && <div className="bg-blue-50 border border-blue-100 rounded-xl p-4 flex items-start gap-3 text-sm text-blue-700">
        <Info className="w-4 h-4 mt-0.5 shrink-0" />
        <div>
          <span className="font-bold">Bon de commande automatique —</span>{' '}
          Chaque article de l'inventaire dont la quantité est passée sous son seuil minimum apparaît ici.
          La liste est mise à jour en temps réel.
        </div>
      </div>}

      <div className="grid grid-cols-3 gap-4">
        <div className="bg-white p-4 rounded-xl border border-rose-200 shadow-sm text-center">
          <p className="text-2xl font-bold text-rose-600">{needsOrder.length}</p>
          <p className="text-xs text-slate-500 mt-1 font-medium uppercase tracking-wider">Articles à commander</p>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm text-center">
          <p className="text-2xl font-bold text-slate-800">{estimatedCost.toFixed(2)} €</p>
          <p className="text-xs text-slate-500 mt-1 font-medium uppercase tracking-wider">Coût estimé</p>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm text-center">
          <p className="text-2xl font-bold text-slate-800">{items.filter(i => i.quantity === 0).length}</p>
          <p className="text-xs text-slate-500 mt-1 font-medium uppercase tracking-wider">En rupture totale</p>
        </div>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-slate-200">
        <div className="p-4 sm:p-6 border-b border-slate-100 flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3">
          <div>
            <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
              <ShoppingCart className="w-5 h-5 text-indigo-600" />
              Bon de Commande
            </h2>
            <p className="text-sm text-slate-500 mt-1">Articles sous le seuil minimum à réapprovisionner.</p>
          </div>
          {needsOrder.length > 0 && (
            <div className="flex gap-2 shrink-0">
              <button onClick={exportCSV}
                className="flex items-center gap-2 px-3 py-2 bg-emerald-50 text-emerald-700 rounded-lg hover:bg-emerald-100 transition-colors font-medium border border-emerald-200 text-sm">
                <Download className="w-4 h-4 shrink-0" />
                <span>CSV</span>
              </button>
              <button
                onClick={() => printTable(
                  'Bon de Commande',
                  ['Article', 'Catégorie', 'Marque', 'Couleur', 'Réf.', 'Stock / Min', 'À commander', 'Prix unit. (€)', 'Coût estimé (€)', 'Fournisseur', 'Délai (j)', 'Emplacement'],
                  [
                    ...needsOrder.map(item => {
                      const needed = suggestedOrderQty(item);
                      return [
                        item.name, item.category,
                        item.brand || '', item.color || '', item.reference || '',
                        `${item.quantity} / ${item.minQuantity}`,
                        needed,
                        (item.pricePerUnit ?? 0).toFixed(2),
                        (needed * (item.pricePerUnit || 0)).toFixed(2),
                        item.supplier || '',
                        item.leadTimeDays ?? '',
                        item.location,
                      ];
                    }),
                    ['TOTAL', '', '', '', '', '', '', '', estimatedCost.toFixed(2) + ' €', '', '', ''],
                  ]
                )}
                className="flex items-center gap-2 px-3 py-2 bg-slate-50 text-slate-700 rounded-lg hover:bg-slate-100 transition-colors font-medium border border-slate-200 text-sm">
                <Printer className="w-4 h-4 shrink-0" />
                <span>Imprimer</span>
              </button>
            </div>
          )}
        </div>

        <div className="overflow-x-auto">
          {needsOrder.length === 0 ? (
            <div className="p-12 text-center text-slate-400">
              <CheckCircle className="w-10 h-10 mx-auto mb-3 opacity-20 text-emerald-500" />
              <p>Tous les stocks sont au-dessus du seuil minimum !</p>
            </div>
          ) : (
            <table className="w-full text-left text-sm text-slate-600">
              <thead className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200">
                <tr>
                  <th className="px-6 py-4">Article</th>
                  <th className="px-6 py-4">Catégorie</th>
                  <th className="px-6 py-4">Fournisseur</th>
                  <th className="px-6 py-4 text-center">Stock / Min</th>
                  <th className="px-6 py-4 text-center">À commander</th>
                  <th className="px-6 py-4 text-right">Coût estimé</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {needsOrder.map(item => {
                  const needed = suggestedOrderQty(item);
                  const cost = needed * (item.pricePerUnit || 0);
                  const isOut = item.quantity === 0;
                  return (
                    <tr key={item.id} className={`hover:bg-slate-50 transition-colors ${isOut ? 'bg-rose-50/30' : ''}`}>
                      <td className="px-6 py-4">
                        <div className="font-medium text-slate-900">{item.name}</div>
                        {item.description && <div className="text-xs text-slate-400 mt-0.5">{item.description}</div>}
                        {(item.brand || item.color || item.reference) && (
                          <div className="flex flex-wrap gap-1 mt-1">
                            {item.brand && <span className="px-1.5 py-0.5 bg-indigo-50 text-indigo-600 text-[10px] rounded border border-indigo-100 font-medium">{item.brand}</span>}
                            {item.color && <span className="px-1.5 py-0.5 bg-violet-50 text-violet-600 text-[10px] rounded border border-violet-100 font-medium">{item.color}</span>}
                            {item.reference && <span className="px-1.5 py-0.5 bg-slate-100 text-slate-500 text-[10px] rounded border border-slate-200 font-mono">{item.reference}</span>}
                          </div>
                        )}
                        <div className="text-[10px] text-slate-300 mt-0.5">{item.location}</div>
                      </td>
                      <td className="px-6 py-4">
                        <span className="px-2 py-0.5 bg-slate-100 rounded-full text-xs font-medium text-slate-600 border border-slate-200">
                          {item.category}
                        </span>
                      </td>
                      <td className="px-6 py-4">
                        {item.supplier || safePurchaseUrl(item) ? (
                          <div className="space-y-0.5">
                            {item.supplier && <div className="font-medium text-slate-700">{item.supplier}</div>}
                            {safePurchaseUrl(item) && (
                              <a href={safePurchaseUrl(item)} target="_blank" rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-xs text-indigo-600 hover:underline">
                                Commander <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                            {item.leadTimeDays !== undefined && (
                              <div className="flex items-center gap-1 text-[11px] text-slate-400">
                                <Truck className="w-3 h-3" /> {item.leadTimeDays} j de délai
                              </div>
                            )}
                          </div>
                        ) : <span className="text-slate-400 text-xs">Non renseigné</span>}
                      </td>
                      <td className="px-6 py-4 text-center">
                        <span className={`font-mono font-bold ${isOut ? 'text-rose-600' : 'text-amber-600'}`}>{item.quantity}</span>
                        <span className="text-slate-400"> / {item.minQuantity}</span>
                      </td>
                      <td className="px-6 py-4 text-center">
                        <span className="font-mono font-bold text-slate-800">{needed}</span>
                      </td>
                      <td className="px-6 py-4 text-right font-medium">
                        {item.pricePerUnit
                          ? `${cost.toFixed(2)} €`
                          : <span className="text-slate-400 text-xs">Prix non renseigné</span>}
                      </td>
                    </tr>
                  );
                })}
                <tr className="bg-slate-50 border-t-2 border-slate-200">
                  <td colSpan={5} className="px-6 py-3 text-right font-bold text-slate-700">Total estimé :</td>
                  <td className="px-6 py-3 text-right font-black text-slate-900">{estimatedCost.toFixed(2)} €</td>
                </tr>
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};

export default OrderPanel;
