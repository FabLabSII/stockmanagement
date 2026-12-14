
import React, { useMemo, useState } from 'react';
import {
  DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors, DragEndEvent, Announcements,
} from '@dnd-kit/core';
import { SortableContext, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Machine, MachineStatus, TeamMember, FabLabLocation, PrinterStatus } from '../types';
import { Cpu, AlertTriangle, CheckCircle, PenTool, Plus, X, Search, Pencil, ImagePlus, QrCode, BookOpen, KeyRound, GripHorizontal } from 'lucide-react';
import MachineDetailModal from './MachineDetailModal';
import AccessCodeModal from './AccessCodeModal';
import PrinterControls from './PrinterControls';
import { matchPrinter } from '../services/printerMatch';
import { reorderMachines, sortMachines } from '../services/machineOrder';
import type { CommandOutcome, PrinterCommand } from '../services/printerStatus';
import { PieceThumb } from './PieceThumb';
import { objectsText, useThumbnailUrls } from '../services/jobMeta';

const LIVE_CFG: Record<string, { label: string; dot: string; text: string }> = {
  IDLE:    { label: 'Libre',         dot: 'bg-emerald-400',              text: 'text-emerald-600' },
  FINISH:  { label: 'Libre',         dot: 'bg-emerald-400',              text: 'text-emerald-600' },
  RUNNING: { label: 'En impression', dot: 'bg-blue-400 animate-pulse',   text: 'text-blue-600'    },
  PAUSED:  { label: 'En pause',      dot: 'bg-amber-400',                text: 'text-amber-600'   },
  FAILED:  { label: 'Libre',         dot: 'bg-emerald-400',              text: 'text-emerald-600' },   // dernière impression interrompue
  PREPARE: { label: 'Préparation',   dot: 'bg-violet-400 animate-pulse', text: 'text-violet-600'  },
  SLICING: { label: 'Préparation',   dot: 'bg-violet-400 animate-pulse', text: 'text-violet-600'  },
  INIT:    { label: 'Démarrage',     dot: 'bg-violet-400 animate-pulse', text: 'text-violet-600'  },
  OFFLINE: { label: 'Hors ligne',    dot: 'bg-slate-300',                text: 'text-slate-400'   },
  AUTH_ERROR: { label: "🔑 Code d'accès changé", dot: 'bg-amber-500',   text: 'text-amber-700'   },
};

interface MachineListProps {
  machines: Machine[];
  onAddMachine: (m: Omit<Machine, 'id'>) => void;
  onDeleteMachine: (id: string) => void;
  onRequestMaintenance: (machineId: string) => void;
  onEditMachine?: (machine: Machine) => void;
  onShowQR?: (machine: Machine) => void;
  currentUser: TeamMember;
  printerStatuses?: PrinterStatus[];
  /** Admin : enregistre le nouveau code d'accès d'une imprimante Bambu (message d'erreur ou null) */
  onSetAccessCode?: (serial: string, code: string) => Promise<string | null>;
  /** Pilotage (Admin seulement) : pause, reprise, arrêt, éclairage */
  onPrinterCommand?: (serial: string, command: PrinterCommand) => Promise<CommandOutcome>;
  /** Glisser-déposer : enregistre les fiches dont le rang a changé */
  onReorderMachines?: (changed: Machine[]) => void;
  /** Liens des vignettes des pièces en cours d'impression */
  thumbnailUrls?: (paths: string[]) => Promise<Record<string, string>>;
}

const PRINTING = ['RUNNING', 'PAUSED', 'PREPARE'];

// Carte déplaçable : la poignée (en haut, au centre) déclenche le glisser-déposer ; le reste de la carte
// garde ses boutons. Au clavier : Tab jusqu'à la poignée, Espace, flèches, Espace.
const SortableCard: React.FC<{ id: string; label: string; disabled: boolean; children: (handle: React.ReactNode) => React.ReactNode }> = ({ id, label, disabled, children }) => {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id, disabled });
  const handle = disabled ? null : (
    <button type="button" ref={setActivatorNodeRef} {...attributes} {...listeners}
      aria-label={`Déplacer ${label}`} title="Glisser pour changer l'ordre"
      className="absolute top-1.5 left-1/2 -translate-x-1/2 z-10 px-2 py-0.5 rounded-md bg-white/90 border border-slate-200 text-slate-400 hover:text-slate-700 shadow-sm cursor-grab active:cursor-grabbing touch-none focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">
      <GripHorizontal className="w-4 h-4" />
    </button>
  );
  return (
    <div ref={setNodeRef} data-testid={`machine-card-${id}`}
      style={{ transform: CSS.Translate.toString(transform), transition, zIndex: isDragging ? 30 : undefined, position: 'relative' }}
      className={isDragging ? 'opacity-90 [&>div]:shadow-2xl [&>div]:ring-2 [&>div]:ring-indigo-400' : ''}>
      {children(handle)}
    </div>
  );
};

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

