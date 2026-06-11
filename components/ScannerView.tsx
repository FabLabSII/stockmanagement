
import React, { useState, useRef, useCallback, useEffect } from 'react';
import { InventoryItem, Machine } from '../types';
import { Camera, Search, ScanLine, X, Package, Cpu, ExternalLink, BookOpen } from 'lucide-react';
import MachineDetailModal from './MachineDetailModal';

interface ScannerViewProps {
  items: InventoryItem[];
  machines: Machine[];
  onNavigate: (view: string) => void;
}

type ScanHit =
  | { kind: 'item'; data: InventoryItem }
  | { kind: 'machine'; data: Machine }
  | { kind: 'url'; url: string }
  | { kind: 'unknown'; raw: string };

const ScannerView: React.FC<ScannerViewProps> = ({ items, machines, onNavigate }) => {
  const [scanning, setScanning] = useState(false);
  const [hit, setHit] = useState<ScanHit | null>(null);
  const [error, setError] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [detailMachine, setDetailMachine] = useState<Machine | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const animFrameRef = useRef<number>(0);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach(t => t.stop());
    streamRef.current = null;
    cancelAnimationFrame(animFrameRef.current);
    setScanning(false);
  }, []);

  useEffect(() => () => stopCamera(), [stopCamera]);

  const parseQR = (raw: string): ScanHit => {
    if (raw.startsWith('http://') || raw.startsWith('https://')) {
      return { kind: 'url', url: raw };
    }
    const parts = raw.split(':');
    if (parts[0] === 'FABSTOCK' && parts[1] === 'MACHINE') {
      const machine = machines.find(m => m.id === parts[2]);
      if (machine) return { kind: 'machine', data: machine };
    } else if (parts[0] === 'FABSTOCK') {
      const item = items.find(i => i.id === parts[1]);
      if (item) return { kind: 'item', data: item };
    }
    return { kind: 'unknown', raw };
  };

  const handleScanResult = (raw: string) => {
    stopCamera();
    setHit(parseQR(raw));
  };

  const startScan = async () => {
    setError('');
    setHit(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setScanning(true);
      if ('BarcodeDetector' in window) {
        const detector = new (window as any).BarcodeDetector({ formats: ['qr_code'] });
        const detect = async () => {
          if (!videoRef.current) return;
          try {
            const codes = await detector.detect(videoRef.current);
            if (codes.length > 0) { handleScanResult(codes[0].rawValue); return; }
          } catch { /* continue */ }
          animFrameRef.current = requestAnimationFrame(detect);
        };
        animFrameRef.current = requestAnimationFrame(detect);
      } else {
        setError('BarcodeDetector non supporté. Utilisez Chrome/Edge ou la recherche manuelle.');
        stopCamera();
      }
    } catch {
      setError('Impossible d\'accéder à la caméra. Vérifiez les permissions.');
    }
  };

  const handleManualSearch = () => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return;
    const item = items.find(i => i.id === q || i.name.toLowerCase().includes(q));
    if (item) { setHit({ kind: 'item', data: item }); return; }
    const machine = machines.find(m => m.id === q || m.name.toLowerCase().includes(q));
    if (machine) { setHit({ kind: 'machine', data: machine }); return; }
    setHit({ kind: 'unknown', raw: searchTerm });
  };

  return (
    <>
    <div className="bg-white rounded-xl shadow-sm border border-slate-200 flex flex-col h-full max-w-lg mx-auto">
      <div className="p-6 border-b border-slate-100">
        <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
          <ScanLine className="w-6 h-6 text-indigo-600" />
          Scanner QR
        </h2>
        <p className="text-sm text-slate-500 mt-1">Articles, machines et fiches techniques</p>
      </div>

      <div className="p-6 space-y-5 flex-1 overflow-y-auto">
        {/* Viewfinder */}
        <div className="bg-slate-900 rounded-xl overflow-hidden aspect-square flex items-center justify-center relative">
          <video ref={videoRef} className="w-full h-full object-cover" muted playsInline />
          {!scanning && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-white">
              <Camera className="w-14 h-14 opacity-20" />
              <p className="text-sm opacity-40">Caméra inactive</p>
            </div>
          )}
          {scanning && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div className="w-48 h-48 border-2 border-indigo-400 rounded-xl opacity-60" />
            </div>
          )}
        </div>

        {!scanning ? (
          <button onClick={startScan}
            className="w-full flex items-center justify-center gap-2 py-3 bg-indigo-600 text-white rounded-xl font-bold hover:bg-indigo-700 transition-colors">
            <Camera className="w-4 h-4" /> Démarrer le scan
          </button>
        ) : (
          <button onClick={stopCamera}
            className="w-full py-3 bg-slate-200 text-slate-700 rounded-xl font-bold hover:bg-slate-300 transition-colors">
            Arrêter
          </button>
        )}

        {error && (
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-700 text-sm">{error}</div>
        )}

        {/* Résultat */}
        {hit && (
          <div className={`p-4 rounded-xl border ${hit.kind === 'unknown' ? 'bg-slate-50 border-slate-200' : 'bg-emerald-50 border-emerald-200'}`}>
            {hit.kind === 'item' && (
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-emerald-700 font-semibold">
                  <Package className="w-4 h-4" /> Article trouvé
                </div>
                <p className="font-bold text-slate-800">{hit.data.name}</p>
                <p className="text-sm text-slate-500">{hit.data.category} · {hit.data.location}</p>
                <p className="text-sm text-slate-600">Stock : <span className="font-mono font-bold">{hit.data.quantity}</span> unité(s)</p>
                <button onClick={() => { onNavigate('inventory'); setHit(null); }}
                  className="mt-2 px-4 py-1.5 bg-emerald-600 text-white rounded-lg text-sm font-semibold hover:bg-emerald-700">
                  Voir dans l'inventaire →
                </button>
              </div>
            )}
            {hit.kind === 'machine' && (
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-emerald-700 font-semibold">
                  <Cpu className="w-4 h-4" /> Machine trouvée
                </div>
                <p className="font-bold text-slate-800">{hit.data.name}</p>
                <p className="text-sm text-slate-500">{hit.data.model} · {hit.data.location}</p>
                <p className="text-sm text-slate-600">Statut : {hit.data.status}</p>
                <div className="flex gap-2 mt-2 flex-wrap">
                  <button onClick={() => setDetailMachine(hit.data as Machine)}
                    className="flex items-center gap-1.5 px-4 py-1.5 bg-emerald-600 text-white rounded-lg text-sm font-semibold hover:bg-emerald-700">
                    <BookOpen className="w-3.5 h-3.5" /> Voir la fiche →
                  </button>
                  {hit.data.technicalSheetUrl && (
                    <a href={hit.data.technicalSheetUrl} target="_blank" rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 border border-indigo-200 text-indigo-600 rounded-lg text-sm font-semibold hover:bg-indigo-50">
                      <ExternalLink className="w-3.5 h-3.5" /> Fiche technique
                    </a>
                  )}
                </div>
              </div>
            )}
            {hit.kind === 'url' && (
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-indigo-700 font-semibold">
                  <ExternalLink className="w-4 h-4" /> Lien détecté
                </div>
                <p className="text-sm text-slate-500 break-all">{hit.url}</p>
                <a href={hit.url} target="_blank" rel="noreferrer"
                  className="inline-flex items-center gap-2 px-4 py-1.5 bg-indigo-600 text-white rounded-lg text-sm font-semibold hover:bg-indigo-700">
                  <ExternalLink className="w-3.5 h-3.5" /> Ouvrir
                </a>
              </div>
            )}
            {hit.kind === 'unknown' && (
              <div className="space-y-1">
                <p className="text-slate-500 text-sm">Aucun résultat pour :</p>
                <p className="font-mono text-xs text-slate-700 break-all">{hit.raw}</p>
              </div>
            )}
            <button onClick={() => setHit(null)} className="mt-3 text-xs text-slate-400 hover:text-slate-600 flex items-center gap-1">
              <X className="w-3 h-3" /> Effacer
            </button>
          </div>
        )}

        {/* Recherche manuelle */}
        <div className="border-t border-slate-100 pt-4 space-y-2">
          <label className="text-xs font-black text-slate-400 uppercase tracking-widest">Recherche manuelle</label>
          <div className="flex gap-2">
            <input type="text" placeholder="Nom ou ID d'un article / machine..."
              className="flex-1 px-3 py-2 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-indigo-400 outline-none"
              value={searchTerm} onChange={e => setSearchTerm(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && handleManualSearch()} />
            <button onClick={handleManualSearch}
              className="px-4 py-2 bg-slate-900 text-white rounded-xl text-sm font-bold hover:bg-slate-800">
              <Search className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>

    <MachineDetailModal
      isOpen={!!detailMachine}
      machine={detailMachine}
      onClose={() => setDetailMachine(null)}
    />
    </>
  );
};

export default ScannerView;
