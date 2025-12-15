
import React, { useState, useEffect } from 'react';
import { AppSettings } from '../types';
import { X, Copy, Mail, FileCode } from 'lucide-react';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AppSettings;
  onSave: (settings: AppSettings) => void;
  onUpload: (settings: AppSettings) => Promise<void>;
  onDownload: (settings: AppSettings) => Promise<void>;
}

const SettingsModal: React.FC<SettingsModalProps> = ({ isOpen, onClose, settings, onSave }) => {
  const [formData, setFormData] = useState<AppSettings>(settings);
  const [showSqlHelp, setShowSqlHelp] = useState(false);
  const [showEmailHelp, setShowEmailHelp] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setFormData(settings);
    }
  }, [isOpen, settings]);

  if (!isOpen) return null;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(formData);
    onClose();
  };

  const sqlSnippet = `
-- Créez ces tables dans l'éditeur SQL de Supabase

create table inventory ( id text primary key, data jsonb not null );
create table team ( id text primary key, data jsonb not null );
create table machines ( id text primary key, data jsonb not null );
create table maintenance ( id text primary key, data jsonb not null );

-- Activez Row Level Security
alter table inventory enable row level security;
alter table team enable row level security;
alter table machines enable row level security;
alter table maintenance enable row level security;

-- Politiques (Adapter selon besoins)
create policy "Public Inv" on inventory for all using (true);
create policy "Public Team" on team for all using (true);
create policy "Public Mach" on machines for all using (true);
create policy "Public Maint" on maintenance for all using (true);
`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
        <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50/50 sticky top-0 z-10 backdrop-blur">
          <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
            Paramètres Système
          </h2>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 transition-colors">
            <X className="w-6 h-6" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-6 space-y-8">
          
          {/* Info Connection */}
          <div className="space-y-4">
             <h3 className="text-sm font-semibold text-slate-700 uppercase tracking-wider">Base de données</h3>
             <div className="p-4 bg-emerald-50 border border-emerald-100 rounded-lg text-emerald-800 text-sm">
                 <p className="font-bold mb-1">Mode Cloud Actif (Supabase)</p>
                 <p>
                    L'application est connectée à l'URL : <br/>
                    <span className="font-mono bg-white px-1 rounded border border-emerald-200">{settings.supabaseUrl || "Non configuré"}</span>
                 </p>
                 <p className="mt-2 text-xs opacity-75">
                    Pour changer la base de données, modifiez les constantes <code>HARDCODED_SUPABASE_URL</code> et <code>HARDCODED_SUPABASE_KEY</code> dans le fichier <code>useDataProvider.ts</code>.
                 </p>
             </div>

              <div className="pt-2">
                <button 
                  type="button"
                  onClick={() => setShowSqlHelp(!showSqlHelp)}
                  className="text-sm text-indigo-600 font-medium hover:underline flex items-center gap-1"
                >
                  {showSqlHelp ? 'Masquer' : 'Voir'} le code SQL d'initialisation
                </button>
                
                {showSqlHelp && (
                  <div className="mt-3 relative">
                    <pre className="bg-slate-900 text-slate-200 p-4 rounded-lg text-xs overflow-x-auto">
                      {sqlSnippet}
                    </pre>
                    <button 
                      type="button"
                      onClick={() => navigator.clipboard.writeText(sqlSnippet)}
                      className="absolute top-2 right-2 p-1.5 bg-slate-700 hover:bg-slate-600 rounded text-white"
                      title="Copier"
                    >
                      <Copy className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>
          </div>

          {/* EmailJS Configuration */}
           <div className="space-y-4 pt-4 border-t border-slate-100">
            <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                    <Mail className="w-5 h-5 text-indigo-600" />
                    <h3 className="text-sm font-semibold text-slate-700 uppercase tracking-wider">Configuration Email (EmailJS)</h3>
                </div>
                <button 
                  type="button"
                  onClick={() => setShowEmailHelp(!showEmailHelp)}
                  className="text-xs flex items-center gap-1 text-indigo-600 hover:bg-indigo-50 px-2 py-1 rounded transition-colors"
                >
                  <FileCode className="w-3 h-3" />
                  Voir le modèle
                </button>
            </div>
            
            {showEmailHelp && (
                 <div className="bg-indigo-50 border border-indigo-100 rounded-lg p-4 text-sm text-indigo-900 animate-in fade-in">
                    <p className="font-semibold mb-2">Configurez votre modèle EmailJS avec ces variables :</p>
                    <ul className="list-disc pl-5 space-y-1 mb-2 text-xs font-mono">
                        <li>{`{{to_name}}`} : Nom du membre</li>
                        <li>{`{{invite_link}}`} : Lien de l'application</li>
                    </ul>
                    <p className="text-xs text-indigo-700">Exemple de corps : "Bonjour {`{{to_name}}`}, rejoins-nous ici : {`{{invite_link}}`}"</p>
                 </div>
            )}

            <p className="text-xs text-slate-500">Service utilisé pour envoyer les invitations aux nouveaux membres par email.</p>
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-sm font-medium text-slate-700">Service ID</label>
                <input 
                  type="text" 
                  autoComplete="off"
                  placeholder="service_xxxxx"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none font-mono text-sm"
                  value={formData.emailJsServiceId || ''}
                  onChange={(e) => setFormData({...formData, emailJsServiceId: e.target.value})}
                />
              </div>
              <div className="space-y-1">
                <label className="text-sm font-medium text-slate-700">Template ID</label>
                <input 
                  type="text" 
                  autoComplete="off"
                  placeholder="template_xxxxx"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none font-mono text-sm"
                  value={formData.emailJsTemplateId || ''}
                  onChange={(e) => setFormData({...formData, emailJsTemplateId: e.target.value})}
                />
              </div>
              <div className="space-y-1 md:col-span-2">
                <label className="text-sm font-medium text-slate-700">Public Key</label>
                <input 
                  type="password" 
                  autoComplete="off"
                  placeholder="Public Key (User ID)"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none font-mono text-sm"
                  value={formData.emailJsPublicKey || ''}
                  onChange={(e) => setFormData({...formData, emailJsPublicKey: e.target.value})}
                />
              </div>
            </div>
          </div>

          <div className="pt-4 flex justify-end gap-3 border-t border-slate-100">
            <button 
              type="button" 
              onClick={onClose}
              className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-lg transition-colors font-medium"
            >
              Fermer
            </button>
            <button 
              type="submit"
              className="px-6 py-2 bg-slate-900 text-white rounded-lg hover:bg-slate-800 transition-colors font-medium shadow-lg shadow-slate-900/20"
            >
              Sauvegarder les clés Email
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default SettingsModal;
