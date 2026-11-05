import React, { useEffect, useState } from 'react';
import { Pause, Play, Square, Lightbulb, LightbulbOff, Loader2, CheckCircle2, AlertTriangle } from 'lucide-react';
import { PrinterStatus } from '../types';
import { availableCommands, CommandOutcome, PrinterCommand } from '../services/printerStatus';
import ConfirmModal from './ConfirmModal';

// Boutons de pilotage d'une imprimante (Admin) : pause, reprise, arrêt, éclairage.
// La commande passe par Supabase puis par le pont FabLab ; le résultat s'affiche sous les boutons.
interface PrinterControlsProps {
  printer: PrinterStatus;
  onCommand: (serial: string, command: PrinterCommand) => Promise<CommandOutcome>;
  size?: 'sm' | 'xs';
}

const BUTTONS: Record<PrinterCommand, { label: string; icon: React.ElementType; cls: string }> = {
  pause:     { label: 'Pause',     icon: Pause,        cls: 'bg-white border-amber-300 text-amber-700 hover:bg-amber-50' },
  resume:    { label: 'Reprendre', icon: Play,         cls: 'bg-white border-emerald-300 text-emerald-700 hover:bg-emerald-50' },
  stop:      { label: 'Arrêter',   icon: Square,       cls: 'bg-white border-rose-300 text-rose-600 hover:bg-rose-50' },
  light_on:  { label: 'Allumer',   icon: Lightbulb,    cls: 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50' },
  light_off: { label: 'Éteindre',  icon: LightbulbOff, cls: 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50' },
};

const PrinterControls: React.FC<PrinterControlsProps> = ({ printer, onCommand, size = 'sm' }) => {
  const [busy, setBusy] = useState<PrinterCommand | null>(null);
  const [result, setResult] = useState<CommandOutcome | null>(null);
  const [confirmStop, setConfirmStop] = useState(false);
  const commands = availableCommands(printer);

  // Le message de résultat disparaît après 15 s
  useEffect(() => {
    if (!result) return;
    const t = setTimeout(() => setResult(null), 15_000);
    return () => clearTimeout(t);
  }, [result]);

  if (!commands.length && !result && !busy) return null;

  const run = async (command: PrinterCommand) => {
    setBusy(command); setResult(null);
    try { setResult(await onCommand(printer.serial, command)); }
    catch (e) { setResult({ ok: false, text: e instanceof Error ? e.message : String(e) }); }
    finally { setBusy(null); }
  };

  const pad = size === 'xs' ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-[11px]';
  return (
    <div className="mt-2 space-y-1" data-testid={`controls-${printer.serial}`}>
      <div className="flex flex-wrap gap-1.5">
        {commands.map(c => {
          const { label, icon: Icon, cls } = BUTTONS[c];
          const title = c.startsWith('light') ? `${label} l'éclairage de la chambre` : `${label} l'impression`;
          return (
            <button key={c} type="button" disabled={!!busy} title={title} aria-label={title}
              onClick={() => (c === 'stop' ? setConfirmStop(true) : run(c))}
              className={`inline-flex items-center gap-1 rounded-lg border font-semibold transition-colors disabled:opacity-40 ${pad} ${cls}`}>
              {busy === c ? <Loader2 className="w-3 h-3 animate-spin" /> : <Icon className="w-3 h-3" />} {label}
            </button>
          );
        })}
      </div>
      {busy && <p className="text-[10px] text-slate-400">Envoi au pont FabLab…</p>}
      {result && (
        <p role="status" className={`text-[10px] flex items-start gap-1 ${result.ok ? 'text-emerald-700' : 'text-rose-600'}`}>
          {result.ok ? <CheckCircle2 className="w-3 h-3 shrink-0 mt-px" /> : <AlertTriangle className="w-3 h-3 shrink-0 mt-px" />}
          <span>{result.text}</span>
        </p>
      )}
      <ConfirmModal
        isOpen={confirmStop}
        title={`Arrêter l'impression — ${printer.name}`}
        message={`L'impression${printer.job_name ? ` « ${printer.job_name} »` : ''} sera définitivement arrêtée : elle ne pourra pas être reprise. Elle sera archivée comme annulée.`}
        onConfirm={() => { setConfirmStop(false); run('stop'); }}
        onClose={() => setConfirmStop(false)}
      />
    </div>
  );
};

export default PrinterControls;
