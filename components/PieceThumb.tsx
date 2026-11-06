import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Box, X, Clock, Weight } from 'lucide-react';
import { JobMeta } from '../types';
import { modelTitle, objectsTotal, plateText } from '../services/jobMeta';

// Pièce imprimée : vignette du plateau dessinée par Bambu Studio (lue par le pont dans le fichier
// de l'impression) et liste des objets.

const SIZES = { xs: 'w-9 h-9', sm: 'w-12 h-12', md: 'w-16 h-16', lg: 'w-24 h-24' } as const;
const FRAME = 'shrink-0 rounded-lg border border-slate-200 bg-gradient-to-b from-white to-slate-100 overflow-hidden flex items-center justify-center';

const fmtMin = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`);

/** Objets du plateau en pastilles : « roue ×2 », « axe · 1 annulé ». */
export const JobObjects: React.FC<{ meta?: JobMeta | null; className?: string }> = ({ meta, className = '' }) => {
  const objs = meta?.objects ?? [];
  if (!objs.length) return null;
  const extra = objectsTotal(meta) - objs.reduce((n, o) => n + o.count, 0);
  return (
    <ul className={`flex flex-wrap gap-1.5 ${className}`} aria-label="Objets du plateau">
      {objs.map(o => (
        <li key={o.name} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-xs text-slate-700 max-w-full">
          <span className="truncate">{o.name}</span>
          {o.count > 1 && <span className="font-semibold tabular-nums">×{o.count}</span>}
          {!!o.skipped && <span className="text-amber-700 font-medium">· {o.skipped} annulé{o.skipped > 1 ? 's' : ''}</span>}
        </li>
      ))}
      {extra > 0 && <li className="px-2 py-0.5 text-xs text-slate-400">+ {extra} autre{extra > 1 ? 's' : ''}</li>}
    </ul>
  );
};

/** Fenêtre « pièce imprimée » : grande vignette, titre, plateau, objets, durée et masse prévues. */
const PiecePreview: React.FC<{ url: string; meta?: JobMeta | null; jobName?: string | null; onClose: () => void }> = ({ url, meta, jobName, onClose }) => {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const btnRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    btnRef.current?.focus();
    // Échap ferme cette fenêtre seulement (pas la fiche ouverte en dessous)
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); closeRef.current(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  const title = modelTitle(jobName, meta);
  const plate = plateText(meta);
  return createPortal(
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={`Pièce : ${jobName || 'sans nom'}`} onClick={e => e.stopPropagation()}
        className="bg-white rounded-xl shadow-2xl w-full max-w-md max-h-[92vh] overflow-y-auto">
        <div className="p-4 flex items-start justify-between gap-3 border-b border-slate-100">
          <div className="min-w-0">
            <p className="font-bold text-slate-800 truncate">{jobName || 'Pièce sans nom'}</p>
            {title && <p className="text-xs text-slate-500 truncate">Modèle : {title}{meta?.designer ? ` — ${meta.designer}` : ''}</p>}
            {plate && <p className="text-xs text-slate-400">{plate}</p>}
          </div>
          <button ref={btnRef} type="button" onClick={onClose} className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg" aria-label="Fermer"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-4 space-y-3">
          <div className={`${FRAME} w-full aspect-square`}>
            <img src={url} alt={`Vignette du plateau : ${jobName || 'pièce'}`} className="w-full h-full object-contain" />
          </div>
          <JobObjects meta={meta} />
          {(meta?.prediction_min || meta?.weight_g) && (
            <p className="text-xs text-slate-500 flex flex-wrap gap-x-3 gap-y-1">
              {meta?.prediction_min ? <span className="inline-flex items-center gap-1"><Clock className="w-3 h-3" /> {fmtMin(meta.prediction_min)} prévues</span> : null}
              {meta?.weight_g ? <span className="inline-flex items-center gap-1"><Weight className="w-3 h-3" /> {String(meta.weight_g).replace('.', ',')} g prévus</span> : null}
            </p>
          )}
          <p className="text-[11px] text-slate-400">Vignette dessinée par le trancheur (Bambu Studio) au moment de l'envoi à l'imprimante.</p>
        </div>
      </div>
    </div>,
    document.body,
  );
};

interface PieceThumbProps {
  url?: string | null;            // lien signé de la vignette
  meta?: JobMeta | null;
  jobName?: string | null;
  size?: keyof typeof SIZES;
  /** Clic : agrandir la vignette (sinon décorative : le clic passe à l'élément parent) */
  zoom?: boolean;
  /** Sans vignette : afficher une icône à la place (colonnes alignées) */
  placeholder?: boolean;
  className?: string;
}

/** Vignette du plateau imprimé. */
export const PieceThumb: React.FC<PieceThumbProps> = ({ url, meta, jobName, size = 'sm', zoom = false, placeholder = false, className = '' }) => {
  const [open, setOpen] = useState(false);
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [url]);
  const cls = `${FRAME} ${SIZES[size]} ${className}`;
  if (!url || broken) {
    return placeholder ? <span className={cls} aria-hidden="true"><Box className="w-1/2 h-1/2 text-slate-300" /></span> : null;
  }
  const img = <img src={url} alt={`Vignette : ${jobName || 'pièce'}`} loading="lazy" onError={() => setBroken(true)} className="w-full h-full object-contain" />;
  if (!zoom) return <span className={cls}>{img}</span>;
  return (
    <>
      <button type="button" className={`${cls} hover:ring-2 hover:ring-indigo-300 focus:ring-2 focus:ring-indigo-500 outline-none cursor-zoom-in`}
        onClick={e => { e.stopPropagation(); setOpen(true); }} title="Agrandir la vignette" aria-label={`Agrandir la vignette de ${jobName || 'la pièce'}`}>
        {img}
      </button>
      {open && <PiecePreview url={url} meta={meta} jobName={jobName} onClose={() => setOpen(false)} />}
    </>
  );
};

export default PieceThumb;
