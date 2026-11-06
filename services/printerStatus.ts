import { useCallback, useEffect, useState } from 'react';
import { SupabaseClient } from '@supabase/supabase-js';
import { PrinterStatus, PrintJob, PrintJobDetails, StockDeduction } from '../types';
import { MAX_PRINT_PHOTOS, PRINT_PHOTOS_BUCKET, photoPath } from './printJobs';
import { signThumbnails, THUMBS_BUCKET } from './jobMeta';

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

// Le pont publie cet état quand l'imprimante refuse son code d'accès (régénéré sur l'écran)
export const AUTH_ERROR_STATE = 'AUTH_ERROR';

/** Enregistre le nouveau code d'accès d'une imprimante (Admin) ; renvoie un message d'erreur ou null. */
export const setPrinterAccessCode = async (supabase: SupabaseClient | null | undefined, serial: string, code: string): Promise<string | null> => {
  if (!supabase) return 'Supabase non configuré';
  const { error } = await supabase.rpc('set_printer_access_code', { p_serial: serial, p_code: code });
  if (!error) return null;
  if (error.code === 'PGRST202') return 'Fonction absente : appliquer la migration 20261104150000_printer_access_codes.sql';
  return error.message;
};

// ─── Pilotage des imprimantes (Admin) ─────────────────────────────────────────
// FabStock enregistre la commande (fonction send_printer_command) ; le pont Raspberry la lit
// toutes les 5 s, la transmet à l'imprimante et note le résultat dans printer_commands.
export type PrinterCommand = 'pause' | 'resume' | 'stop' | 'light_on' | 'light_off';

export const COMMAND_LABEL: Record<PrinterCommand, string> = {
  pause: 'Mise en pause', resume: 'Reprise', stop: 'Arrêt',
  light_on: 'Éclairage allumé', light_off: 'Éclairage éteint',
};

export interface CommandOutcome { ok: boolean; text: string }

/** Commandes possibles selon l'état affiché de l'imprimante */
export const availableCommands = (p: PrinterStatus): PrinterCommand[] => {
  if (p.state === 'OFFLINE' || p.state === 'AUTH_ERROR') return [];
  const out: PrinterCommand[] = [];
  if (p.state === 'RUNNING') out.push('pause');
  if (p.state === 'PAUSED') out.push('resume');
  if (['RUNNING', 'PAUSED', 'PREPARE', 'SLICING'].includes(p.state)) out.push('stop');
  if (p.light === 'on') out.push('light_off');
  if (p.light === 'off') out.push('light_on');
  return out;
};

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export const sendPrinterCommand = async (
  supabase: SupabaseClient | null | undefined, serial: string, command: PrinterCommand,
  { timeoutMs = 30_000, intervalMs = 1_500 } = {},
): Promise<CommandOutcome> => {
  if (!supabase) return { ok: false, text: 'Supabase non configuré' };
  const { data: id, error } = await supabase.rpc('send_printer_command', { p_serial: serial, p_command: command });
  if (error) {
    if (error.code === 'PGRST202') return { ok: false, text: 'Pilotage non activé : appliquer la migration 20261105130000_printer_commands.sql' };
    return { ok: false, text: error.message };
  }
  const label = COMMAND_LABEL[command];
  const deadline = Date.now() + timeoutMs;
  let status = 'pending';
  while (Date.now() < deadline) {
    await sleep(intervalMs);
    const { data } = await supabase.from('printer_commands').select('status, error').eq('id', id).maybeSingle();
    if (!data) continue;
    status = data.status;
    if (status === 'done') return { ok: true, text: `${label} : confirmée par l'imprimante` };
    if (status === 'failed' || status === 'expired') return { ok: false, text: `${label} : ${data.error ?? 'échec'}` };
  }
  if (status === 'sent') return { ok: true, text: `${label} : transmise à l'imprimante (sans confirmation de sa part)` };
  return { ok: false, text: `${label} : le pont FabLab n'a pas pris la commande en charge (hors ligne ?). Elle sera annulée dans 2 minutes si le pont ne répond pas.` };
};

// États pendant lesquels le nom de la pièce désigne une impression en cours
export const ACTIVE_PRINT_STATES = ['RUNNING', 'PAUSED', 'PREPARE', 'SLICING', 'INIT'];

export const PRINT_RESULT_LABEL: Record<PrintJob['result'], string> = {
  finished: 'Terminée', failed: 'Échouée', cancelled: 'Annulée',
};

