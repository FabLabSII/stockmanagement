
import React, { useState, useEffect } from 'react';
import { AppSettings } from '../types';
import { X, Database, Copy, Mail, ExternalLink, Key, CheckCircle2, AlertCircle, Loader2, RefreshCw } from 'lucide-react';
import { createClient } from '@supabase/supabase-js';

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
  const [testStatus, setTestStatus] = useState<{type: 'idle' | 'loading' | 'success' | 'error', message?: string}>({type: 'idle'});

  useEffect(() => {
    if (isOpen) {
        setFormData(settings);
        setTestStatus({type: 'idle'});
    }
  }, [isOpen, settings]);

  if (!isOpen) return null;

  const handleTestConnection = async () => {
    setTestStatus({type: 'loading'});
    try {
        if (!formData.supabaseUrl.startsWith('https://')) {
            throw new Error("L'URL doit commencer par https://");
        }
        const client = createClient(formData.supabaseUrl, formData.supabaseKey);
        // On essaie juste de lire une table (même si elle est vide)
        const { error } = await client.from('inventory').select('id').limit(1);
        if (error) throw error;
        setTestStatus({type: 'success', message: "Connexion établie avec succès !"});
    } catch (e: any) {
        let msg = e.message;
        if (msg === 'Failed to fetch') msg = "Lien impossible (URL invalide ou domaine bloqué)";
        setTestStatus({type: 'error', message: msg});
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(formData);
    onClose();
  };

  const sqlSnippet = `
-- Tables Supabase Requises
create table inventory ( id text primary key, data jsonb not null );
create table team ( id text primary key, data jsonb not null );
create table machines ( id text primary key, data jsonb not null );
create table maintenance ( id text primary key, data jsonb not null );
`;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/60 backdrop-blur-md p-4 animate-in fade-in duration-300">
      <div className="bg-white rounded-3xl shadow-2xl w-full max-w-lg overflow-hidden border border-slate-200">
        <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50/50">
          <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
            <Database className="w-5 h-5 text-indigo-600" />
            Paramètres FabStock SII
          </h2>
          <button onClick={onClose} className="p-2 text-slate-400 hover:text-slate-600 transition-colors">
            <X className="w-6 h-6" />
          </button>
        </div>

        <div className="max-h-[70vh] overflow-y-auto custom-scrollbar">
          <form onSubmit={handleSave} className="p-8 space-y-8">
            {/* Supabase Config */}
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-black uppercase tracking-widest text-slate-400 flex items-center gap-2">
                  <Database className="w-3 h-3" /> Infrastructure Supabase
                </h3>
                <a href="https://supabase.com" target="_blank" rel="noreferrer" className="text-[10px] text-indigo-500 font-bold hover:underline flex items-center gap-1">
                  Console <ExternalLink className="w-2.5 h-2.5" />
                </a>
              </div>
              <div className="space-y-4 bg-slate-50 p-5 rounded-2xl border border-slate-100">
                  <div className="space-y-1">
                      <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest ml-1">URL du Projet</label>
                      <input required type="text" placeholder="https://xyz.supabase.co" className="w-full px-4 py-3 bg-white border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-indigo-500/20 transition-all font-mono" value={formData.supabaseUrl} onChange={e => setFormData({...formData, supabaseUrl: e.target.value})} />
                  </div>
                  <div className="space-y-1">
                      <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest ml-1">Clé Publique (Anon Key)</label>
                      <input required type="password" placeholder="eyJhbG..." className="w-full px-4 py-3 bg-white border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-indigo-500/20 transition-all font-mono" value={formData.supabaseKey} onChange={e => setFormData({...formData, supabaseKey: e.target.value})} />
                  </div>
                  
                  {/* Fixed: Included RefreshCw in imports to resolve line 103 error */}
                  <button 
                    type="button" 
                    onClick={handleTestConnection}
                    disabled={testStatus.type === 'loading'}
                    className="w-full py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-50 flex items-center justify-center gap-2 transition-colors"
                  >
                    {testStatus.type === 'loading' ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                    Tester la connexion
                  </button>

                  {testStatus.type !== 'idle' && testStatus.type !== 'loading' && (
                    <div className={`p-3 rounded-xl text-[10px] flex items-start gap-2 animate-in slide-in-from-top-2 ${testStatus.type === 'success' ? 'bg-emerald-50 text-emerald-700 border border-emerald-100' : 'bg-rose-50 text-rose-700 border border-rose-100'}`}>
                        {testStatus.type === 'success' ? <CheckCircle2 className="w-3 h-3 shrink-0" /> : <AlertCircle className="w-3 h-3 shrink-0" />}
                        <p>{testStatus.message}</p>
                    </div>
                  )}
              </div>
            </div>

            {/* EmailJS Config */}
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-black uppercase tracking-widest text-slate-400 flex items-center gap-2">
                  <Mail className="w-3 h-3" /> Notifications stock & prêts (EmailJS)
                </h3>
              </div>
              <div className="space-y-4 bg-indigo-50/30 p-5 rounded-2xl border border-indigo-100/50">
                  <div className="space-y-1">
                      <label className="text-[10px] font-bold text-indigo-400 uppercase tracking-widest ml-1">Service ID</label>
                      <input type="text" placeholder="service_..." className="w-full px-4 py-3 bg-white border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-indigo-500/20 transition-all font-mono" value={formData.emailjsServiceId || ''} onChange={e => setFormData({...formData, emailjsServiceId: e.target.value})} />
                  </div>
                  <div className="space-y-1">
                      <label className="text-[10px] font-bold text-indigo-400 uppercase tracking-widest ml-1">Template ID</label>
                      <input type="text" placeholder="template_..." className="w-full px-4 py-3 bg-white border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-indigo-500/20 transition-all font-mono" value={formData.emailjsTemplateId || ''} onChange={e => setFormData({...formData, emailjsTemplateId: e.target.value})} />
                  </div>
                  <div className="space-y-1">
                      <label className="text-[10px] font-bold text-indigo-400 uppercase tracking-widest ml-1">Public Key</label>
                      <input type="text" placeholder="user_..." className="w-full px-4 py-3 bg-white border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-indigo-500/20 transition-all font-mono" value={formData.emailjsPublicKey || ''} onChange={e => setFormData({...formData, emailjsPublicKey: e.target.value})} />
                  </div>
              </div>
            </div>

            <div className="pt-2">
                <button type="button" onClick={() => setShowSqlHelp(!showSqlHelp)} className="text-xs text-indigo-600 font-bold hover:underline flex items-center gap-1">
                   <Key className="w-3 h-3" /> Structures SQL requises
                </button>
                {showSqlHelp && (
                  <div className="mt-3 relative">
                    <pre className="bg-slate-900 text-slate-400 p-4 rounded-xl text-[10px] overflow-x-auto font-mono">
                      {sqlSnippet}
                    </pre>
                    <button type="button" onClick={() => navigator.clipboard.writeText(sqlSnippet)} className="absolute top-2 right-2 p-2 bg-slate-800 rounded-lg text-white hover:bg-slate-700 transition-colors">
                      <Copy className="w-3 h-3" />
                    </button>
                  </div>
                )}
            </div>

            <div className="pt-6 flex justify-end gap-3 border-t border-slate-100">
              <button type="button" onClick={onClose} className="px-5 py-2.5 text-slate-600 font-bold text-sm hover:text-slate-900 transition-colors">Annuler</button>
              <button type="submit" className="px-8 py-2.5 bg-indigo-600 text-white rounded-xl font-bold text-sm hover:bg-indigo-700 shadow-lg shadow-indigo-200 transition-all active:scale-95">Enregistrer les réglages</button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

export default SettingsModal;
