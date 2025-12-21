
import React, { useState, useEffect } from 'react';
import { AppSettings } from '../types';
import { X, Database, Info, Copy, Mail, ExternalLink, Key } from 'lucide-react';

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

  useEffect(() => {
    if (isOpen) setFormData(settings);
  }, [isOpen, settings]);

  if (!isOpen) return null;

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
              </div>
            </div>

            {/* EmailJS Config */}
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-black uppercase tracking-widest text-slate-400 flex items-center gap-2">
                  <Mail className="w-3 h-3" /> Invitations EmailJS
                </h3>
                <a href="https://www.emailjs.com" target="_blank" rel="noreferrer" className="text-[10px] text-indigo-500 font-bold hover:underline flex items-center gap-1">
                  Tableau de bord <ExternalLink className="w-2.5 h-2.5" />
                </a>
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
                  <div className="p-4 bg-white/50 rounded-xl border border-indigo-100 flex gap-2">
                    <Info className="w-4 h-4 text-indigo-500 shrink-0 mt-0.5" />
                    <div className="text-[10px] text-slate-600 space-y-2">
                      <p className="font-bold text-indigo-600">CRUCIAL : Dans votre dashboard EmailJS :</p>
                      <p>Dans l'onglet <b>Settings</b> de votre template, le champ <b>"To Email"</b> DOIT contenir : <code className="bg-indigo-100 px-1 rounded">{"{{user_email}}"}</code></p>
                      <p>Dans l'onglet <b>Content</b>, utilisez : <code className="bg-slate-100 px-1">{"{{user_name}}"}</code> et <code className="bg-slate-100 px-1">{"{{invite_link}}"}</code></p>
                    </div>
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