export interface PrintArchive {
  jobs: PrintJob[];
  /** Enregistre les informations complétées (projet, classe, élèves, matière, masse, remarques) */
  saveDetails: (job: PrintJob, details: PrintJobDetails, by: string) => Promise<string | null>;
  /** Ajoute des photos (redimensionnées en JPEG) ; renvoie un message d'erreur ou null */
  addPhotos: (job: PrintJob, files: File[], by: string) => Promise<string | null>;
  removePhoto: (job: PrintJob, path: string, by: string) => Promise<string | null>;
  /** Liens temporaires (1 h) vers les photos privées */
  photoUrls: (paths: string[]) => Promise<Record<string, string>>;
  /** Liens temporaires vers les vignettes des pièces (stockage print-thumbnails, écrit par le pont) */
  thumbnailUrls: (paths: string[]) => Promise<Record<string, string>>;
  /** Note les personnes à qui le mail a été transféré (cumulées avec les précédentes) */
  markShared: (job: PrintJob, names: string[], by: string) => Promise<string | null>;
  /** Note la déduction du filament (refusée si l'impression a déjà été déduite) */
  claimDeduction: (job: PrintJob, deduction: StockDeduction) => Promise<string | null>;
  /** Efface la déduction (annulation) */
  releaseDeduction: (job: PrintJob) => Promise<string | null>;
  /** Supprime une impression annulée et ses photos */
  remove: (job: PrintJob) => Promise<string | null>;
}

// Redimensionne une photo (côté le plus long ≤ 1600 px) en JPEG, pour rester léger dans le stockage
export const resizeToJpeg = (file: File, maxSide = 1600, quality = 0.8): Promise<Blob> =>
  new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const ratio = Math.min(1, maxSide / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * ratio);
      canvas.height = Math.round(img.height * ratio);
      canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      canvas.toBlob(b => b ? resolve(b) : reject(new Error('conversion impossible')), 'image/jpeg', quality);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image illisible')); };
    img.src = url;
  });

