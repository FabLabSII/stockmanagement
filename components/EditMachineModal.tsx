import React, { useState, useEffect } from 'react';
import { Machine, MachineStatus, FabLabLocation } from '../types';
import { X, Cpu, ImagePlus } from 'lucide-react';

interface EditMachineModalProps {
  isOpen: boolean;
  machine: Machine | null;
  onClose: () => void;
  onSave: (updatedMachine: Machine) => void;
}

const resizeImage = (file: File, callback: (dataUrl: string) => void) => {
  const reader = new FileReader();
  reader.onload = e => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const MAX = 800;
      const ratio = Math.min(MAX / img.width, MAX / img.height, 1);
      canvas.width  = Math.round(img.width  * ratio);
      canvas.height = Math.round(img.height * ratio);
      canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
      callback(canvas.toDataURL('image/jpeg', 0.75));
    };
    img.src = e.target?.result as string;
  };
  reader.readAsDataURL(file);
};

const EditMachineModal: React.FC<EditMachineModalProps> = ({ isOpen, machine, onClose, onSave }) => {
  const [formData, setFormData] = useState<Partial<Machine>>({});

  useEffect(() => {
    if (machine) setFormData({ ...machine });
  }, [machine]);

  if (!isOpen || !machine) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (formData.id) { onSave(formData as Machine); onClose(); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden">
        <div className="p-6 border-b border-slate-100 flex justify-between items-center">
          <h3 className="font-bold text-lg text-slate-800 flex items-center gap-2">
            <Cpu className="w-5 h-5 text-indigo-600" />
            Modifier la machine
          </h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto max-h-[70vh]">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Nom</label>
            <input required type="text"
              className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
              value={formData.name || ''}
              onChange={e => setFormData({ ...formData, name: e.target.value })} />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Modèle</label>
              <input required type="text"
                className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                value={formData.model || ''}
                onChange={e => setFormData({ ...formData, model: e.target.value })} />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Emplacement</label>
              <select
                className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none bg-white"
                value={formData.location}
                onChange={e => setFormData({ ...formData, location: e.target.value })}
              >
                {Object.values(FabLabLocation).map(loc => (
                  <option key={loc} value={loc}>{loc}</option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Numéro de série</label>
            <input type="text"
              className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
              value={formData.serialNumber || ''}
              onChange={e => setFormData({ ...formData, serialNumber: e.target.value })} />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Statut</label>
            <select
              className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none bg-white"
              value={formData.status}
              onChange={e => setFormData({ ...formData, status: e.target.value as MachineStatus })}
            >
              {Object.values(MachineStatus).map(s => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Notes / Description</label>
            <textarea rows={2}
              className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none resize-none"
              value={formData.notes || ''}
              onChange={e => setFormData({ ...formData, notes: e.target.value })}
              placeholder="Caractéristiques, instructions, fournisseur..." />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Guide d'utilisation rapide</label>
            <textarea rows={6}
              className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none resize-y text-sm"
              value={formData.usageGuide || ''}
              onChange={e => setFormData({ ...formData, usageGuide: e.target.value })}
              placeholder={`Consommables : filament PLA 1.75mm, insérer par l'arrière...\nAvant de démarrer : vérifier le plateau, mettre de niveau...\nRéglages courants : température 200°C, vitesse 50mm/s...\nAprès utilisation : nettoyer la buse, retirer la pièce...`} />
            <p className="text-xs text-slate-400 mt-1">Visible par tous les utilisateurs via le QR code de la machine.</p>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Fiche technique / URL</label>
            <input type="url"
              className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none text-sm"
              value={formData.technicalSheetUrl || ''}
              onChange={e => setFormData({ ...formData, technicalSheetUrl: e.target.value })}
              placeholder="https://... (PDF fabricant, Google Drive, Notion...)" />
            <p className="text-xs text-slate-400 mt-1">Cette URL sera encodée dans le QR code de la machine.</p>
          </div>

          {/* Photos */}
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-2 flex items-center gap-2">
              <ImagePlus className="w-4 h-4 text-slate-400" /> Photos
            </label>
            {/* Galerie existante */}
            {(() => {
              const allImages = formData.images?.length
                ? formData.images
                : formData.image ? [formData.image] : [];
              return allImages.length > 0 ? (
                <div className="flex flex-wrap gap-2 mb-3">
                  {allImages.map((src, idx) => (
                    <div key={idx} className="relative">
                      <img src={src} alt={`Photo ${idx + 1}`} className="h-24 w-24 rounded-lg object-cover border border-slate-200" />
                      <button type="button"
                        onClick={() => {
                          const next = allImages.filter((_, i) => i !== idx);
                          setFormData({ ...formData, images: next, image: next[0] });
                        }}
                        className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-rose-500 text-white rounded-full flex items-center justify-center hover:bg-rose-600">
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : null;
            })()}
            <input
              type="file"
              accept="image/*"
              multiple
              onChange={e => {
                const files = Array.from(e.target.files || []);
                const existing = formData.images?.length
                  ? formData.images
                  : formData.image ? [formData.image] : [];
                let collected: string[] = [...existing];
                files.forEach(file => {
                  resizeImage(file, dataUrl => {
                    collected = [...collected, dataUrl];
                    setFormData(prev => ({ ...prev, images: collected, image: collected[0] }));
                  });
                });
                e.target.value = '';
              }}
              className="w-full text-sm text-slate-500 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-slate-100 file:text-slate-700 hover:file:bg-slate-200 cursor-pointer"
            />
          </div>

          <div className="pt-4 flex justify-end gap-3 border-t border-slate-100">
            <button type="button" onClick={onClose}
              className="px-4 py-2 text-slate-600 hover:bg-slate-50 border border-slate-200 rounded-lg">Annuler</button>
            <button type="submit"
              className="px-6 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 shadow-md font-semibold">Enregistrer</button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default EditMachineModal;
