import React from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { RefreshCw } from 'lucide-react';

const UpdateBanner: React.FC = () => {
  const { needRefresh: [needRefresh], updateServiceWorker } = useRegisterSW();

  if (!needRefresh) return null;

  return (
    <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[100] flex items-center gap-3 bg-indigo-700 text-white px-5 py-3 rounded-2xl shadow-2xl shadow-indigo-900/40 text-sm font-medium">
      <RefreshCw className="w-4 h-4 flex-shrink-0" />
      <span>Mise à jour disponible</span>
      <button
        onClick={() => updateServiceWorker(true)}
        className="ml-2 px-3 py-1 bg-white text-indigo-700 rounded-xl text-xs font-bold hover:bg-indigo-50 transition-colors"
      >
        Actualiser
      </button>
    </div>
  );
};

export default UpdateBanner;
