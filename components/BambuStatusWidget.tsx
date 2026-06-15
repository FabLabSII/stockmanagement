import React, { useEffect, useState, useRef, useCallback } from 'react';
import { SupabaseClient } from '@supabase/supabase-js';
import { Printer, RefreshCw, WifiOff } from 'lucide-react';

interface PrinterStatus {
  serial: string;
  name: string;
  state: string;
  percent: number;
  remaining_min: number;
  nozzle_temp: number;
  bed_temp: number;
  updated_at: string;
}

const STATE_CFG: Record<string, { label: string; dot: string; text: string; bg: string }> = {
  IDLE:    { label: 'Libre',          dot: 'bg-emerald-400',              text: 'text-emerald-700', bg: 'bg-emerald-50 border-emerald-100' },
  FINISH:  { label: 'Libre',          dot: 'bg-emerald-400',              text: 'text-emerald-700', bg: 'bg-emerald-50 border-emerald-100' },
  RUNNING: { label: 'En impression',  dot: 'bg-blue-400 animate-pulse',   text: 'text-blue-700',    bg: 'bg-blue-50 border-blue-100'       },
  PAUSED:  { label: 'En pause',       dot: 'bg-amber-400',                text: 'text-amber-700',   bg: 'bg-amber-50 border-amber-100'     },
  FAILED:  { label: 'Erreur',         dot: 'bg-rose-400',                 text: 'text-rose-700',    bg: 'bg-rose-50 border-rose-100'       },
  PREPARE: { label: 'Préparation',    dot: 'bg-violet-400 animate-pulse', text: 'text-violet-700',  bg: 'bg-violet-50 border-violet-100'   },
  OFFLINE: { label: 'Hors ligne',     dot: 'bg-slate-300',                text: 'text-slate-400',   bg: 'bg-slate-50 border-slate-100'     },
};

const REFRESH_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

interface BambuStatusWidgetProps {
  supabase: SupabaseClient;
}

const BambuStatusWidget: React.FC<BambuStatusWidgetProps> = ({ supabase }) => {
  const [printers, setPrinters]       = useState<PrinterStatus[]>([]);
  const [refreshing, setRefreshing]   = useState(false);
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null);
  const [triggerError, setTriggerError] = useState(false);
  const intervalRef = useRef<ReturnType<typeof setInterval>>();
  const refreshingTimerRef = useRef<ReturnType<typeof setTimeout>>();

  const triggerRefresh = useCallback(async () => {
    setRefreshing(true);
    setTriggerError(false);
    try {
      await supabase.functions.invoke('trigger-bambu-refresh');
      // Le spinner s'éteindra quand Realtime pousse une mise à jour (~60s)
      // Fallback : reset après 90s au max
      clearTimeout(refreshingTimerRef.current);
      refreshingTimerRef.current = setTimeout(() => setRefreshing(false), 90_000);
    } catch {
      setRefreshing(false);
      setTriggerError(true);
    }
  }, [supabase]);

  useEffect(() => {
    // Charger le dernier état connu immédiatement
    supabase
      .from('printer_status')
      .select('*')
      .then(({ data }) => { if (data?.length) setPrinters(data); });

    // Souscription Realtime
    const channel = supabase
      .channel('bambu-printer-status')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'printer_status' },
        (payload) => {
          const updated = payload.new as PrinterStatus;
          setPrinters(prev => {
            const idx = prev.findIndex(p => p.serial === updated.serial);
            if (idx >= 0) {
              const next = [...prev];
              next[idx] = updated;
              return next;
            }
            return [...prev, updated];
          });
          setRefreshing(false);
          clearTimeout(refreshingTimerRef.current);
          setLastRefresh(new Date());
        }
      )
      .subscribe();

    // Déclencher au chargement du dashboard
    triggerRefresh();

    // Relancer toutes les 5 minutes si la page est visible
    intervalRef.current = setInterval(() => {
      if (!document.hidden) triggerRefresh();
    }, REFRESH_INTERVAL_MS);

    // Relancer quand l'onglet redevient visible
    const onVisible = () => { if (!document.hidden) triggerRefresh(); };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      channel.unsubscribe();
      clearInterval(intervalRef.current);
      clearTimeout(refreshingTimerRef.current);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  if (!printers.length && !refreshing) return null;

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
      {/* En-tête */}
      <div className="flex items-center justify-between mb-3">
        <p className="text-[10px] font-black uppercase tracking-[0.18em] text-slate-400 flex items-center gap-1.5">
          <Printer className="w-3 h-3" /> Imprimantes 3D — Statut live
        </p>
        <div className="flex items-center gap-2">
          {triggerError && (
            <span className="flex items-center gap-1 text-[10px] text-rose-400">
              <WifiOff className="w-3 h-3" /> Impossible de contacter GitHub
            </span>
          )}
          {refreshing && !triggerError && (
            <span className="flex items-center gap-1 text-[10px] text-slate-400 animate-pulse">
              <RefreshCw className="w-3 h-3 animate-spin" /> Actualisation…
            </span>
          )}
          {lastRefresh && !refreshing && (
            <span className="text-[10px] text-slate-300">
              {lastRefresh.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
            </span>
          )}
          <button
            onClick={triggerRefresh}
            disabled={refreshing}
            className="p-1 rounded-lg text-slate-300 hover:text-slate-500 hover:bg-slate-100 transition-colors disabled:opacity-30"
            title="Forcer l'actualisation"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Cartes imprimantes */}
      <div className="flex flex-wrap gap-3">
        {printers.length === 0 && refreshing ? (
          <div className="text-xs text-slate-400 italic py-1 px-2">
            Récupération du statut en cours (~60s)…
          </div>
        ) : (
          printers.map(p => {
            const cfg = STATE_CFG[p.state] ?? STATE_CFG.OFFLINE;
            return (
              <div key={p.serial}
                className={`flex items-start gap-3 rounded-xl px-4 py-3 border min-w-[210px] flex-1 ${cfg.bg}`}>
                <span className={`w-2.5 h-2.5 rounded-full mt-1 shrink-0 ${cfg.dot}`} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-slate-800 truncate">{p.name}</p>
                  <p className={`text-xs font-semibold ${cfg.text}`}>{cfg.label}</p>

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
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

export default BambuStatusWidget;
