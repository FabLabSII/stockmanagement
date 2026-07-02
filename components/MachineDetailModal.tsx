import React, { useState } from 'react';
import { Machine, MachineStatus } from '../types';
import { X, Cpu, MapPin, Hash, ExternalLink, BookOpen, FileText, ChevronLeft, ChevronRight, AlertTriangle, CheckCircle, PenTool } from 'lucide-react';
import { parseUsageGuide, GUIDE_SECTIONS } from '../services/groqService';

interface MachineDetailModalProps {
  isOpen: boolean;
  machine: Machine | null;
  onClose: () => void;
}

const STATUS_STYLE: Record<MachineStatus, { bar: string; badge: string; icon: React.ReactNode }> = {
  [MachineStatus.OPERATIONAL]:     { bar: 'bg-emerald-500', badge: 'bg-emerald-100 text-emerald-800 border-emerald-200', icon: <CheckCircle className="w-3.5 h-3.5" /> },
  [MachineStatus.MAINTENANCE_REQ]: { bar: 'bg-amber-500',   badge: 'bg-amber-100 text-amber-800 border-amber-200',     icon: <AlertTriangle className="w-3.5 h-3.5" /> },
  [MachineStatus.IN_MAINTENANCE]:  { bar: 'bg-blue-500',    badge: 'bg-blue-100 text-blue-800 border-blue-200',         icon: <PenTool className="w-3.5 h-3.5" /> },
  [MachineStatus.BROKEN]:          { bar: 'bg-rose-500',    badge: 'bg-rose-100 text-rose-800 border-rose-200',         icon: <X className="w-3.5 h-3.5" /> },
};

