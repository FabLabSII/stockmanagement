import React from 'react';
import { SupabaseClient } from '@supabase/supabase-js';
import { Printer, RefreshCw, WifiOff, Box } from 'lucide-react';
import { usePrinterStatuses, ACTIVE_PRINT_STATES, CommandOutcome, PrinterCommand } from '../services/printerStatus';
import PrinterControls from './PrinterControls';
import { AmsSpools } from './SpoolBadges';

const STATE_CFG: Record<string, { label: string; dot: string; text: string; bg: string }> = {
  IDLE:    { label: 'Libre',          dot: 'bg-emerald-400',              text: 'text-emerald-700', bg: 'bg-emerald-50 border-emerald-100' },
  FINISH:  { label: 'Libre',          dot: 'bg-emerald-400',              text: 'text-emerald-700', bg: 'bg-emerald-50 border-emerald-100' },
  RUNNING: { label: 'En impression',  dot: 'bg-blue-400 animate-pulse',   text: 'text-blue-700',    bg: 'bg-blue-50 border-blue-100'       },
  PAUSED:  { label: 'En pause',       dot: 'bg-amber-400',                text: 'text-amber-700',   bg: 'bg-amber-50 border-amber-100'     },
  FAILED:  { label: 'Erreur',         dot: 'bg-rose-400',                 text: 'text-rose-700',    bg: 'bg-rose-50 border-rose-100'       },
  PREPARE: { label: 'Préparation',    dot: 'bg-violet-400 animate-pulse', text: 'text-violet-700',  bg: 'bg-violet-50 border-violet-100'   },
  SLICING: { label: 'Préparation',    dot: 'bg-violet-400 animate-pulse', text: 'text-violet-700',  bg: 'bg-violet-50 border-violet-100'   },
  INIT:    { label: 'Démarrage',      dot: 'bg-violet-400 animate-pulse', text: 'text-violet-700',  bg: 'bg-violet-50 border-violet-100'   },
  OFFLINE: { label: 'Hors ligne',     dot: 'bg-slate-300',                text: 'text-slate-400',   bg: 'bg-slate-50 border-slate-100'     },
  AUTH_ERROR: { label: "🔑 Code d'accès changé", dot: 'bg-amber-500',     text: 'text-amber-700',   bg: 'bg-amber-50 border-amber-200'     },
};
// État que FabStock ne connaît pas encore : l'imprimante est en ligne, on affiche l'état brut
const unknownCfg = (state: string) => ({ label: state, dot: 'bg-slate-400', text: 'text-slate-600', bg: 'bg-slate-50 border-slate-200' });

interface BambuStatusWidgetProps {
  supabase: SupabaseClient;
  /** Pilotage (Admin seulement) : absent pour les autres rôles */
  onCommand?: (serial: string, command: PrinterCommand) => Promise<CommandOutcome>;
}

// Statuts écrits en continu par le pont Raspberry du FabLab (tools/raspberry), reçus en Realtime
const BambuStatusWidget: React.FC<BambuStatusWidgetProps> = ({ supabase, onCommand }) => {
  const { rows, live: printers, bridgeDown, lastUpdate, reload, refreshing } =
    usePrinterStatuses(supabase, true, 'bambu-printer-status');

  if (!rows.length || !lastUpdate) return null;

  const fmt = (d: Date) => d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
      {/* En-tête */}
      <div className="flex items-center justify-between mb-3">
        <p className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 flex items-center gap-1.5">
          <Printer className="w-3 h-3" /> Imprimantes 3D — Statut live
        </p>
        <div className="flex items-center gap-2">
          {bridgeDown ? (
            <span className="flex items-center gap-1 text-[10px] text-rose-400" title="Le Raspberry Pi du FabLab n'envoie plus de données">
              <WifiOff className="w-3 h-3" /> Pont FabLab hors ligne depuis le {fmt(lastUpdate)}
            </span>
          ) : (
            <span className="text-[10px] text-slate-300">
              {lastUpdate.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
            </span>
          )}
          <button
            onClick={reload}
            disabled={refreshing}
            className="p-1 rounded-lg text-slate-300 hover:text-slate-500 hover:bg-slate-100 transition-colors disabled:opacity-30"
            title="Recharger"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Cartes imprimantes */}
      <div className="flex flex-wrap gap-3">
        {printers.map(p => {
            const cfg = STATE_CFG[p.state] ?? unknownCfg(p.state);
            return (
              <div key={p.serial}
                className={`flex items-start gap-3 rounded-xl px-4 py-3 border min-w-[210px] flex-1 ${cfg.bg}`}>
                <span className={`w-2.5 h-2.5 rounded-full mt-1 shrink-0 ${cfg.dot}`} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-slate-800 truncate">{p.name}</p>
                  <p className={`text-xs font-semibold ${cfg.text}`}>{cfg.label}</p>
                  {p.state === 'AUTH_ERROR' && (
                    <p className="text-[11px] text-amber-700 mt-0.5">Un Admin doit saisir le nouveau code : Machines → fiche de l'imprimante</p>
                  )}
                  {p.job_name && p.state !== 'OFFLINE' && (
                    <p
                      className={`text-[11px] mt-0.5 flex items-center gap-1 truncate ${ACTIVE_PRINT_STATES.includes(p.state) ? 'text-slate-700 font-medium' : 'text-slate-400'}`}
                      title={ACTIVE_PRINT_STATES.includes(p.state) ? 'Pièce en cours' : 'Dernière pièce imprimée'}
                    >
                      <Box className="w-3 h-3 shrink-0" />
                      <span className="truncate">{ACTIVE_PRINT_STATES.includes(p.state) ? '' : 'Dernière : '}{p.job_name}</span>
                    </p>
                  )}

                  {p.state === 'RUNNING' && (
                    <div className="mt-1.5 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-1.5 bg-white/60 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-blue-400 rounded-full transition-all duration-500"
                            style={{ width: `${p.percent}%` }}
                          />
                        </div>
                        <span className="text-[10px] font-mono text-blue-600 tabular-nums">{p.percent}%</span>
                      </div>
                      {p.remaining_min > 0 && (
                        <p className="text-[10px] text-blue-500">
                          ≈ {p.remaining_min} min restantes
                        </p>
                      )}
                    </div>
                  )}

                  {(p.nozzle_temp > 0 || p.bed_temp > 0) && p.state !== 'OFFLINE' && (
                    <p className="text-[10px] text-slate-400 mt-1">
                      Buse {p.nozzle_temp.toFixed(0)}°C · Plateau {p.bed_temp.toFixed(0)}°C
                    </p>
                  )}
                  {!!p.ams?.length && p.state !== 'OFFLINE' && <AmsSpools spools={p.ams} />}
                  {onCommand && !bridgeDown && <PrinterControls printer={p} onCommand={onCommand} />}
                </div>
              </div>
            );
          })}
      </div>
    </div>
  );
};

export default BambuStatusWidget;