/** Archive des impressions (les plus récentes d'abord), mise à jour en direct. Vide si la table n'existe pas encore. */
export const usePrintJobs = (supabase: SupabaseClient | null | undefined, enabled: boolean, limit = 500): PrintArchive => {
  const [jobs, setJobs] = useState<PrintJob[]>([]);
  const patchLocal = useCallback((updated: PrintJob) =>
    setJobs(prev => prev.map(j => j.id === updated.id ? { ...j, ...updated } : j)), []);

  useEffect(() => {
    if (!supabase || !enabled) return;
    const load = () => supabase.from('print_jobs').select('*').order('ended_at', { ascending: false }).limit(limit)
      .then(({ data }) => { if (data) setJobs(data as PrintJob[]); });
    load();
    const channel = supabase
      .channel('app-print-jobs')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'print_jobs' },
        (payload) => setJobs(prev => prev.some(j => j.id === (payload.new as PrintJob).id) ? prev : [payload.new as PrintJob, ...prev]))
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'print_jobs' },
        (payload) => patchLocal(payload.new as PrintJob))
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'print_jobs' },
        (payload) => setJobs(prev => prev.filter(j => j.id !== (payload.old as Partial<PrintJob>).id)))
      .subscribe(status => { if (status === 'SUBSCRIBED') load(); });
    return () => { channel.unsubscribe(); };
  }, [supabase, enabled, limit, patchLocal]);

  const update = useCallback(async (job: PrintJob, fields: Partial<PrintJob>, by: string): Promise<string | null> => {
    if (!supabase) return 'Supabase non configuré';
    const patch = { ...fields, annotated_by: by, annotated_at: new Date().toISOString() };
    const { data, error } = await supabase.from('print_jobs').update(patch).eq('id', job.id).select().single();
    if (error) return error.message;
    patchLocal(data as PrintJob);
    return null;
  }, [supabase, patchLocal]);

  const saveDetails = useCallback((job: PrintJob, details: PrintJobDetails, by: string) =>
    update(job, details, by), [update]);

  const addPhotos = useCallback(async (job: PrintJob, files: File[], by: string): Promise<string | null> => {
    if (!supabase) return 'Supabase non configuré';
    const current = job.photos ?? [];
    const room = MAX_PRINT_PHOTOS - current.length;
    if (room <= 0) return `${MAX_PRINT_PHOTOS} photos maximum`;
    const added: string[] = [];
    // Chaque photo est enregistrée dès son envoi : une erreur sur la suivante ne fait rien perdre
    for (const file of files.slice(0, room)) {
      let blob: Blob;
      try { blob = await resizeToJpeg(file); } catch (e) { return `Photo « ${file.name} » : ${(e as Error).message}`; }
      const path = photoPath(job.id);
      const { error } = await supabase.storage.from(PRINT_PHOTOS_BUCKET).upload(path, blob, { contentType: 'image/jpeg' });
      if (error) return `Envoi de la photo impossible : ${error.message}`;
      added.push(path);
      const err = await update(job, { photos: [...current, ...added] }, by);
      if (err) { await supabase.storage.from(PRINT_PHOTOS_BUCKET).remove([path]); return err; }
    }
    return files.length > room ? `${MAX_PRINT_PHOTOS} photos maximum : ${files.length - room} non ajoutée(s)` : null;
  }, [supabase, update]);

  const removePhoto = useCallback(async (job: PrintJob, path: string, by: string): Promise<string | null> => {
    if (!supabase) return 'Supabase non configuré';
    const err = await update(job, { photos: (job.photos ?? []).filter(p => p !== path) }, by);
    if (err) return err;
    await supabase.storage.from(PRINT_PHOTOS_BUCKET).remove([path]);
    return null;
  }, [supabase, update]);

  const photoUrls = useCallback(async (paths: string[]): Promise<Record<string, string>> => {
    if (!supabase || !paths.length) return {};
    const { data } = await supabase.storage.from(PRINT_PHOTOS_BUCKET).createSignedUrls(paths, 3600);
    const out: Record<string, string> = {};
    data?.forEach(d => { if (d.path && d.signedUrl) out[d.path] = d.signedUrl; });
    return out;
  }, [supabase]);

  const thumbnailUrls = useCallback((paths: string[]) => signThumbnails(supabase, paths), [supabase]);

  const markShared = useCallback(async (job: PrintJob, names: string[], by: string): Promise<string | null> => {
    if (!supabase) return 'Supabase non configuré';
    const shared_with = [...new Set([...(job.shared_with ?? []), ...names])];
    const { data, error } = await supabase.from('print_jobs')
      .update({ shared_with, shared_by: by, shared_at: new Date().toISOString() }).eq('id', job.id).select().single();
    if (error) return error.message;
    patchLocal(data as PrintJob);
    return null;
  }, [supabase, patchLocal]);

  // Déduction du filament : posée seulement si personne ne l'a déjà faite (mise à jour conditionnelle)
  const claimDeduction = useCallback(async (job: PrintJob, deduction: StockDeduction): Promise<string | null> => {
    if (!supabase) return 'Supabase non configuré';
    const { data, error } = await supabase.from('print_jobs')
      .update({ stock_deduction: deduction }).eq('id', job.id).is('stock_deduction', null).select();
    if (error) {
      if (/stock_deduction/.test(error.message)) return 'Déduction non activée : appliquer la migration 20261106130000_filament_stock_deduction.sql';
      return error.message;
    }
    if (!data?.length) return 'Cette impression a déjà été déduite du stock (par quelqu\'un d\'autre, à l\'instant).';
    patchLocal(data[0] as PrintJob);
    return null;
  }, [supabase, patchLocal]);

  const releaseDeduction = useCallback(async (job: PrintJob): Promise<string | null> => {
    if (!supabase) return 'Supabase non configuré';
    const { data, error } = await supabase.from('print_jobs')
      .update({ stock_deduction: null }).eq('id', job.id).not('stock_deduction', 'is', null).select();
    if (error) return error.message;
    if (!data?.length) return 'Cette déduction a déjà été annulée.';
    patchLocal(data[0] as PrintJob);
    return null;
  }, [supabase, patchLocal]);

  const remove = useCallback(async (job: PrintJob): Promise<string | null> => {
    if (!supabase) return 'Supabase non configuré';
    if (job.result !== 'cancelled') return 'Seules les impressions annulées peuvent être supprimées';
    const { data, error } = await supabase.from('print_jobs').delete().eq('id', job.id).select('id');
    if (error) return error.message;
    if (!data?.length) return 'Suppression refusée par la base';
    if (job.photos?.length) await supabase.storage.from(PRINT_PHOTOS_BUCKET).remove(job.photos);
    // Vignette : effacée seulement si plus rien n'y renvoie (règle de la base) — sinon elle reste
    if (job.job_meta?.thumb) await supabase.storage.from(THUMBS_BUCKET).remove([job.job_meta.thumb]);
    setJobs(prev => prev.filter(j => j.id !== job.id));
    return null;
  }, [supabase]);

  return { jobs, saveDetails, addPhotos, removePhoto, photoUrls, thumbnailUrls, markShared, claimDeduction, releaseDeduction, remove };
};
