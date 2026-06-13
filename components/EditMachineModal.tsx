import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Machine, MachineStatus, FabLabLocation } from '../types';
import { X, Cpu, ImagePlus, Sparkles, Pencil, Check, Loader2 } from 'lucide-react';
import { SupabaseClient } from '@supabase/supabase-js';
import {
  UsageGuideData, GUIDE_SECTIONS,
  parseUsageGuide, serializeUsageGuide, generateUsageGuide,
} from '../services/groqService';

interface EditMachineModalProps {
  isOpen: boolean;
  machine: Machine | null;
  onClose: () => void;
  onSave: (updatedMachine: Machine) => void;
  supabase: SupabaseClient;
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

const AutoResizeTextarea: React.FC<React.TextareaHTMLAttributes<HTMLTextAreaElement>> = ({ onChange, value, ...props }) => {
  const ref = useRef<HTMLTextAreaElement>(null);

  const resize = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, []);

  useEffect(() => { resize(); }, [value, resize]);

  return (
    <textarea
      ref={ref}
      value={value}
      rows={1}
      style={{ minHeight: '2.5rem', resize: 'none', overflow: 'hidden' }}
      onChange={e => { resize(); onChange?.(e); }}
      {...props}
    />
  );
};

const EMPTY_GUIDE: UsageGuideData = {
  utilite: '', niveau: '', securite: '', consommables: '', marcheASuivre: '', apresUtilisation: '',
};

const SECTION_COLORS: Record<string, string> = {
  indigo:  'border-indigo-200 focus:ring-indigo-400',
  violet:  'border-violet-200 focus:ring-violet-400',
  rose:    'border-rose-200   focus:ring-rose-400',
  amber:   'border-amber-200  focus:ring-amber-400',
  emerald: 'border-emerald-200 focus:ring-emerald-400',
  slate:   'border-slate-200  focus:ring-slate-400',
};

const LABEL_COLORS: Record<string, string> = {
  indigo:  'text-indigo-700  bg-indigo-50',
  violet:  'text-violet-700  bg-violet-50',
  rose:    'text-rose-700    bg-rose-50',
  amber:   'text-amber-700   bg-amber-50',
  emerald: 'text-emerald-700 bg-emerald-50',
  slate:   'text-slate-700   bg-slate-50',
};

type GuideMode = 'view' | 'editing' | 'generating' | 'preview';

const EditMachineModal: React.FC<EditMachineModalProps> = ({ isOpen, machine, onClose, onSave, supabase }) => {
  const [formData, setFormData] = useState<Partial<Machine>>({});
  const [guideMode, setGuideMode] = useState<GuideMode>('view');
  const [guideData, setGuideData] = useState<UsageGuideData>(EMPTY_GUIDE);
  const [guideError, setGuideError] = useState('');

  useEffect(() => {
    if (machine) {
      setFormData({ ...machine });
      const parsed = parseUsageGuide(machine.usageGuide);
      setGuideData(parsed ?? EMPTY_GUIDE);
      setGuideMode(parsed ? 'view' : 'editing');
      setGuideError('');
    }
  }, [machine]);

  if (!isOpen || !machine) return null;

  const hasGuide = Object.values(guideData).some(v => v.trim());

  const handleGenerate = async () => {
    setGuideMode('generating');
    setGuideError('');
    try {
      const result = await generateUsageGuide(
        { name: formData.name || machine.name, model: formData.model, notes: formData.notes },
        guideData,
        supabase
      );
      setGuideData(result);
      setGuideMode('preview');
    } catch (e: any) {
      setGuideError(e.message || 'Erreur lors de la génération.');
      setGuideMode('editing');
    }
  };

  const handleValidate = () => {
    setFormData(prev => ({ ...prev, usageGuide: serializeUsageGuide(guideData) }));
    setGuideMode('view');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const finalGuide = hasGuide ? serializeUsageGuide(guideData) : formData.usageGuide;
    if (formData.id) {
      onSave({ ...(formData as Machine), usageGuide: finalGuide });
      onClose();
    }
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

        <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto max-h-[75vh]">
          {/* Nom */}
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

          {/* ── Guide d'utilisation ── */}
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 bg-slate-50 border-b border-slate-200">
              <span className="text-sm font-semibold text-slate-700">Guide d'utilisation rapide</span>
              <div className="flex items-center gap-2">
                {guideMode === 'view' && (
                  <button type="button" onClick={() => setGuideMode('editing')}
                    className="flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-100">
                    <Pencil className="w-3 h-3" /> Modifier
                  </button>
                )}
                {(guideMode === 'editing' || guideMode === 'preview') && (
                  <button type="button" onClick={handleGenerate}
                    className="flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700">
                    <Sparkles className="w-3 h-3" /> Générer avec l'IA
                  </button>
                )}
                {guideMode === 'preview' && (
                  <button type="button" onClick={handleValidate}
                    className="flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700">
                    <Check className="w-3 h-3" /> Valider
                  </button>
                )}
              </div>
            </div>

            {/* Mode génération */}
            {guideMode === 'generating' && (
              <div className="flex flex-col items-center justify-center py-10 gap-3 text-slate-400">
                <Loader2 className="w-7 h-7 animate-spin text-indigo-500" />
                <p className="text-sm">L'IA génère le guide…</p>
              </div>
            )}

            {/* Mode lecture */}
            {guideMode === 'view' && (
              <div className="divide-y divide-slate-100">
                {hasGuide ? GUIDE_SECTIONS.map(s => (
                  <div key={s.key} className="px-4 py-3">
                    <p className={`text-xs font-bold uppercase tracking-wider mb-1 ${LABEL_COLORS[s.color].split(' ')[0]}`}>{s.label}</p>
                    <p className="text-sm text-slate-600 whitespace-pre-wrap leading-relaxed">
                      {guideData[s.key] || <span className="text-slate-300 italic">Non renseigné</span>}
                    </p>
                  </div>
                )) : (
                  <p className="px-4 py-6 text-sm text-slate-400 text-center italic">
                    Aucun guide renseigné. Cliquez sur "Modifier" pour saisir ou générer.
                  </p>
                )}
              </div>
            )}

            {/* Mode édition ou aperçu IA */}
            {(guideMode === 'editing' || guideMode === 'preview') && (
              <div className="divide-y divide-slate-100">
                {guideMode === 'preview' && (
                  <div className="px-4 py-2 bg-indigo-50 text-xs text-indigo-700 font-medium flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5" />
                    Contenu généré par l'IA — relisez et validez ou modifiez librement.
                  </div>
                )}
                {GUIDE_SECTIONS.map(s => (
                  <div key={s.key} className="px-4 py-3">
                    <label className={`text-xs font-bold uppercase tracking-wider block mb-1.5 px-2 py-0.5 rounded w-fit ${LABEL_COLORS[s.color]}`}>
                      {s.label}
                    </label>
                    <AutoResizeTextarea
                      className={`w-full px-3 py-2 border rounded-lg focus:ring-2 outline-none text-sm text-slate-700 bg-white ${SECTION_COLORS[s.color]}`}
                      value={guideData[s.key]}
                      onChange={e => setGuideData(prev => ({ ...prev, [s.key]: e.target.value }))}
                      placeholder={s.placeholder}
                    />
                  </div>
                ))}
              </div>
            )}

            {guideError && (
              <p className="px-4 py-2 text-xs text-rose-600 bg-rose-50 border-t border-rose-100">{guideError}</p>
            )}
          </div>

          {/* Fiche technique */}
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
              type="file" accept="image/*" multiple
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
