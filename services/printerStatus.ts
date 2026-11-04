import { useCallback, useEffect, useState } from 'react';
import { SupabaseClient } from '@supabase/supabase-js';
import { PrinterStatus } from '../types';

// Le pont Raspberry (tools/raspberry) réécrit chaque imprimante au moins toutes les 60 s.
// Au-delà de 3 min sans mise à jour, le pont est considéré hors ligne.
export const BRIDGE_STALE_MS = 3 * 60 * 1000;
const POLL_MS = 60_000;
const MAX_SKEW_MS = 60 * 60 * 1000;

export const isStatusStale = (p: PrinterStatus, now = Date.now()) =>
  now - new Date(p.updated_at).getTime() > BRIDGE_STALE_MS;

// Un statut périmé ne doit pas laisser croire qu'une impression est en cours
export const withStaleAsOffline = (list: PrinterStatus[], now = Date.now()): PrinterStatus[] =>
  list.map(p => isStatusStale(p, now) ? { ...p, state: 'OFFLINE', percent: 0, remaining_min: 0 } : p);

// Décalage d'horloge de cet appareil : `updated_at` vient d'être posé par le pont quand l'événement
// arrive en direct, l'écart mesure donc l'avance (ou le retard) de l'horloge locale.
export const measureSkew = (updatedAt: string, receivedAt = Date.now()): number | null => {
  const skew = receivedAt - new Date(updatedAt).getTime();
  return Number.isFinite(skew) && Math.abs(skew) < MAX_SKEW_MS ? skew : null;
};

export const upsertStatus = (list: PrinterStatus[], updated: PrinterStatus): PrinterStatus[] => {
  const idx = list.findIndex(p => p.serial === updated.serial);
  if (idx < 0) return [...list, updated];
  const next = [...list];
  next[idx] = updated;
  return next;
};

// Horloge qui se met à jour régulièrement, pour réévaluer la fraîcheur des statuts
export const useNow = (intervalMs = 30_000) => {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
};

/**
 * Statuts des imprimantes, en direct (Realtime) et robustes :
 * rechargés au retour sur l'onglet, à chaque (re)connexion Realtime et toutes les minutes,
 * fraîcheur évaluée en corrigeant le décalage d'horloge de l'appareil.
 */
export const usePrinterStatuses = (supabase: SupabaseClient | null | undefined, enabled: boolean, channelName: string) => {
  const [rows, setRows] = useState<PrinterStatus[]>([]);
  const [skewMs, setSkewMs] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const now = useNow();

  const reload = useCallback(async () => {
    if (!supabase) return;
    setRefreshing(true);
    const { data } = await supabase.from('printer_status').select('*');
    if (data) setRows(data);
    setRefreshing(false);
  }, [supabase]);

  useEffect(() => {
    if (!supabase || !enabled) return;
    reload();
    const channel = supabase
      .channel(channelName)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'printer_status' }, (payload) => {
        const updated = payload.new as PrinterStatus;
        const skew = measureSkew(updated.updated_at);
        if (skew !== null) setSkewMs(skew);
        setRows(prev => upsertStatus(prev, updated));
      })
      // Après une coupure, les événements manqués ne sont pas rejoués : on relit la table
      .subscribe(status => { if (status === 'SUBSCRIBED') reload(); });
    const onVisible = () => { if (!document.hidden) reload(); };
    document.addEventListener('visibilitychange', onVisible);
    const poll = setInterval(() => { if (!document.hidden) reload(); }, POLL_MS);
    return () => {
      channel.unsubscribe();
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(poll);
    };
  }, [supabase, enabled, channelName, reload]);

  const serverNow = now - skewMs;
  return {
    rows,
    live: withStaleAsOffline(rows, serverNow),
    bridgeDown: rows.length > 0 && rows.every(p => isStatusStale(p, serverNow)),
    lastUpdate: rows.length ? new Date(Math.max(...rows.map(p => new Date(p.updated_at).getTime()))) : null,
    reload,
    refreshing,
  };
};