const MachineList: React.FC<MachineListProps> = ({
  machines, onAddMachine, onDeleteMachine, onRequestMaintenance, onEditMachine, onShowQR, currentUser, printerStatuses = [], onSetAccessCode, onPrinterCommand, onReorderMachines, thumbnailUrls
}) => {
  const [codePrinter, setCodePrinter] = useState<PrinterStatus | null>(null);
  const canSetCode = currentUser.role === 'Admin' && !!onSetAccessCode;
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [detailMachine, setDetailMachine] = useState<Machine | null>(null);
  const [newMachine, setNewMachine] = useState<Partial<Machine>>({
    status: MachineStatus.OPERATIONAL,
    location: FabLabLocation.TLE,
  });

  const orderedMachines = useMemo(() => sortMachines(machines), [machines]);
  const thumbs = useThumbnailUrls(thumbnailUrls, printerStatuses.map(p => (PRINTING.includes(p.state) ? p.job_meta?.thumb : null)));
  const filteredMachines = orderedMachines.filter(m =>
    m.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    m.model.toLowerCase().includes(searchTerm.toLowerCase())
  );
  // Réordonner : gestion du stock, sur la liste complète (pas pendant une recherche)
  const canManageOrder = currentUser.canManageStock && !!onReorderMachines && machines.length > 1;
  const canReorder = canManageOrder && !searchTerm.trim();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const nameOf = (id: string | number) => machines.find(m => m.id === id)?.name ?? '';
  const position = (id: string | number) => orderedMachines.findIndex(m => m.id === id) + 1;
  const announcements: Announcements = {
    onDragStart: ({ active }) => `${nameOf(active.id)} saisie, position ${position(active.id)} sur ${machines.length}.`,
    onDragOver: ({ active, over }) => !over ? `${nameOf(active.id)} hors de la liste.`
      : over.id === active.id ? `${nameOf(active.id)}, position ${position(active.id)} sur ${machines.length}.`
      : `${nameOf(active.id)} à la place de ${nameOf(over.id)}.`,
    onDragEnd: ({ active, over }) => over ? `${nameOf(active.id)} déposée à la place de ${nameOf(over.id)}.` : `${nameOf(active.id)} reposée.`,
    onDragCancel: ({ active }) => `Déplacement de ${nameOf(active.id)} annulé.`,
  };
  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id || !onReorderMachines) return;
    const changed = reorderMachines(machines, String(active.id), String(over.id));
    if (changed.length) onReorderMachines(changed);
  };

  const getStatusColor = (status: MachineStatus) => {
    switch (status) {
      case MachineStatus.OPERATIONAL:     return 'bg-emerald-100 text-emerald-800 border-emerald-200';
      case MachineStatus.MAINTENANCE_REQ: return 'bg-amber-100 text-amber-800 border-amber-200';
      case MachineStatus.IN_MAINTENANCE:  return 'bg-blue-100 text-blue-800 border-blue-200';
      case MachineStatus.BROKEN:          return 'bg-rose-100 text-rose-800 border-rose-200';
      default:                            return 'bg-gray-100 text-gray-800';
    }
  };

  const getStatusIcon = (status: MachineStatus) => {
    switch (status) {
      case MachineStatus.OPERATIONAL:     return <CheckCircle className="w-3.5 h-3.5" />;
      case MachineStatus.MAINTENANCE_REQ: return <AlertTriangle className="w-3.5 h-3.5" />;
      case MachineStatus.IN_MAINTENANCE:  return <PenTool className="w-3.5 h-3.5" />;
      case MachineStatus.BROKEN:          return <X className="w-3.5 h-3.5" />;
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMachine.name || !newMachine.model) return;
    onAddMachine({
      name:         newMachine.name,
      model:        newMachine.model,
      status:       newMachine.status || MachineStatus.OPERATIONAL,
      location:     newMachine.location || FabLabLocation.TLE,
      serialNumber: newMachine.serialNumber,
      image:        newMachine.images?.[0] ?? newMachine.image,
      images:       newMachine.images,
      notes:        newMachine.notes,
    });
    setIsModalOpen(false);
    setNewMachine({ status: MachineStatus.OPERATIONAL, location: FabLabLocation.TLE });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
            <Cpu className="w-6 h-6 text-indigo-600" />
            Parc Machines
          </h2>
          <p className="text-slate-500 text-sm">Gestion des équipements et suivi d'état.</p>
          {canManageOrder && (
            <p className="text-xs text-slate-400 mt-0.5 flex items-center gap-1">
              {canReorder
                ? <>Glissez une fiche par sa poignée <GripHorizontal className="w-3.5 h-3.5" aria-hidden="true" /> pour changer l'ordre.</>
                : <>Effacez la recherche pour changer l'ordre des fiches.</>}
            </p>
          )}
        </div>

        <div className="flex gap-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
            <input
              type="text"
              placeholder="Rechercher une machine..."
              className="pl-10 pr-4 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none w-full sm:w-64"
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
            />
          </div>
          {currentUser.canManageStock && (
            <button
              onClick={() => setIsModalOpen(true)}
              className="bg-slate-900 text-white px-4 py-2 rounded-lg flex items-center gap-2 hover:bg-slate-800 transition-colors shadow-lg shadow-slate-900/10"
            >
              <Plus className="w-4 h-4" />
              <span>Ajouter</span>
            </button>
          )}
        </div>
      </div>

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}
        accessibility={{ announcements, screenReaderInstructions: { draggable: "Pour déplacer une fiche, appuyez sur Espace, utilisez les flèches, puis Espace pour la déposer ou Échap pour annuler." } }}>
      <SortableContext items={filteredMachines.map(m => m.id)} strategy={rectSortingStrategy} disabled={!canReorder}>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {filteredMachines.length === 0 && (
          <div className="col-span-3 text-center py-16 text-slate-400">
            <Cpu className="w-12 h-12 mx-auto mb-3 opacity-20" />
            <p>Aucune machine enregistrée.</p>
          </div>
        )}
        {filteredMachines.map(machine => (
          <SortableCard key={machine.id} id={machine.id} label={machine.name} disabled={!canReorder}>
          {handle => (
          <div className="relative h-full bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden hover:shadow-md transition-shadow flex flex-col group">
            {handle}

            {/* Photo ou en-tête couleur */}
            {(machine.images?.[0] || machine.image) ? (
              <div className="relative h-40 bg-slate-100 overflow-hidden">
                <img src={machine.images?.[0] || machine.image} alt={machine.name} className="w-full h-full object-cover" />
                {(machine.images?.length ?? 0) > 1 && (
                  <span className="absolute bottom-2 left-2 px-1.5 py-0.5 bg-black/50 text-white text-xs rounded-full backdrop-blur-sm">
                    +{machine.images!.length - 1} photo{machine.images!.length > 2 ? 's' : ''}
                  </span>
                )}
                {/* Overlay : statut + édition */}
                <div className="absolute top-2 right-2 flex items-center gap-1.5">
                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold border backdrop-blur-sm bg-white/90 ${getStatusColor(machine.status)}`}>
                    {getStatusIcon(machine.status)}
                    {machine.status}
                  </span>
                  {currentUser.canManageStock && (
                    <button
                      onClick={() => onEditMachine?.(machine)}
                      className="p-1.5 bg-white/90 backdrop-blur-sm text-slate-600 hover:text-blue-600 rounded-lg border border-white/50 transition-colors"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className={`px-5 pt-5 pb-4 ${machine.status === MachineStatus.OPERATIONAL ? 'bg-gradient-to-br from-indigo-50 to-white' : 'bg-slate-50'}`}>
                <div className="flex justify-between items-start">
                  <div className={`p-3 rounded-xl ${machine.status === MachineStatus.OPERATIONAL ? 'bg-indigo-100 text-indigo-600' : 'bg-slate-200 text-slate-500'}`}>
                    <Cpu className="w-7 h-7" />
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border ${getStatusColor(machine.status)}`}>
                      {getStatusIcon(machine.status)}
                      {machine.status}
                    </span>
                    {currentUser.canManageStock && (
                      <button
                        onClick={() => onEditMachine?.(machine)}
                        className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Corps */}
            <div className="p-5 flex-1">
              <h3 className="text-base font-bold text-slate-800">{machine.name}</h3>
              <p className="text-sm text-slate-500 mb-1">{machine.model}</p>
              {(() => {
                const ps = matchPrinter(machine, printerStatuses, machines);
                if (!ps) return null;
                const cfg = LIVE_CFG[ps.state] ?? { label: ps.state, dot: 'bg-slate-400', text: 'text-slate-600' };
                return (
                  <div className="mb-2">
                  <div className="flex items-center gap-1.5">
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${cfg.dot}`} />
                    <span className={`text-[10px] font-semibold ${cfg.text}`}>
                      {cfg.label}
                      {ps.state === 'RUNNING' && ps.percent > 0 ? ` · ${ps.percent}%` : ''}
                      {ps.state === 'RUNNING' && ps.remaining_min > 0 ? ` · ~${ps.remaining_min} min` : ''}
                      {ps.job_name && PRINTING.includes(ps.state) ? ` · ${ps.job_name}` : ''}
                    </span>
                    {canSetCode && (
                      <button type="button" onClick={() => setCodePrinter(ps)}
                        title="Saisir le code d'accès de l'imprimante (après régénération sur son écran)"
                        className={ps.state === 'AUTH_ERROR'
                          ? 'ml-auto inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold bg-amber-500 text-white hover:bg-amber-600'
                          : 'ml-auto p-1 text-slate-300 hover:text-indigo-600 rounded'}>
                        <KeyRound className="w-3 h-3" />{ps.state === 'AUTH_ERROR' ? "Saisir le code d'accès" : ''}
                      </button>
                    )}
                  </div>
                  {ps.job_name && PRINTING.includes(ps.state) && (ps.job_meta?.thumb || objectsText(ps.job_meta)) && (
                    <div className="mt-1.5 flex items-center gap-2">
                      {ps.job_meta?.thumb && <PieceThumb url={thumbs[ps.job_meta.thumb]} meta={ps.job_meta} jobName={ps.job_name} size="sm" zoom />}
                      {objectsText(ps.job_meta) && <p className="text-[10px] text-slate-500 line-clamp-2 min-w-0" title={`Objets : ${objectsText(ps.job_meta)}`}>{objectsText(ps.job_meta)}</p>}
                    </div>
                  )}
                  {onPrinterCommand && <PrinterControls printer={ps} onCommand={onPrinterCommand} size="xs" />}
                  </div>
                );
              })()}
              <div className="space-y-1.5 text-sm text-slate-600">
                <div className="flex justify-between">
                  <span className="text-slate-400 text-xs">Emplacement</span>
                  <span className="font-medium text-xs">{machine.location}</span>
                </div>
                {machine.serialNumber && (
                  <div className="flex justify-between">
                    <span className="text-slate-400 text-xs">N° de série</span>
                    <span className="font-mono text-xs">{machine.serialNumber}</span>
                  </div>
                )}
                {machine.notes && (
                  <p className="text-xs text-slate-400 italic pt-1 truncate">{machine.notes}</p>
                )}
              </div>
            </div>

            {/* Pied */}
            <div className="p-4 bg-slate-50 border-t border-slate-100 flex gap-2">
              <button
                onClick={() => setDetailMachine(machine)}
                className="flex-1 py-2 px-3 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200 rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2 shadow-sm"
              >
                <BookOpen className="w-4 h-4" /> Détails
              </button>
              <button
                onClick={() => onRequestMaintenance(machine.id)}
                className="p-2 bg-white text-slate-400 hover:text-amber-600 hover:bg-amber-50 border border-slate-200 rounded-lg transition-colors shadow-sm"
                title="Signaler une maintenance"
              >
                <PenTool className="w-4 h-4" />
              </button>
              <button
                onClick={() => onShowQR?.(machine)}
                className="p-2 bg-white text-slate-400 hover:text-violet-600 hover:bg-violet-50 border border-slate-200 rounded-lg transition-colors shadow-sm"
                title="Afficher le QR code"
              >
                <QrCode className="w-4 h-4" />
              </button>
              {currentUser.canManageStock && (
                <button
                  onClick={() => onDeleteMachine(machine.id)}
                  className="p-2 bg-white text-slate-400 hover:text-rose-600 hover:bg-rose-50 border border-slate-200 rounded-lg transition-colors shadow-sm"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
          )}
          </SortableCard>
        ))}
      </div>
      </SortableContext>
      </DndContext>

      <MachineDetailModal isOpen={!!detailMachine} machine={detailMachine} onClose={() => setDetailMachine(null)} />

      {/* Modal Ajouter machine */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden">
            <div className="p-6 border-b border-slate-100 flex justify-between items-center">
              <h3 className="font-bold text-lg text-slate-800 flex items-center gap-2">
                <Cpu className="w-5 h-5 text-indigo-600" /> Ajouter une machine
              </h3>
              <button onClick={() => setIsModalOpen(false)}>
                <X className="w-5 h-5 text-slate-400 hover:text-slate-600" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto max-h-[70vh]">

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Nom</label>
                <input required type="text"
                  className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                  value={newMachine.name || ''}
                  onChange={e => setNewMachine({ ...newMachine, name: e.target.value })}
                  placeholder="Ex : Imprimante 3D #1" />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Modèle</label>
                  <input required type="text"
                    className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                    value={newMachine.model || ''}
                    onChange={e => setNewMachine({ ...newMachine, model: e.target.value })}
                    placeholder="Ex : Prusa MK3S" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Emplacement</label>
                  <select
                    className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none bg-white"
                    value={newMachine.location}
                    onChange={e => setNewMachine({ ...newMachine, location: e.target.value })}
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
                  value={newMachine.serialNumber || ''}
                  onChange={e => setNewMachine({ ...newMachine, serialNumber: e.target.value })} />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Notes / Description</label>
                <textarea rows={2}
                  className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none resize-none"
                  value={newMachine.notes || ''}
                  onChange={e => setNewMachine({ ...newMachine, notes: e.target.value })}
                  placeholder="Caractéristiques, instructions, fournisseur..." />
              </div>

              {/* Photos */}
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1 flex items-center gap-2">
                  <ImagePlus className="w-4 h-4 text-slate-400" /> Photos (optionnel)
                </label>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={e => {
                    const files = Array.from(e.target.files || []);
                    const existing = newMachine.images || (newMachine.image ? [newMachine.image] : []);
                    let collected = [...existing];
                    files.forEach(file => {
                      resizeImage(file, dataUrl => {
                        collected = [...collected, dataUrl];
                        setNewMachine(prev => ({ ...prev, images: collected, image: collected[0] }));
                      });
                    });
                    e.target.value = '';
                  }}
                  className="w-full text-sm text-slate-500 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-slate-100 file:text-slate-700 hover:file:bg-slate-200 cursor-pointer"
                />
                {(newMachine.images?.length || newMachine.image) ? (
                  <div className="flex flex-wrap gap-2 mt-2">
                    {(newMachine.images || [newMachine.image!]).map((src, idx) => (
                      <div key={idx} className="relative">
                        <img src={src} alt={`Aperçu ${idx + 1}`} className="h-20 w-20 rounded-lg object-cover border border-slate-200" />
                        <button type="button"
                          onClick={() => {
                            const next = (newMachine.images || [newMachine.image!]).filter((_, i) => i !== idx);
                            setNewMachine(prev => ({ ...prev, images: next, image: next[0] }));
                          }}
                          className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-rose-500 text-white rounded-full flex items-center justify-center hover:bg-rose-600">
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>

              <div className="pt-4 flex justify-end gap-3 border-t border-slate-100">
                <button type="button" onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 border border-slate-200 rounded-lg text-slate-600 hover:bg-slate-50">Annuler</button>
                <button type="submit"
                  className="px-6 py-2 bg-slate-900 text-white rounded-lg hover:bg-slate-800 font-semibold">Ajouter</button>
              </div>
            </form>
          </div>
        </div>
      )}
      {codePrinter && onSetAccessCode && (
        <AccessCodeModal
          printerName={codePrinter.name}
          authError={codePrinter.state === 'AUTH_ERROR'}
          onSave={code => onSetAccessCode(codePrinter.serial, code)}
          onClose={() => setCodePrinter(null)}
        />
      )}
    </div>
  );
};

export default MachineList;
