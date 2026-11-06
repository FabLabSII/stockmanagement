
import React, { useState, useEffect } from 'react';
import { InventoryItem, Category, FabLabLocation } from '../types';
import { X, Save } from 'lucide-react';
import { DEFAULT_SPOOL_G, isFilamentItem } from '../services/filamentStock';

interface EditItemModalProps {
  isOpen: boolean;
  item: InventoryItem | null;
  onClose: () => void;
  onSave: (updatedItem: InventoryItem) => void;
}

const EditItemModal: React.FC<EditItemModalProps> = ({ isOpen, item, onClose, onSave }) => {
  const [formData, setFormData] = useState<Partial<InventoryItem>>({});

  useEffect(() => {
    if (item) {
      setFormData({ ...item });
    }
  }, [item]);

  if (!isOpen || !item) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (formData.id) {
      const saved = { ...formData } as InventoryItem;
      // Plus d'unité entamée : niveau restant et date d'ouverture n'ont plus de sens
      if (!saved.openedQuantity) { delete saved.openedLevel; delete saved.openedAt; }
      else if (!saved.openedAt) saved.openedAt = new Date().toISOString();
      onSave(saved);
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
        <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50/50 sticky top-0 z-10 backdrop-blur">
          <h2 className="text-xl font-bold text-slate-800">Modifier l'article</h2>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 transition-colors">
            <X className="w-6 h-6" />
          </button>
        </div>

        <div className="p-6">
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-sm font-medium text-slate-700">Nom de l'article</label>
                <input 
                  required
                  type="text" 
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                  value={formData.name || ''}
                  onChange={(e) => setFormData({...formData, name: e.target.value})}
                />
              </div>
              <div className="space-y-1">
                <label className="text-sm font-medium text-slate-700">Catégorie</label>
                <select 
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none bg-white"
                  value={formData.category ?? ''}
                  onChange={(e) => setFormData({...formData, category: e.target.value as Category})}
                >
                  {Object.values(Category).map(cat => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-sm font-medium text-slate-700">Description</label>
              <textarea
                rows={2}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none resize-none"
                value={formData.description || ''}
                onChange={(e) => setFormData({...formData, description: e.target.value})}
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="space-y-1">
                <label className="text-sm font-medium text-slate-700">Marque <span className="text-slate-400 font-normal">(optionnel)</span></label>
                <input
                  type="text"
                  placeholder="ex: Bambu Lab, Prusament…"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                  value={formData.brand || ''}
                  onChange={(e) => setFormData({...formData, brand: e.target.value})}
                />
              </div>
              <div className="space-y-1">
                <label className="text-sm font-medium text-slate-700">Variante <span className="text-slate-400 font-normal">(optionnel)</span></label>
                <input
                  type="text"
                  placeholder="ex: Rouge, M3, PLA, 10kΩ…"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                  value={formData.color || ''}
                  onChange={(e) => setFormData({...formData, color: e.target.value})}
                />
              </div>
              <div className="space-y-1">
                <label className="text-sm font-medium text-slate-700">Référence <span className="text-slate-400 font-normal">(optionnel)</span></label>
                <input
                  type="text"
                  placeholder="ex: PLA-RED-1KG, SKU…"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                  value={formData.reference || ''}
                  onChange={(e) => setFormData({...formData, reference: e.target.value})}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div className="space-y-1">
                <label className="text-sm font-medium text-slate-700">Quantité totale</label>
                <input
                  type="number"
                  min="0"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none bg-slate-50"
                  value={formData.quantity ?? ''}
                  disabled
                  title="Utilisez les boutons + et - dans la liste pour ajuster le stock."
                />
              </div>
              <div className="space-y-1">
                <label className="text-sm font-medium text-slate-700">Dont entamés</label>
                <input
                  type="number"
                  min="0"
                  max={formData.quantity}
                  placeholder="0"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                  value={formData.openedQuantity ?? ''}
                  onChange={(e) => {
                    const val = Math.min(Math.max(parseInt(e.target.value) || 0, 0), formData.quantity || 0);
                    setFormData({ ...formData, openedQuantity: val, isOpened: val > 0 });
                  }}
                />
              </div>
              {(formData.openedQuantity ?? 0) > 0 && (
                <div className="space-y-1">
                  <label className="text-sm font-medium text-slate-700">Niveau restant (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    placeholder="?"
                    title="Niveau restant moyen des unités entamées"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                    value={formData.openedLevel ?? ''}
                    onChange={(e) => setFormData({ ...formData, openedLevel: e.target.value === '' ? undefined : Math.min(100, Math.max(0, parseInt(e.target.value) || 0)) })}
                  />
                </div>
              )}
              <div className="space-y-1">
                <label className="text-sm font-medium text-slate-700">Min. Alert</label>
                <input 
                  type="number" 
                  min="0"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                  value={formData.minQuantity ?? ''}
                  onChange={(e) => setFormData({...formData, minQuantity: parseInt(e.target.value) || 0})}
                />
              </div>
              <div className="space-y-1">
                <label className="text-sm font-medium text-slate-700">Prix Unit (€)</label>
                <input 
                  type="number" 
                  min="0" 
                  step="0.01"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                  value={formData.pricePerUnit ?? ''}
                  onChange={(e) => setFormData({...formData, pricePerUnit: parseFloat(e.target.value) || 0})}
                />
              </div>
               <div className="space-y-1">
                <label className="text-sm font-medium text-slate-700">Emplacement</label>
                <select 
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none bg-white"
                  value={formData.location ?? ''}
                  onChange={(e) => setFormData({...formData, location: e.target.value})}
                >
                  {Object.values(FabLabLocation).map(loc => (
                    <option key={loc} value={loc}>{loc}</option>
                  ))}
                </select>
              </div>
            </div>

            <fieldset className="pt-4 border-t border-slate-100 space-y-3">
              <legend className="text-xs font-bold text-slate-400 uppercase tracking-widest">Conservation</legend>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-1">
                  <label className="text-sm font-medium text-slate-700">Date de péremption</label>
                  <input
                    type="date"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                    value={formData.expiryDate || ''}
                    onChange={(e) => setFormData({...formData, expiryDate: e.target.value || undefined})}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-sm font-medium text-slate-700">À utiliser après ouverture sous (jours)</label>
                  <input
                    type="number"
                    min="1"
                    placeholder="ex: 30 pour une résine"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                    value={formData.maxOpenDays ?? ''}
                    onChange={(e) => setFormData({...formData, maxOpenDays: e.target.value === '' ? undefined : Math.max(1, parseInt(e.target.value) || 1)})}
                  />
                </div>
                {(formData.openedQuantity ?? 0) > 0 && (
                  <div className="space-y-1">
                    <label className="text-sm font-medium text-slate-700">Entamé depuis le</label>
                    <input
                      type="date"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                      value={formData.openedAt ? formData.openedAt.slice(0, 10) : ''}
                      onChange={(e) => setFormData({...formData, openedAt: e.target.value ? new Date(e.target.value + 'T12:00:00').toISOString() : undefined})}
                    />
                  </div>
                )}
              </div>
            </fieldset>

            {isFilamentItem({ name: '', description: '', category: Category.OTHER, ...formData } as InventoryItem) && (
              <fieldset className="pt-4 border-t border-slate-100 space-y-3">
                <legend className="text-xs font-bold text-slate-400 uppercase tracking-widest">Filament (impressions 3D)</legend>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
                  <div className="space-y-1">
                    <label htmlFor="spool-weight" className="text-sm font-medium text-slate-700">Poids net par bobine (g)</label>
                    <input
                      id="spool-weight"
                      type="number"
                      min="50"
                      step="50"
                      placeholder={`${DEFAULT_SPOOL_G} par défaut`}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                      value={formData.spoolNetWeightG ?? ''}
                      onChange={(e) => setFormData({...formData, spoolNetWeightG: e.target.value === '' ? undefined : Math.max(1, parseInt(e.target.value) || DEFAULT_SPOOL_G)})}
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="spool-tare" className="text-sm font-medium text-slate-700">Poids d'une bobine vide (g)</label>
                    <input
                      id="spool-tare"
                      type="number"
                      min="0"
                      placeholder="pour la pesée"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                      value={formData.spoolTareG ?? ''}
                      onChange={(e) => setFormData({...formData, spoolTareG: e.target.value === '' ? undefined : Math.max(0, parseInt(e.target.value) || 0)})}
                    />
                  </div>
                  <div className="text-xs text-slate-500 space-y-1">
                    <p>Sert à déduire le filament des impressions et à étalonner les bobines entamées par pesée (Inventaire → onglet des entamés → balance).</p>
                    {!!formData.rfidSpools?.length && (
                      <p className="flex flex-wrap items-center gap-2">
                        {formData.rfidSpools.length} bobine{formData.rfidSpools.length > 1 ? 's' : ''} RFID Bambu reconnue{formData.rfidSpools.length > 1 ? 's' : ''} comme cet article.
                        <button type="button" onClick={() => setFormData({...formData, rfidSpools: []})}
                          className="text-rose-600 hover:underline">Oublier ces bobines</button>
                      </p>
                    )}
                  </div>
                </div>
              </fieldset>
            )}

            <fieldset className="pt-4 border-t border-slate-100 space-y-3">
              <legend className="text-xs font-bold text-slate-400 uppercase tracking-widest">Approvisionnement</legend>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-1">
                  <label className="text-sm font-medium text-slate-700">Fournisseur</label>
                  <input
                    type="text"
                    placeholder="ex: Amazon, RS, Conrad…"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                    value={formData.supplier || ''}
                    onChange={(e) => setFormData({...formData, supplier: e.target.value})}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-sm font-medium text-slate-700">Lien d'achat</label>
                  <input
                    type="url"
                    placeholder="https://…"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                    value={formData.purchaseUrl || ''}
                    onChange={(e) => setFormData({...formData, purchaseUrl: e.target.value})}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-sm font-medium text-slate-700">Délai de livraison (jours)</label>
                  <input
                    type="number"
                    min="0"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                    value={formData.leadTimeDays ?? ''}
                    onChange={(e) => setFormData({...formData, leadTimeDays: e.target.value === '' ? undefined : Math.max(0, parseInt(e.target.value) || 0)})}
                  />
                </div>
              </div>
            </fieldset>

            <div className="pt-4 flex justify-end gap-3 border-t border-slate-100 mt-6">
              <button type="button" onClick={onClose} className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-lg transition-colors font-medium">
                Annuler
              </button>
              <button type="submit" className="px-6 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors font-medium shadow-lg shadow-indigo-900/20 flex items-center gap-2">
                <Save className="w-4 h-4" />
                Enregistrer
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

export default EditItemModal;