const MachineDetailModal: React.FC<MachineDetailModalProps> = ({ isOpen, machine, onClose }) => {
  const [photoIndex, setPhotoIndex] = useState(0);

  if (!isOpen || !machine) return null;

  const photos = machine.images?.length ? machine.images : machine.image ? [machine.image] : [];
  const status = STATUS_STYLE[machine.status] ?? STATUS_STYLE[MachineStatus.OPERATIONAL];

  const prevPhoto = () => setPhotoIndex(i => (i - 1 + photos.length) % photos.length);
  const nextPhoto = () => setPhotoIndex(i => (i + 1) % photos.length);

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-sm p-0 sm:p-4">
      <div className="bg-white w-full sm:rounded-2xl shadow-2xl sm:max-w-lg max-h-[95vh] flex flex-col overflow-hidden">

        {/* Barre de statut colorée */}
        <div className={`h-1.5 w-full ${status.bar}`} />

        {/* En-tête */}
        <div className="flex items-start justify-between p-5 pb-3">
          <div className="flex-1 min-w-0">
            <h2 className="text-xl font-black text-slate-800 truncate">{machine.name}</h2>
            <p className="text-sm text-slate-500 mt-0.5">{machine.model}</p>
          </div>
          <button onClick={onClose} className="ml-3 p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg flex-shrink-0">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto flex-1">

          {/* Galerie photos */}
          {photos.length > 0 && (
            <div className="relative bg-slate-900 mx-5 rounded-xl overflow-hidden" style={{ height: 200 }}>
              <img src={photos[photoIndex]} alt={`Photo ${photoIndex + 1}`} className="w-full h-full object-cover" />
              {photos.length > 1 && (
                <>
                  <button onClick={prevPhoto} className="absolute left-2 top-1/2 -translate-y-1/2 p-1.5 bg-black/40 text-white rounded-full hover:bg-black/60">
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button onClick={nextPhoto} className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 bg-black/40 text-white rounded-full hover:bg-black/60">
                    <ChevronRight className="w-4 h-4" />
                  </button>
                  <div className="absolute bottom-2 left-1/2 -translate-x-1/2 flex gap-1">
                    {photos.map((_, i) => (
                      <button key={i} onClick={() => setPhotoIndex(i)}
                        className={`w-1.5 h-1.5 rounded-full transition-colors ${i === photoIndex ? 'bg-white' : 'bg-white/40'}`} />
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          <div className="p-5 space-y-5">

            {/* Infos rapides */}
            <div className="grid grid-cols-2 gap-3">
              <div className="bg-slate-50 rounded-xl p-3 space-y-0.5">
                <p className="text-xs text-slate-400 font-medium uppercase tracking-widest">Statut</p>
                <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-semibold border ${status.badge}`}>
                  {status.icon} {machine.status}
                </span>
              </div>
              <div className="bg-slate-50 rounded-xl p-3 space-y-0.5">
                <p className="text-xs text-slate-400 font-medium uppercase tracking-widest flex items-center gap-1"><MapPin className="w-3 h-3" /> Emplacement</p>
                <p className="text-sm font-bold text-slate-700">{machine.location}</p>
              </div>
              {machine.serialNumber && (
                <div className="bg-slate-50 rounded-xl p-3 space-y-0.5 col-span-2">
                  <p className="text-xs text-slate-400 font-medium uppercase tracking-widest flex items-center gap-1"><Hash className="w-3 h-3" /> N° de série</p>
                  <p className="text-sm font-mono text-slate-700">{machine.serialNumber}</p>
                </div>
              )}
            </div>

            {/* Fiche technique */}
            {machine.technicalSheetUrl && (
              <a href={machine.technicalSheetUrl} target="_blank" rel="noreferrer"
                className="flex items-center gap-3 p-4 bg-indigo-50 border border-indigo-200 rounded-xl hover:bg-indigo-100 transition-colors group">
                <div className="p-2 bg-indigo-100 rounded-lg group-hover:bg-indigo-200 transition-colors">
                  <FileText className="w-5 h-5 text-indigo-600" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-bold text-indigo-700">Fiche technique</p>
                  <p className="text-xs text-indigo-500 truncate">{machine.technicalSheetUrl}</p>
                </div>
                <ExternalLink className="w-4 h-4 text-indigo-400 flex-shrink-0" />
              </a>
            )}

            {/* Notes générales */}
            {machine.notes && (
              <div className="space-y-2">
                <h3 className="text-xs font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                  <Cpu className="w-3.5 h-3.5" /> Description
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed bg-slate-50 rounded-xl p-3">{machine.notes}</p>
              </div>
            )}

            {/* Guide d'utilisation */}
            {machine.usageGuide && (() => {
              const structured = parseUsageGuide(machine.usageGuide);
              const SECTION_BG: Record<string, string> = {
                indigo: 'bg-indigo-50 border-indigo-100',
                violet: 'bg-violet-50 border-violet-100',
                rose:   'bg-rose-50   border-rose-100',
                amber:  'bg-amber-50  border-amber-100',
                emerald:'bg-emerald-50 border-emerald-100',
                slate:  'bg-slate-50  border-slate-100',
              };
              const SECTION_TITLE: Record<string, string> = {
                indigo: 'text-indigo-700', violet: 'text-violet-700', rose: 'text-rose-700',
                amber: 'text-amber-700', emerald: 'text-emerald-700', slate: 'text-slate-600',
              };
              return (
                <div className="space-y-2">
                  <h3 className="text-xs font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5" /> Guide d'utilisation
                  </h3>
                  {structured ? (
                    <div className="space-y-2">
                      {GUIDE_SECTIONS.map(s => {
                        const raw = structured[s.key] as unknown;
                        const content = typeof raw === 'string' ? raw : Array.isArray(raw) ? (raw as string[]).join('\n') : String(raw ?? '');
                        if (!content.trim()) return null;
                        return (
                          <div key={s.key} className={`rounded-xl border p-3 ${SECTION_BG[s.color]}`}>
                            <p className={`text-xs font-bold uppercase tracking-wider mb-1 ${SECTION_TITLE[s.color]}`}>{s.label}</p>
                            <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">{content}</p>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
                      <pre className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap font-sans">{machine.usageGuide}</pre>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Aucun contenu */}
            {!machine.technicalSheetUrl && !machine.notes && !machine.usageGuide && (
              <div className="text-center py-6 text-slate-400">
                <BookOpen className="w-10 h-10 mx-auto mb-2 opacity-20" />
                <p className="text-sm">Aucun guide ni fiche technique renseignés.</p>
                <p className="text-xs mt-1">Un admin peut les ajouter via "Modifier".</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default MachineDetailModal;
