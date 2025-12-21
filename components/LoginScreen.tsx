
import React, { useState } from 'react';
import { createClient } from '@supabase/supabase-js';
import { AppSettings, TeamMember } from '../types';
import { Mail, ArrowRight, Loader2, AlertCircle, Lock, User, CheckCircle2, Database, Key, Printer, ArrowLeft, ExternalLink, Info } from 'lucide-react';

interface LoginScreenProps {
  settings: AppSettings;
  teamMembers: TeamMember[];
  onLoginSuccess: (member: TeamMember) => void;
  onOpenSettings: () => void;
  onSaveSettings?: (settings: AppSettings) => void;
}

const LoginScreen: React.FC<LoginScreenProps> = ({ settings, teamMembers, onLoginSuccess, onOpenSettings, onSaveSettings }) => {
  const [authMode, setAuthMode] = useState<'login' | 'signup' | 'reset'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [configUrl, setConfigUrl] = useState('');
  const [configKey, setConfigKey] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmationSent, setConfirmationSent] = useState(false);
  const [resetSent, setResetSent] = useState(false);

  // On vérifie si la configuration est valide directement depuis les props
  const isConfigured = settings.supabaseUrl && 
                       settings.supabaseKey && 
                       !settings.supabaseUrl.includes("VOTRE_URL") &&
                       settings.supabaseUrl.startsWith("http");

  const handleSaveConfig = (e: React.FormEvent) => {
      e.preventDefault();
      if (!onSaveSettings) return;
      
      const trimmedUrl = configUrl.trim();
      const trimmedKey = configKey.trim();

      if (!trimmedUrl || !trimmedKey) {
          setError("Veuillez remplir les deux champs de connexion.");
          return;
      }

      if (!trimmedUrl.startsWith("https://")) {
          setError("L'URL doit commencer par https://");
          return;
      }

      setIsLoading(true);
      setError(null);

      // On enregistre les paramètres. 
      // L'application (via useDataProvider) va réagir au changement de settings automatiquement.
      onSaveSettings({
          ...settings,
          supabaseUrl: trimmedUrl,
          supabaseKey: trimmedKey,
          mode: 'supabase'
      });
      
      // On ne fait PAS de window.location.reload() car cela cause des 404 sur GitHub Pages.
      // Le state settings de l'App parente va se mettre à jour et isConfigured passera à true.
      setIsLoading(false);
  };

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsLoading(true);

    try {
      if (!isConfigured) throw new Error("Configuration Supabase manquante.");
      const normalizedEmail = email.toLowerCase().trim();
      const supabase = createClient(settings.supabaseUrl, settings.supabaseKey);

      if (authMode === 'reset') {
          const { error: resetError } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
              redirectTo: window.location.href,
          });
          if (resetError) throw resetError;
          setResetSent(true);
      } else if (authMode === 'signup') {
        if (!password || password.length < 6) throw new Error("Le mot de passe doit contenir au moins 6 caractères.");
        if (!fullName.trim()) throw new Error("Veuillez saisir votre nom complet.");
        
        const isAuthorized = teamMembers.some(m => m.email?.toLowerCase() === normalizedEmail) || 
                             ['amirf.feiz@gmail.com', 'f.moutki@gmail.com'].includes(normalizedEmail);
                             
        if (!isAuthorized) throw new Error("Cet email n'est pas encore autorisé par un administrateur.");
        
        const { error: signUpError } = await supabase.auth.signUp({
            email: normalizedEmail,
            password: password,
            options: { 
                data: { full_name: fullName }, 
                emailRedirectTo: window.location.href 
            },
        });
        if (signUpError) throw signUpError;
        setConfirmationSent(true);
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({
            email: normalizedEmail,
            password: password,
        });
        if (signInError) throw signInError;
      }
    } catch (err: any) {
      setError(err.message || "Erreur d'authentification.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center p-4 relative overflow-hidden font-sans">
      {/* Éléments décoratifs en arrière-plan */}
      <div className="absolute top-0 left-0 w-full h-full overflow-hidden z-0 opacity-30 pointer-events-none">
         <div className="absolute -top-[10%] -left-[5%] w-[60%] h-[60%] bg-indigo-900 rounded-full blur-[120px]"></div>
         <div className="absolute bottom-[0%] -right-[5%] w-[50%] h-[50%] bg-blue-900 rounded-full blur-[120px]"></div>
      </div>

      <div className="w-full max-w-lg bg-white rounded-3xl shadow-[0_32px_64px_-16px_rgba(0,0,0,0.5)] overflow-hidden z-10 relative border border-slate-200">
        {!isConfigured ? (
          <div className="p-8 md:p-10 animate-in fade-in slide-in-from-bottom-6 duration-700">
            <div className="flex justify-center mb-6">
                <div className="w-16 h-16 bg-amber-50 rounded-2xl flex items-center justify-center border border-amber-100 shadow-inner">
                    <Database className="w-8 h-8 text-amber-600" />
                </div>
            </div>
            
            <div className="text-center mb-8">
                <h2 className="text-2xl font-black text-slate-800 tracking-tight">Configuration Requise</h2>
                <p className="text-slate-500 text-sm mt-2">Connectez votre instance Supabase pour activer le stockage Cloud.</p>
            </div>

            <div className="space-y-6">
                <div className="bg-slate-50 rounded-2xl p-5 border border-slate-100 space-y-4">
                    <div className="flex items-start gap-3">
                        <div className="bg-slate-800 text-white min-w-[20px] h-5 rounded-full flex items-center justify-center text-[10px] font-bold mt-0.5 shrink-0">1</div>
                        <div>
                            <p className="text-xs font-bold text-slate-700 uppercase tracking-wider">Accès Dashboard</p>
                            <p className="text-[13px] text-slate-500 leading-relaxed">
                                Allez sur <a href="https://supabase.com/dashboard" target="_blank" className="text-indigo-600 font-semibold hover:underline inline-flex items-center gap-1">supabase.com <ExternalLink className="w-3 h-3" /></a>, créez un projet puis accédez à <b>Project Settings &gt; API</b>.
                            </p>
                        </div>
                    </div>
                    <div className="flex items-start gap-3">
                        <div className="bg-slate-800 text-white min-w-[20px] h-5 rounded-full flex items-center justify-center text-[10px] font-bold mt-0.5 shrink-0">2</div>
                        <div>
                            <p className="text-xs font-bold text-slate-700 uppercase tracking-wider">Copie des identifiants</p>
                            <p className="text-[13px] text-slate-500 leading-relaxed">Copiez la <b>Project URL</b> et la clé <b>anon/public</b> ci-dessous.</p>
                        </div>
                    </div>
                </div>

                <form onSubmit={handleSaveConfig} className="space-y-4">
                    <div className="space-y-1">
                        <label className="text-[11px] font-bold text-slate-400 uppercase ml-1">URL du Projet (Supabase URL)</label>
                        <div className="relative">
                            <Database className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                            <input 
                                required 
                                type="text" 
                                placeholder="https://xxxx.supabase.co" 
                                className="w-full pl-10 pr-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 transition-all" 
                                value={configUrl} 
                                onChange={e => setConfigUrl(e.target.value)} 
                            />
                        </div>
                    </div>
                    <div className="space-y-1">
                        <label className="text-[11px] font-bold text-slate-400 uppercase ml-1">Clé API Publique (anon/public)</label>
                        <div className="relative">
                            <Key className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                            <input 
                                required 
                                type="password" 
                                placeholder="eyJhbGciOiJIUzI1NiI..." 
                                className="w-full pl-10 pr-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 transition-all" 
                                value={configKey} 
                                onChange={e => setConfigKey(e.target.value)} 
                            />
                        </div>
                    </div>
                    
                    {error && (
                        <div className="flex items-center gap-2 p-3 bg-rose-50 text-rose-700 text-xs rounded-xl border border-rose-100 animate-in fade-in">
                            <AlertCircle className="w-4 h-4" /> <span>{error}</span>
                        </div>
                    )}

                    <button 
                        type="submit" 
                        disabled={isLoading}
                        className="w-full bg-slate-900 text-white py-3.5 rounded-xl font-bold hover:bg-slate-800 transition-all flex items-center justify-center gap-2 shadow-xl shadow-slate-900/10 active:scale-95 disabled:opacity-70"
                    >
                        {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRight className="w-4 h-4" />}
                        Valider la configuration
                    </button>
                </form>
            </div>
          </div>
        ) : (
          <div className="p-8 md:p-10 animate-in fade-in zoom-in-95 duration-500">
            <div className="flex justify-center mb-8">
              <div className="w-20 h-20 bg-indigo-600 rounded-2xl flex items-center justify-center shadow-[0_20px_40px_-10px_rgba(79,70,229,0.4)] border border-indigo-400 transform rotate-3">
                  <Printer className="w-10 h-10 text-white" />
              </div>
            </div>
            
            <h1 className="text-3xl font-black text-center text-slate-900 mb-2 tracking-tight">FabStock</h1>
            <p className="text-center text-slate-400 text-sm font-medium mb-10">
                {authMode === 'login' ? 'Heureux de vous revoir !' : authMode === 'signup' ? 'Bienvenue dans l\'équipe' : 'Récupération de compte'}
            </p>

            {confirmationSent ? (
                <div className="bg-emerald-50 border border-emerald-100 rounded-2xl p-8 text-center animate-in fade-in slide-in-from-bottom-4">
                    <CheckCircle2 className="w-12 h-12 text-emerald-500 mx-auto mb-4" />
                    <h3 className="text-xl font-bold text-emerald-900 mb-2">Vérifiez vos emails</h3>
                    <p className="text-sm text-emerald-700/80 leading-relaxed mb-6">Un lien de confirmation a été envoyé à <b>{email}</b>. Cliquez sur le lien pour activer votre compte.</p>
                    <button onClick={() => { setConfirmationSent(false); setAuthMode('login'); }} className="w-full py-3 bg-white border border-emerald-200 text-emerald-700 rounded-xl font-bold text-sm shadow-sm hover:bg-emerald-100 transition-colors">
                        Retour à la connexion
                    </button>
                </div>
            ) : resetSent ? (
                <div className="bg-indigo-50 border border-indigo-100 rounded-2xl p-8 text-center animate-in fade-in slide-in-from-bottom-4">
                    <Mail className="w-12 h-12 text-indigo-500 mx-auto mb-4" />
                    <h3 className="text-xl font-bold text-indigo-900 mb-2">Instructions envoyées</h3>
                    <p className="text-sm text-indigo-700/80 leading-relaxed mb-6">Si cet email existe, vous allez recevoir un lien pour réinitialiser votre mot de passe d'ici quelques instants.</p>
                    <button onClick={() => { setResetSent(false); setAuthMode('login'); }} className="w-full py-3 bg-white border border-indigo-200 text-indigo-700 rounded-xl font-bold text-sm shadow-sm hover:bg-indigo-100 transition-colors flex items-center justify-center gap-2">
                        <ArrowLeft className="w-4 h-4" /> Retour à la connexion
                    </button>
                </div>
            ) : (
                <form onSubmit={handleAuth} className="space-y-5">
                    {authMode === 'signup' && (
                        <div className="space-y-1">
                            <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Nom Complet</label>
                            <div className="relative">
                                <User className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
                                <input type="text" required className="w-full pl-11 pr-4 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl text-sm outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 transition-all" placeholder="Jean Dupont" value={fullName} onChange={(e) => setFullName(e.target.value)} />
                            </div>
                        </div>
                    )}
                    <div className="space-y-1">
                        <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Email professionnel</label>
                        <div className="relative">
                            <Mail className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
                            <input type="email" required className="w-full pl-11 pr-4 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl text-sm outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 transition-all" placeholder="votre@email.com" value={email} onChange={(e) => setEmail(e.target.value)} />
                        </div>
                    </div>
                    {authMode !== 'reset' && (
                        <div className="space-y-1">
                            <div className="flex justify-between items-center px-1">
                                <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest">Mot de passe</label>
                                {authMode === 'login' && (
                                    <button type="button" onClick={() => { setAuthMode('reset'); setError(null); }} className="text-[10px] font-black text-indigo-600 hover:text-indigo-800 transition-colors uppercase tracking-widest">Oublié ?</button>
                                )}
                            </div>
                            <div className="relative">
                                <Lock className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
                                <input type="password" required minLength={6} className="w-full pl-11 pr-4 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl text-sm outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 transition-all" placeholder="••••••••" value={password} onChange={(e) => setPassword(e.target.value)} />
                            </div>
                        </div>
                    )}
                    
                    {error && (
                        <div className="flex items-center gap-3 p-4 bg-rose-50 text-rose-700 text-xs rounded-2xl border border-rose-100 animate-in shake duration-500">
                            <AlertCircle className="w-4 h-4 shrink-0" /> <span>{error}</span>
                        </div>
                    )}

                    <button type="submit" disabled={isLoading} className="w-full bg-slate-900 text-white py-4 rounded-2xl font-black text-sm hover:bg-slate-800 transition-all flex items-center justify-center gap-2 shadow-xl shadow-slate-900/10 active:scale-95 disabled:opacity-70">
                        {isLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : (
                            <>
                                {authMode === 'login' ? 'Se connecter' : authMode === 'signup' ? "Créer mon compte" : "Réinitialiser"}
                                <ArrowRight className="w-4 h-4" />
                            </>
                        )}
                    </button>
                </form>
            )}

            {!confirmationSent && !resetSent && (
                <div className="mt-8 pt-8 border-t border-slate-100 flex flex-col items-center gap-4">
                    <button onClick={() => { setAuthMode(authMode === 'login' ? 'signup' : 'login'); setError(null); }} className="text-xs font-black text-indigo-600 hover:text-indigo-800 uppercase tracking-widest transition-colors">
                        {authMode === 'login' ? "S'inscrire comme nouveau membre" : "Retourner à la connexion"}
                    </button>
                    <div className="flex items-center gap-2 px-3 py-1.5 bg-slate-50 rounded-full border border-slate-200">
                        <Database className="w-3 h-3 text-slate-400" />
                        <span className="text-[9px] font-bold text-slate-400 uppercase tracking-tight">Base Cloud Connectée</span>
                    </div>
                </div>
            )}
          </div>
        )}
      </div>

      <p className="mt-8 text-slate-500 text-[10px] font-bold uppercase tracking-widest opacity-50 flex items-center gap-2">
          <Info className="w-3 h-3" /> Propulsé par Google Gemini & Supabase
      </p>
    </div>
  );
};

export default LoginScreen;
