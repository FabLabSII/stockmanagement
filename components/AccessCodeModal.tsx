import React, { useEffect, useRef, useState } from 'react';
import { KeyRound, X, Loader2, CheckCircle2, AlertTriangle } from 'lucide-react';

// Saisie du code d'accès LAN d'une imprimante Bambu (Admin). Le code n'est jamais relu ni affiché :
// il est transmis à Supabase, où seul le pont Raspberry peut le lire.
interface AccessCodeModalProps {
  printerName: string;
  authError: boolean;
  onSave: (code: string) => Promise<string | null>;
  onClose: () => void;
}

export const isValidAccessCode = (code: string) => /^[A-Za-z0-9]{8}$/.test(code.trim());

const AccessCodeModal: React.FC<AccessCodeModalProps> = ({ printerName, authError, onSave, onClose }) => {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { inputRef.current?.focus(); }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidAccessCode(code)) { setResult({ ok: false, text: 'Le code comporte 8 caractères (lettres et chiffres).' }); return; }
    setBusy(true); setResult(null);
    const err = await onSave(code.trim());
    setBusy(false);
    if (err) setResult({ ok: false, text: err });
    else { setResult({ ok: true, text: 'Code enregistré : le pont FabLab se reconnecte d\'ici une minute environ.' }); setCode(''); }
  };

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4" onClick={() => !busy && onClose()}>
      <form onSubmit={submit} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="ac-title"
        className="bg-white rounded-xl shadow-2xl w-full max-w-md overflow-hidden">
        <div className="p-5 border-b border-slate-100 flex items-start justify-between gap-3">
          <h3 id="ac-title" className="font-bold text-slate-800 flex items-center gap-2">
            <KeyRound className="w-5 h-5 text-indigo-600" /> Code d'accès — {printerName}
          </h3>
          <button type="button" onClick={onClose} disabled={busy} className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg" aria-label="Fermer">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-5 space-y-4">
          {authError && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-sm flex gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>L'imprimante refuse le code actuel : il a été régénéré sur son écran. Le statut en direct est interrompu.</span>
            </div>
          )}
          <ol className="text-sm text-slate-600 list-decimal pl-5 space-y-1">
            <li>Sur l'écran de l'imprimante, ouvrir les paramètres réseau (mode LAN) et lire le <strong>code d'accès</strong>.</li>
            <li>Le saisir ci-dessous, puis enregistrer.</li>
          </ol>
          <div className="space-y-1">
            <label htmlFor="ac-code" className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Nouveau code (8 caractères)</label>
            <input id="ac-code" ref={inputRef} value={code} onChange={e => setCode(e.target.value.replace(/\s/g, '').slice(0, 8))}
              autoComplete="off" spellCheck={false} inputMode="text"
              className="w-full px-3 py-2 border border-slate-200 rounded-xl text-lg font-mono tracking-[0.3em] text-center focus:ring-2 focus:ring-indigo-500 outline-none"
              placeholder="••••••••" />
          </div>
          <p className="text-[11px] text-slate-400">Le code est transmis uniquement au pont FabLab : personne ne peut le relire dans la plateforme FabStock.</p>
          {result && (
            <div className={`p-3 rounded-xl text-sm flex items-center gap-2 border ${result.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-rose-50 border-rose-200 text-rose-600'}`}>
              {result.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />} {result.text}
            </div>
          )}
        </div>
        <div className="bg-slate-50 px-5 py-4 flex justify-end gap-2 border-t border-slate-100">
          <button type="button" onClick={onClose} disabled={busy}
            className="px-4 py-2 text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 font-medium text-sm">Fermer</button>
          <button type="submit" disabled={busy || code.length !== 8}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 font-medium text-sm disabled:opacity-40">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />} Enregistrer
          </button>
        </div>
      </form>
    </div>
  );
};

export default AccessCodeModal;
