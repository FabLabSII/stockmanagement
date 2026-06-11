
import React, { useState, useEffect, useRef, useCallback } from 'react';
import QRCode from 'qrcode';
import { InventoryItem, Machine } from '../types';
import { X, QrCode, Camera, Search, Download, ZoomIn, ExternalLink } from 'lucide-react';

interface QRModalProps {
  isOpen: boolean;
  onClose: () => void;
  items: InventoryItem[];
  displayItem?: InventoryItem | null;
  displayMachine?: Machine | null;
  scanMode?: boolean;
  onItemFound?: (item: InventoryItem) => void;
}

const QRModal: React.FC<QRModalProps> = ({ isOpen, onClose, items, displayItem, displayMachine, scanMode = false, onItemFound }) => {
  const [mode, setMode] = useState<'display' | 'scan'>((displayItem || displayMachine) ? 'display' : scanMode ? 'scan' : 'display');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [selectedItem, setSelectedItem] = useState<InventoryItem | null>(displayItem || null);
  const [searchTerm, setSearchTerm] = useState('');
  const [scanResult, setScanResult] = useState<string>('');
  const [scanError, setScanError] = useState<string>('');
  const [scanning, setScanning] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const animFrameRef = useRef<number>(0);

  // Génère le QR code pour un article ou une machine
  useEffect(() => {
    if (displayMachine) {
      const content = displayMachine.technicalSheetUrl || `FABSTOCK:MACHINE:${displayMachine.id}:${displayMachine.name}`;
      QRCode.toDataURL(content, { width: 256, margin: 2, color: { dark: '#1e293b', light: '#ffffff' } })
        .then(setQrDataUrl).catch(console.error);
    } else if (selectedItem) {
      QRCode.toDataURL(`FABSTOCK:${selectedItem.id}:${selectedItem.name}`, {
        width: 256, margin: 2, color: { dark: '#1e293b', light: '#ffffff' }
      }).then(setQrDataUrl).catch(console.error);
    } else {
      setQrDataUrl('');
    }
  }, [selectedItem, displayMachine]);

  useEffect(() => {
    if (displayItem) setSelectedItem(displayItem);
  }, [displayItem]);

  // Nettoyage de la caméra
  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    cancelAnimationFrame(animFrameRef.current);
    setScanning(false);
  }, []);

  useEffect(() => {
    if (!isOpen) stopCamera();
    return () => stopCamera();
  }, [isOpen, stopCamera]);

  const startScan = async () => {
    setScanError('');
    setScanResult('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play();
      }
      setScanning(true);

      // Utilise BarcodeDetector si disponible
      if ('BarcodeDetector' in window) {
        const detector = new (window as any).BarcodeDetector({ formats: ['qr_code'] });
        const detect = async () => {
          if (!videoRef.current || !scanning) return;
          try {
            const barcodes = await detector.detect(videoRef.current);
            if (barcodes.length > 0) {
              handleScanResult(barcodes[0].rawValue);
              return;
            }
          } catch { /* continue */ }
          animFrameRef.current = requestAnimationFrame(detect);
        };
        animFrameRef.current = requestAnimationFrame(detect);
      } else {
        setScanError('Votre navigateur ne supporte pas la détection QR native. Essayez Chrome/Edge ou saisissez l\'ID manuellement.');
      }
    } catch {
      setScanError('Impossible d\'accéder à la caméra. Vérifiez les permissions.');
    }
  };

  const handleScanResult = (raw: string) => {
    stopCamera();
    // Format attendu : FABSTOCK:<id>:<name>
    const parts = raw.split(':');
    const itemId = parts[1] || raw;
    const found = items.find(i => i.id === itemId);
    if (found) {
      setScanResult(`Article trouvé : ${found.name}`);
      onItemFound?.(found);
    } else {
      setScanResult(`QR détecté (${raw}) — article non trouvé dans l'inventaire.`);
    }
  };

  const handleManualSearch = () => {
    const found = items.find(i =>
      i.id === searchTerm.trim() ||
      i.name.toLowerCase().includes(searchTerm.toLowerCase())
    );
    if (found) {
      setScanResult(`Article trouvé : ${found.name}`);
      onItemFound?.(found);
    } else {
      setScanResult('Aucun article trouvé pour cette recherche.');
    }
  };

  const downloadQR = () => {
    if (!qrDataUrl || !selectedItem) return;
    const a = document.createElement('a');
    a.href = qrDataUrl;
    a.download = `QR_${selectedItem.name.replace(/\s+/g, '_')}.png`;
    a.click();
  };

  if (!isOpen) return null;

  const filteredItems = items.filter(i =>
    i.name.toLowerCase().includes(searchTerm.toLowerCase())
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
        <div className="p-5 border-b border-slate-100 flex justify-between items-center sticky top-0 bg-white z-10">
          <div className="flex gap-2">
            <button onClick={() => { setMode('display'); stopCamera(); }}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${mode === 'display' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
              <QrCode className="w-4 h-4" /> Afficher QR
            </button>
            <button onClick={() => { setMode('scan'); setScanResult(''); }}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${mode === 'scan' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
              <Camera className="w-4 h-4" /> Scanner
            </button>
          </div>
          <button onClick={() => { stopCamera(); onClose(); }} className="text-slate-400 hover:text-slate-600">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {mode === 'display' && displayMachine && qrDataUrl && (
            <div className="text-center space-y-4">
              <div className="font-bold text-slate-800">{displayMachine.name}</div>
              <div className="text-xs text-slate-500">{displayMachine.model}</div>
              <div className="flex justify-center">
                <img src={qrDataUrl} alt="QR Code" className="w-48 h-48 border border-slate-200 rounded-xl p-2" />
              </div>
              {displayMachine.technicalSheetUrl ? (
                <p className="text-xs text-indigo-600">Le QR pointe vers la fiche technique</p>
              ) : (
                <p className="text-xs text-slate-400">ID : {displayMachine.id}</p>
              )}
              {displayMachine.technicalSheetUrl && (
                <a href={displayMachine.technicalSheetUrl} target="_blank" rel="noreferrer"
                  className="inline-flex items-center gap-2 px-4 py-2 border border-indigo-200 text-indigo-600 rounded-xl text-sm hover:bg-indigo-50 mx-auto">
                  <ExternalLink className="w-3.5 h-3.5" /> Ouvrir la fiche technique
                </a>
              )}
              <button onClick={() => {
                const a = document.createElement('a');
                a.href = qrDataUrl;
                a.download = `QR_${displayMachine.name.replace(/\s+/g, '_')}.png`;
                a.click();
              }} className="flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-xl text-sm font-bold hover:bg-indigo-700 mx-auto">
                <Download className="w-4 h-4" /> Télécharger
              </button>
            </div>
          )}

          {mode === 'display' && !displayMachine && (
            <>
              {!displayItem && (
                <div className="space-y-1">
                  <label className="text-xs font-black text-slate-400 uppercase tracking-widest">Sélectionner un article</label>
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
                    <input type="text" placeholder="Rechercher..." className="w-full pl-9 pr-4 py-2 border border-slate-200 rounded-xl text-sm"
                      value={searchTerm} onChange={e => setSearchTerm(e.target.value)} />
                  </div>
                  {searchTerm && (
                    <div className="border border-slate-200 rounded-xl overflow-hidden max-h-40 overflow-y-auto">
                      {filteredItems.slice(0, 6).map(i => (
                        <button key={i.id} onClick={() => { setSelectedItem(i); setSearchTerm(''); }}
                          className="w-full text-left px-4 py-2 text-sm hover:bg-indigo-50 border-b border-slate-100 last:border-0 transition-colors">
                          <div className="font-medium text-slate-800">{i.name}</div>
                          <div className="text-xs text-slate-400">{i.category}</div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {selectedItem && qrDataUrl && (
                <div className="text-center space-y-4">
                  <div className="font-bold text-slate-800">{selectedItem.name}</div>
                  <div className="flex justify-center">
                    <img src={qrDataUrl} alt="QR Code" className="w-48 h-48 border border-slate-200 rounded-xl p-2" />
                  </div>
                  <p className="text-xs text-slate-400">ID : {selectedItem.id}</p>
                  <button onClick={downloadQR}
                    className="flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-xl text-sm font-bold hover:bg-indigo-700 mx-auto">
                    <Download className="w-4 h-4" /> Télécharger pour impression
                  </button>
                </div>
              )}

              {!selectedItem && !searchTerm && (
                <div className="text-center py-8 text-slate-400">
                  <ZoomIn className="w-10 h-10 mx-auto mb-2 opacity-20" />
                  <p className="text-sm">Recherchez un article pour générer son QR code.</p>
                </div>
              )}
            </>
          )}

          {mode === 'scan' && (
            <div className="space-y-4">
              <div className="bg-slate-900 rounded-xl overflow-hidden aspect-square flex items-center justify-center relative">
                <video ref={videoRef} className="w-full h-full object-cover" muted playsInline />
                {!scanning && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-white">
                    <Camera className="w-12 h-12 opacity-30" />
                    <p className="text-sm opacity-50">Caméra inactive</p>
                  </div>
                )}
              </div>

              {!scanning ? (
                <button onClick={startScan}
                  className="w-full flex items-center justify-center gap-2 py-3 bg-indigo-600 text-white rounded-xl font-bold hover:bg-indigo-700">
                  <Camera className="w-4 h-4" /> Démarrer le scan
                </button>
              ) : (
                <button onClick={stopCamera}
                  className="w-full py-3 bg-slate-200 text-slate-700 rounded-xl font-bold hover:bg-slate-300">
                  Arrêter
                </button>
              )}

              <div className="border-t border-slate-100 pt-4 space-y-2">
                <label className="text-xs font-black text-slate-400 uppercase tracking-widest">Ou recherche manuelle</label>
                <div className="flex gap-2">
                  <input type="text" placeholder="Nom ou ID de l'article..."
                    className="flex-1 px-3 py-2 border border-slate-200 rounded-xl text-sm"
                    value={searchTerm} onChange={e => setSearchTerm(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && handleManualSearch()} />
                  <button onClick={handleManualSearch}
                    className="px-4 py-2 bg-slate-900 text-white rounded-xl text-sm font-bold hover:bg-slate-800">
                    <Search className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {scanError && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-700 text-sm">{scanError}</div>
              )}
              {scanResult && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-700 text-sm font-medium">{scanResult}</div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default QRModal;
