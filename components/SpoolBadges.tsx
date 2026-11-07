import React from 'react';
import { AmsSpool, FilamentUse } from '../types';
import { spoolName } from '../services/filamentStock';

// Pastille de couleur d'une bobine (gris hachuré si la couleur est inconnue)
export const SpoolDot: React.FC<{ color: string | null; className?: string }> = ({ color, className = 'w-3 h-3' }) => (
  <span
    className={`inline-block rounded-full border border-black/15 shrink-0 ${className}`}
    style={color ? { backgroundColor: `#${color}` } : { background: 'repeating-linear-gradient(45deg,#cbd5e1 0 2px,#f1f5f9 2px 4px)' }}
    aria-hidden="true"
  />
);


// Bobines chargées dans l'AMS d'une imprimante (tableau de bord)
export const AmsSpools: React.FC<{ spools: AmsSpool[] }> = ({ spools }) => (
  <div className="mt-2 flex flex-wrap gap-1" aria-label="Bobines chargées">
    {spools.map(s => (
      <span key={s.slot}
        title={`${s.slot} · ${spoolName(s)}${!!s.remain && s.remain > 0 ? ` · ${s.remain} % restant` : ' · niveau inconnu (support externe, bobine sans puce RFID ou option AMS « Mise à jour de la capacité restante » désactivée)'}${s.active ? ' · en cours d\'utilisation' : ''}`}
        className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] bg-white/70 ${s.active ? 'border-slate-500 font-semibold text-slate-700' : 'border-slate-200 text-slate-500'}`}>
        <SpoolDot color={s.color} className="w-2.5 h-2.5" />
        <span className="font-mono">{s.slot}</span>
        <span className="truncate max-w-[80px]">{s.type}</span>
        {!!s.remain && s.remain > 0 && <span className="tabular-nums text-slate-400">{s.remain}%</span>}
      </span>
    ))}
  </div>
);

const SOURCE_LABEL = (source: string | null) =>
  source === 'ams' ? 'estimé d\'après le % de la bobine RFID'
    : source?.startsWith('gcode') ? `filament réellement poussé jusqu'à la couche ${source.match(/couche (\d+\/\d+)/)?.[1] ?? 'atteinte'} (G-code)`
    : source?.startsWith('fichier') ? `d'après le fichier de l'impression${source.includes('%') ? `, au prorata de l'avancement ${source.slice(source.indexOf('('))}` : ''}`
    : 'non mesuré : à saisir';

const fmtG = (g: number) => `${g.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} g`;

// Bobines utilisées par une impression archivée (fiche de l'impression)
export const FilamentUsage: React.FC<{ entries: FilamentUse[] }> = ({ entries }) => (
  <ul className="space-y-1.5" aria-label="Bobines utilisées">
    {entries.map((e, i) => (
      <li key={`${e.slot}-${i}`} className="flex items-center gap-2 text-sm text-slate-700">
        <SpoolDot color={e.color} />
        <span className="min-w-0 flex-1 truncate">
          {e.slot && <span className="inline-block mr-1.5 px-1.5 rounded bg-slate-200/70 text-slate-600 font-mono text-xs" title={e.slot === 'Ext' ? 'Support externe' : `Logement ${e.slot} de l'AMS`}>{e.slot}</span>}
          {spoolName(e)}
          {e.uuid ? <span className="text-[10px] text-slate-400"> · RFID</span> : null}
        </span>
        <span className="text-right">
          <span className={`font-semibold tabular-nums ${e.used_g == null ? 'text-amber-600' : ''}`}>
            {e.used_g != null ? `${e.source === 'ams' ? '≈ ' : ''}${fmtG(e.used_g)}` : '—'}
          </span>
          {e.used_m != null && <span className="text-xs text-slate-400 tabular-nums"> · {e.used_m.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} m</span>}
          <span className="block text-[10px] text-slate-400">{SOURCE_LABEL(e.source)}
            {e.remain_start != null && e.remain_end != null ? ` · bobine ${e.remain_start} % → ${e.remain_end} %` : ''}</span>
        </span>
      </li>
    ))}
  </ul>
);
