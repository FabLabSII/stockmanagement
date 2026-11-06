import { beforeEach, describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { clearThumbnailCache, metaSearchText, modelTitle, objectsText, objectsTotal, plateText, signThumbnails, THUMBS_BUCKET } from './jobMeta';
import { forwardContent, matchesPrintSearch } from './printJobs';
import { JobMeta, PrintJob } from '../types';

const META: JobMeta = {
  thumb: 'SER1/1762430000.png',
  objects: [{ name: 'roue', count: 2, skipped: 1 }, { name: 'axe', count: 1 }],
  object_count: 3, title: 'Support de téléphone', designer: 'Léa', plate: 2, plate_name: 'Supports',
  prediction_min: 49, weight_g: 11.8,
};

const job = (over: Partial<PrintJob> = {}): PrintJob => ({
  id: 1, printer_serial: 'SER1', printer_name: 'Bambu X1C 1', job_name: 'plate_2', result: 'finished',
  started_at: '2026-11-06T10:00:00Z', ended_at: '2026-11-06T11:00:00Z', error_code: null,
  reservation_id: null, reserved_by: null, job_meta: META, ...over,
});

describe('objets du plateau', () => {
  it('liste les objets, exemplaires et annulations', () => {
    expect(objectsText(META)).toBe('roue ×2 (1 annulé) · axe');
    expect(objectsTotal(META)).toBe(3);
  });
  it('signale les objets au-delà de la liste', () => {
    expect(objectsText({ objects: [{ name: 'a', count: 1 }], object_count: 5 })).toBe('a · + 4 autres');
    expect(objectsText({ objects: [{ name: 'a', count: 2, skipped: 2 }] })).toBe('a ×2 (2 annulés)');
  });
  it('rien sans objets', () => {
    expect(objectsText(null)).toBeNull();
    expect(objectsText({ thumb: 'x.png' })).toBeNull();
    expect(objectsTotal(undefined)).toBe(0);
  });
});

describe('titre et plateau', () => {
  it('titre seulement s\'il diffère du nom de la tâche', () => {
    expect(modelTitle('plate_2', META)).toBe('Support de téléphone');
    expect(modelTitle('Support_de_téléphone', META)).toBeNull();
    expect(modelTitle('x', { title: '  ' })).toBeNull();
  });
  it('plateau : utile s\'il est nommé ou s\'il y en a plusieurs', () => {
    expect(plateText(META)).toBe('Plateau 2 · Supports');
    expect(plateText({ plate: 1 })).toBeNull();
    expect(plateText({ plate: 3 })).toBe('Plateau 3');
  });
});

describe('archive : recherche et mail transféré', () => {
  it('trouve une impression par un objet, le modèle ou l\'auteur', () => {
    expect(metaSearchText(META)).toContain('axe');
    expect(matchesPrintSearch(job(), 'axe')).toBe(true);
    expect(matchesPrintSearch(job(), 'téléphone')).toBe(true);
    expect(matchesPrintSearch(job(), 'lea')).toBe(true);
    expect(matchesPrintSearch(job({ job_meta: null }), 'axe')).toBe(false);
  });
  it('le mail transféré indique le modèle et les objets', () => {
    const { details } = forwardContent(job(), 'Farid');
    expect(details).toContain('Modèle : Support de téléphone');
    expect(details).toContain('Objets : roue ×2 (1 annulé) · axe');
    expect(forwardContent(job({ job_meta: null }), 'Farid').details).not.toContain('Objets');
  });
});

describe('liens signés des vignettes', () => {
  const fake = () => {
    const calls: Array<{ bucket: string; paths: string[] }> = [];
    const client = {
      storage: {
        from: (bucket: string) => ({
          createSignedUrls: async (paths: string[]) => {
            calls.push({ bucket, paths });
            return { data: paths.map(p => ({ path: p, signedUrl: `https://lien/${p}?n=${calls.length}`, error: null })), error: null };
          },
        }),
      },
    } as unknown as SupabaseClient;
    return { client, calls };
  };
  beforeEach(() => clearThumbnailCache());

  it('demande seulement les liens manquants, dans le stockage des vignettes', async () => {
    const { client, calls } = fake();
    const now = Date.now();
    const a = await signThumbnails(client, ['S/1.png', 'S/2.png', 'S/1.png', ''], now);
    expect(Object.keys(a).sort()).toEqual(['S/1.png', 'S/2.png']);
    expect(calls).toEqual([{ bucket: THUMBS_BUCKET, paths: ['S/1.png', 'S/2.png'] }]);
    const b = await signThumbnails(client, ['S/2.png', 'S/3.png'], now + 1000);
    expect(calls[1].paths).toEqual(['S/3.png']);
    expect(b['S/2.png']).toBe(a['S/2.png']);
  });
  it('renouvelle un lien avant son expiration', async () => {
    const { client, calls } = fake();
    const now = Date.now();
    await signThumbnails(client, ['S/1.png'], now);
    await signThumbnails(client, ['S/1.png'], now + 56 * 60 * 1000);
    expect(calls.length).toBe(2);
  });
  it('sans Supabase : aucun lien', async () => {
    expect(await signThumbnails(null, ['S/1.png'])).toEqual({});
  });
});

describe('photo de la caméra en fin d\'impression', () => {
  it('reconnue par son chemin et signalée dans le mail transféré', async () => {
    const { isCameraPhoto } = await import('./printJobs');
    expect(isCameraPhoto('camera/SER1/1762430000.jpg')).toBe(true);
    expect(isCameraPhoto('12/1762430000-ab12cd.jpg')).toBe(false);
    const one = forwardContent(job({ photos: ['camera/SER1/1.jpg', '1/a.jpg'] }), 'Farid').details;
    expect(one).toContain('Photos : 2 (dont celle de la caméra en fin d\'impression)');
    expect(forwardContent(job({ photos: ['1/a.jpg'] }), 'Farid').details).toContain('Photos : 1, visibles');
  });
});
