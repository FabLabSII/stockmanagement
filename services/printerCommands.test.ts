import { describe, it, expect } from 'vitest';
import { availableCommands, sendPrinterCommand } from './printerStatus';
import type { PrinterStatus } from '../types';

const printer = (state: string, light: PrinterStatus['light'] = null): PrinterStatus => ({
  serial: 'A1', name: 'Bambu A1', state, percent: 0, remaining_min: 0, nozzle_temp: 0, bed_temp: 0,
  light, updated_at: new Date().toISOString(),
});

// Faux client Supabase : rpc() renvoie un id, puis select() renvoie les statuts successifs
const fakeSupabase = (rpc: { data?: unknown; error?: { code?: string; message: string } }, statuses: Array<{ status: string; error?: string | null }>) => {
  const calls: unknown[] = [];
  const client = {
    rpc: async (fn: string, args: unknown) => { calls.push([fn, args]); return { data: rpc.data ?? null, error: rpc.error ?? null }; },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: statuses.shift() ?? null }) }) }) }),
  };
  return { client: client as never, calls };
};

describe('Pilotage des imprimantes', () => {
  it('propose les commandes selon l\'état', () => {
    expect(availableCommands(printer('RUNNING', 'on'))).toEqual(['pause', 'stop', 'light_off']);
    expect(availableCommands(printer('PAUSED', 'off'))).toEqual(['resume', 'stop', 'light_on']);
    expect(availableCommands(printer('IDLE'))).toEqual([]);            // ni impression ni éclairage connu
    expect(availableCommands(printer('IDLE', 'off'))).toEqual(['light_on']);
    expect(availableCommands(printer('OFFLINE', 'on'))).toEqual([]);
    expect(availableCommands(printer('AUTH_ERROR', 'on'))).toEqual([]);
  });

  it('confirme une commande acceptée par l\'imprimante', async () => {
    const { client, calls } = fakeSupabase({ data: 12 }, [{ status: 'pending' }, { status: 'sent' }, { status: 'done' }]);
    const r = await sendPrinterCommand(client, 'A1', 'pause', { intervalMs: 1, timeoutMs: 1000 });
    expect(calls[0]).toEqual(['send_printer_command', { p_serial: 'A1', p_command: 'pause' }]);
    expect(r).toEqual({ ok: true, text: "Mise en pause : confirmée par l'imprimante" });
  });

  it('affiche le motif d\'un refus', async () => {
    const { client } = fakeSupabase({ data: 3 }, [{ status: 'failed', error: 'Aucune impression en cours à mettre en pause' }]);
    const r = await sendPrinterCommand(client, 'A1', 'pause', { intervalMs: 1 });
    expect(r.ok).toBe(false);
    expect(r.text).toContain('Aucune impression en cours');
  });

  it('transmise sans accusé de réception', async () => {
    const { client } = fakeSupabase({ data: 4 }, Array(50).fill({ status: 'sent' }));
    const r = await sendPrinterCommand(client, 'A1', 'light_on', { intervalMs: 1, timeoutMs: 30 });
    expect(r).toEqual({ ok: true, text: "Éclairage allumé : transmise à l'imprimante (sans confirmation de sa part)" });
  });

  it('pont FabLab qui ne répond pas', async () => {
    const { client } = fakeSupabase({ data: 5 }, Array(50).fill({ status: 'pending' }));
    const r = await sendPrinterCommand(client, 'A1', 'stop', { intervalMs: 1, timeoutMs: 30 });
    expect(r.ok).toBe(false);
    expect(r.text).toContain("n'a pas pris la commande en charge");
  });

  it('refus Supabase (non-Admin, migration absente)', async () => {
    expect((await sendPrinterCommand(fakeSupabase({ error: { message: 'Réservé aux Admin' } }, []).client, 'A1', 'pause')).text)
      .toBe('Réservé aux Admin');
    expect((await sendPrinterCommand(fakeSupabase({ error: { code: 'PGRST202', message: 'x' } }, []).client, 'A1', 'pause')).text)
      .toContain('20261105130000_printer_commands.sql');
  });
});
