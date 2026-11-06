import { useEffect, useState } from 'react';
import { SupabaseClient } from '@supabase/supabase-js';
import { JobMeta } from '../types';

// Pièce imprimée : vignette du plateau et objets, lus par le pont dans le fichier .3mf de l'impression.
// Les vignettes sont dans le stockage privé « print-thumbnails » : liens temporaires signés.

export const THUMBS_BUCKET = 'print-thumbnails';
const URL_TTL_S = 3600;
const MARGIN_MS = 5 * 60 * 1000;   // lien renouvelé 5 min avant son expiration

/** « roue ×2 · axe (1 annulé) · + 3 autres » ; null s'il n'y a pas d'objets. */
export const objectsText = (meta?: JobMeta | null): string | null => {
  const objs = meta?.objects ?? [];
  if (!objs.length) return null;
  const parts = objs.map(o => `${o.name}${o.count > 1 ? ` ×${o.count}` : ''}${o.skipped ? ` (${o.skipped} annulé${o.skipped > 1 ? 's' : ''})` : ''}`);
  const extra = (meta?.object_count ?? 0) - objs.reduce((n, o) => n + o.count, 0);
  if (extra > 0) parts.push(`+ ${extra} autre${extra > 1 ? 's' : ''}`);
  return parts.join(' · ');
};

/** Nombre d'objets sur le plateau. */
export const objectsTotal = (meta?: JobMeta | null) =>
  meta?.object_count ?? (meta?.objects ?? []).reduce((n, o) => n + o.count, 0);

/** Titre du projet s'il apporte quelque chose par rapport au nom de la tâche. */
export const modelTitle = (jobName: string | null | undefined, meta?: JobMeta | null): string | null => {
  const t = meta?.title?.trim();
  if (!t) return null;
  const n = (s: string) => s.toLowerCase().replace(/[\s_\-.]+/g, '');
  return jobName && n(t) === n(jobName) ? null : t;
};

/** « Plateau 2 · Supports » (seulement si utile : plusieurs plateaux ou plateau nommé). */
export const plateText = (meta?: JobMeta | null): string | null => {
  if (!meta?.plate) return null;
  if (meta.plate_name) return `Plateau ${meta.plate} · ${meta.plate_name}`;
  return meta.plate > 1 ? `Plateau ${meta.plate}` : null;
};

/** Texte cherché dans l'archive : titre, auteur, plateau et noms d'objets. */
export const metaSearchText = (meta?: JobMeta | null) =>
  [meta?.title, meta?.designer, meta?.plate_name, ...(meta?.objects ?? []).map(o => o.name)].filter(Boolean).join(' ');

// Liens signés gardés en mémoire (communs à tous les écrans) : un seul aller-retour par vignette et par heure
const signed = new Map<string, { url: string; exp: number }>();
const fresh = (path: string, now = Date.now()) => {
  const s = signed.get(path);
  return s && s.exp - MARGIN_MS > now ? s.url : null;
};

/** Liens temporaires (1 h) vers des vignettes ; ceux déjà connus et encore valables ne sont pas redemandés. */
export const signThumbnails = async (supabase: SupabaseClient | null | undefined, paths: string[], now = Date.now()): Promise<Record<string, string>> => {
  const out: Record<string, string> = {};
  const missing: string[] = [];
  for (const p of new Set(paths.filter(Boolean))) {
    const url = fresh(p, now);
    if (url) out[p] = url; else missing.push(p);
  }
  if (supabase && missing.length) {
    const { data } = await supabase.storage.from(THUMBS_BUCKET).createSignedUrls(missing, URL_TTL_S);
    data?.forEach(d => {
      if (d.path && d.signedUrl) { signed.set(d.path, { url: d.signedUrl, exp: now + URL_TTL_S * 1000 }); out[d.path] = d.signedUrl; }
    });
  }
  return out;
};

/** Pour les tests : oublie les liens signés. */
export const clearThumbnailCache = () => signed.clear();

/** Liens des vignettes à afficher : { chemin: lien } (vide tant qu'ils ne sont pas obtenus). */
export const useThumbnailUrls = (
  sign: ((paths: string[]) => Promise<Record<string, string>>) | undefined,
  paths: Array<string | null | undefined>,
): Record<string, string> => {
  const key = [...new Set(paths.filter((p): p is string => !!p))].sort().join('\n');   // stable d'un rendu à l'autre
  const [urls, setUrls] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!sign || !key) return;
    let alive = true;
    sign(key.split('\n')).then(r => { if (alive) setUrls(prev => ({ ...prev, ...r })); }).catch(() => { /* vignette absente : icône */ });
    return () => { alive = false; };
  }, [sign, key]);
  return urls;
};
