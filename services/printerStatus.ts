import { useEffect, useState } from 'react';
import { PrinterStatus } from '../types';

// Le pont Raspberry (tools/raspberry) réécrit chaque imprimante au moins toutes les 60 s.
// Au-delà de 3 min sans mise à jour, le pont est considéré hors ligne.
export const BRIDGE_STALE_MS = 3 * 60 * 1000;

export const isStatusStale = (p: PrinterStatus, now = Date.now()) =>
  now - new Date(p.updated_at).getTime() > BRIDGE_STALE_MS;

// Un statut périmé ne doit pas laisser croire qu'une impression est en cours
export const withStaleAsOffline = (list: PrinterStatus[], now = Date.now()): PrinterStatus[] =>
  list.map(p => isStatusStale(p, now) ? { ...p, state: 'OFFLINE', percent: 0, remaining_min: 0 } : p);

// Horloge qui se met à jour régulièrement, pour réévaluer la fraîcheur des statuts
export const useNow = (intervalMs = 30_000) => {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
};
