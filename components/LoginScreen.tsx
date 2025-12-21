
import React, { useState, useEffect } from 'react';
import { createClient } from '@supabase/supabase-js';
import { AppSettings, TeamMember } from '../types';
import { Mail, ArrowRight, Loader2, AlertCircle, Lock, User, CheckCircle2, Database, Key, ArrowLeft, ShieldCheck, Cpu } from 'lucide-react';

interface LoginScreenProps {
  settings: AppSettings;
  teamMembers: TeamMember[];
  onLoginSuccess: (member: TeamMember) => void;
  onOpenSettings: () => void;
  onSaveSettings?: (settings: AppSettings) => void;
}

const LoginScreen: React.FC<LoginScreenProps> = ({ settings, teamMembers, onLoginSuccess, onSaveSettings }) => {
  const [authMode, setAuthMode] = useState<'login' | 'signup' | 'reset' | 'update-password'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [configUrl, setConfigUrl] = useState('');
  const [configKey, setConfigKey] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmationSent, setConfirmationSent] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [passwordUpdated, setPasswordUpdated] = useState(false);

  const isConfigured = settings.supabaseUrl && settings.supabaseKey && settings.supabaseUrl.startsWith("http");

  // Détection du flux de récupération ou d'inscription via l'URL
  useEffect(() => {
    const hash = window.location.hash;
    if (hash && hash.includes('type=recovery')) {
        setAuthMode('update-password');
    } else if (hash === '#signup') {
        setAuthMode('signup');
    }
  }, []);

  const handleSaveConfig = (e: React.FormEvent) => {
      e.preventDefault();
      if (!onSaveSettings) return;
      onSaveSettings({ ...settings, supabaseUrl: configUrl.trim(), supabaseKey: configKey.trim(), mode: 'supabase' });
  };

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsLoading(true);

    try {
      if (!isConfigured) throw new Error("Configuration Cloud manquante.");
      const normalizedEmail = email.toLowerCase().trim();
      const supabase = createClient(settings.supabaseUrl, settings.supabaseKey);

      if (authMode === 'update-password') {
          const { error: updError } = await supabase.auth.updateUser({ password: password });
          if (updError) throw updError;
          setPasswordUpdated(true);
          setTimeout(() => setAuthMode('login'), 3000);
      } else if (authMode === 'reset') {
          const { error: resetError } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
              redirectTo: window.location.origin + window.location.pathname,
          });
          if (resetError) throw resetError;
          setResetSent(true);
      } else if (authMode === 'signup') {
        if (password.length < 6) throw new Error("Le mot de passe doit faire au moins 6 caractères.");
        
        const isAuthorized = teamMembers.some(m => m.email?.toLowerCase() === normalizedEmail) || 
                             ['amirf.feiz@gmail.com', 'f.moutki@gmail.com'].includes(normalizedEmail);
                             
        if (!isAuthorized) throw new Error("Accès refusé. Votre email n'est pas habilité par l'administrateur SII.");
        
        const { error: signUpError } = await supabase.auth.signUp({
            email: normalizedEmail,
            password: password,
            options: { 
                data: { full_name: fullName }, 
                emailRedirectTo: window.location.origin + window.location.pathname
            },
        });

        if (signUpError) {
            // Gestion spécifique du message d'erreur SMTP Supabase
            if (signUpError.message.includes("confirmation email")) {
                throw new Error("L'inscription a fonctionné mais Supabase n'a pas pu envoyer le mail de confirmation (quota dépassé ou SMTP non configuré). Contactez votre administrateur pour confirmer votre compte manuellement dans la console Supabase.");
            }
            throw signUpError;
        }
        setConfirmationSent(true);
      } else {
        const { data, error: signInError } = await supabase.auth.signInWithPassword({
            email: normalizedEmail,
            password: password,
        });
        if (signInError) throw signInError;
        if (!data.user) throw new Error("Utilisateur introuvable.");
      }
    } catch (err: any) {
      console.error("Auth Error:", err);
      setError(err.message || "Une erreur est survenue lors de l'authentification.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0a0c10] flex flex-col items-center justify-center p-6 relative font-sans overflow-hidden">
      {/* Background Decor */}
      <div className="absolute inset-0 z-0 pointer-events-none">
         <div className="absolute top-0 left-0 w-full h-full bg-[radial-gradient(circle_at_50%_50%,#1e293b,transparent)] opacity-40"></div>
         <div className="absolute top-[-10%] left-[-10%] w-[40%] h-[40%] bg-indigo-600/20 blur-[120px] rounded-full"></div>
         <div className="absolute bottom-[-10%] right-[-10%] w-[40%] h-[40%] bg-blue-600/20 blur-[120px] rounded-full"></div>
      </div>

      <div className="w-full max-w-md z-10">
        <div className="bg-slate-900/60 backdrop-blur-2xl rounded-[2.5rem] shadow-[0_32px_80px_-16px_rgba(0,0,0,0.8)] border border-white/10 overflow-hidden animate-in fade-in zoom-in-95 duration-700">
          
          <div className="pt-12 pb-8 px-10 text-center relative overflow-hidden">
              <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-transparent via-indigo-500 to-transparent"></div>
              <div className="flex justify-center mb-6">
                  <div className="relative group">
                      <div className="w-20 h-20 bg-gradient-to-br from-indigo-500 to-blue-700 rounded-3xl flex items-center justify-center shadow-2xl group-hover:scale-110 transition-transform duration-500">
                          <Cpu className="w-10 h-10 text-white" />
                      </div>
                      <div className="absolute -bottom-2 -right-2 w-8 h-8 bg-emerald-500 rounded-xl flex items-center justify-center border-[3px] border-slate-900 shadow-xl">
                          <ShieldCheck className="w-4 h-4 text-white" />
                      </div>
                  </div>
              </div>
              <h1 className="text-3xl font-black tracking-tight text-white italic">
                  SII <span className="text-indigo-400">FABSTOCK</span>
              </h1>
              <p className="text-slate-400 text-[10px] font-bold uppercase tracking-[0.1em] mt-3 leading-relaxed max-w-[280px] mx-auto">
                Portail de gestion de stock des fab labs SII
              </p>
          </div>

          {!isConfigured ? (
            <div className="p-10 space-y-6">
              <div className="text-center">
                  <h2 className="text-lg font-bold text-slate-100 flex items-center justify-center gap-2">
                    <Database className="w-5 h-5 text-indigo-400" /> Infrastructure Cloud
                  </h2>
                  <p className="text-slate-400 text-xs mt-2">Paramétrez votre instance Supabase pour activer le portail.</p>
              </div>
              <form onSubmit={handleSaveConfig} className="space-y-4">
                  <div className="space-y-2">
                      <label className="text-[10px] font-bold text-indigo-400 uppercase tracking-widest ml-1">Project URL</label>
                      <input required type="text" placeholder="https://..." className="w-full px-5 py-3.5 bg-white/5 border border-white/10 rounded-2xl text-sm outline-none focus:ring-2 focus:ring-indigo-500/50 transition-all text-white" value={configUrl} onChange={e => setConfigUrl(e.target.value)} />
                  </div>
                  <div className="space-y-2">
                      <label className="text-[10px] font-bold text-indigo-400 uppercase tracking-widest ml-1">Anon Key</label>
                      <input required type="password" placeholder="votre-clé-publique..." className="w-full px-5 py-3.5 bg-white/5 border border-white/10 rounded-2xl text-sm outline-none focus:ring-2 focus:ring-indigo-500/50 transition-all text-white" value={configKey} onChange={e => setConfigKey(e.target.value)} />
                  </div>
                  <button type="submit" className="w-full bg-white text-slate-950 py-4 rounded-2xl font-black text-sm hover:bg-indigo-50 hover:text-indigo-600 transition-all mt-4 flex items-center justify-center gap-2 shadow-xl">
                      Initialiser la liaison SII
                  </button>
              </form>
            </div>
          ) : (
            <div className="px-10 pb-12">
              {confirmationSent ? (
                  <div className="text-center py-8 animate-in fade-in slide-in-from-bottom-4">
                      <div className="w-20 h-20 bg-emerald-500/10 rounded-full flex items-center justify-center mx-auto mb-6">
                          <CheckCircle2 className="w-10 h-10 text-emerald-500" />
                      </div>
                      <h3 className="text-xl font-bold text-white mb-3">Vérification Requise</h3>
                      <p className="text-sm text-slate-400 leading-relaxed mb-8">Un lien de confirmation a été envoyé à <b>{email}</b>. Confirmez votre email pour activer votre accès SII.</p>
                      <button onClick={() => { setConfirmationSent(false); setAuthMode('login'); }} className="w-full py-4 bg-white/5 border border-white/10 text-white rounded-2xl font-bold hover:bg-white/10 transition-colors">Retour au portail</button>
                  </div>
              ) : resetSent ? (
                  <div className="text-center py-8 animate-in fade-in slide-in-from-bottom-4">
                      <div className="w-20 h-20 bg-indigo-500/10 rounded-full flex items-center justify-center mx-auto mb-6">
                          <Mail className="w-10 h-10 text-indigo-500" />
                      </div>
                      <h3 className="text-xl font-bold text-white mb-3">Récupération</h3>
                      <p className="text-sm text-slate-400 leading-relaxed mb-8">Si un compte existe pour <b>{email}</b>, vous recevrez un lien de réinitialisation sous peu.</p>
                      <button onClick={() => { setResetSent(false); setAuthMode('login'); }} className="w-full py-4 bg-white/5 border border-white/10 text-white rounded-2xl font-bold hover:bg-white/10 transition-colors flex items-center justify-center gap-2">
                          <ArrowLeft className="w-4 h-4" /> Revenir
                      </button>
                  </div>
              ) : passwordUpdated ? (
                <div className="text-center py-8 animate-in fade-in slide-in-from-bottom-4">
                    <div className="w-20 h-20 bg-emerald-500/10 rounded-full flex items-center justify-center mx-auto mb-6">
                        <CheckCircle2 className="w-10 h-10 text-emerald-500" />
                    </div>
                    <h3 className="text-xl font-bold text-white mb-3">Succès</h3>
                    <p className="text-sm text-slate-400 leading-relaxed">Votre mot de passe a été mis à jour avec succès. Redirection...</p>
                </div>
              ) : (
                  <form onSubmit={handleAuth} className="space-y-5">
                      <div className="text-center mb-8">
                          <h2 className="text-lg font-bold text-white">
                              {authMode === 'login' && 'Authentification Équipe'}
                              {authMode === 'signup' && 'Nouvel Accès SII'}
                              {authMode === 'reset' && 'Mot de passe perdu'}
                              {authMode === 'update-password' && 'Nouveau mot de passe'}
                          </h2>
                          <p className="text-slate-500 text-[10px] uppercase tracking-widest mt-1">Saisie sécurisée des accès</p>
                      </div>

                      {authMode === 'signup' && (
                          <div className="space-y-1.5">
                              <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Nom Complet</label>
                              <div className="relative">
                                  <User className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500 w-4 h-4" />
                                  <input type="text" required className="w-full pl-11 pr-5 py-3.5 bg-white/5 border border-white/10 rounded-2xl text-sm outline-none focus:ring-2 focus:ring-indigo-500/40 transition-all text-white placeholder:text-slate-600" placeholder="Prénom Nom" value={fullName} onChange={(e) => setFullName(e.target.value)} />
                              </div>
                          </div>
                      )}

                      {authMode !== 'update-password' && (
                        <div className="space-y-1.5">
                            <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Email Professionnel</label>
                            <div className="relative">
                                <Mail className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500 w-4 h-4" />
                                <input type="email" required className="w-full pl-11 pr-5 py-3.5 bg-white/5 border border-white/10 rounded-2xl text-sm outline-none focus:ring-2 focus:ring-indigo-500/40 transition-all text-white placeholder:text-slate-600" placeholder="nom@sii.fr" value={email} onChange={(e) => setEmail(e.target.value)} />
                            </div>
                        </div>
                      )}

                      {authMode !== 'reset' && (
                          <div className="space-y-1.5">
                              <div className="flex justify-between items-center px-1">
                                  <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest">
                                      {authMode === 'update-password' ? 'Saisissez votre nouveau code' : "Code d'accès"}
                                  </label>
                                  {authMode === 'login' && (
                                      <button type="button" onClick={() => setAuthMode('reset')} className="text-[9px] font-bold text-indigo-400 hover:text-indigo-300 transition-colors uppercase tracking-widest">Oublié ?</button>
                                  )}
                              </div>
                              <div className="relative">
                                  <Lock className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500 w-4 h-4" />
                                  <input type="password" required minLength={6} className="w-full pl-11 pr-5 py-3.5 bg-white/5 border border-white/10 rounded-2xl text-sm outline-none focus:ring-2 focus:ring-indigo-500/40 transition-all text-white placeholder:text-slate-600" placeholder="••••••••" value={password} onChange={(e) => setPassword(e.target.value)} />
                              </div>
                          </div>
                      )}

                      {error && (
                          <div className="flex items-start gap-3 p-4 bg-rose-500/10 text-rose-400 text-[11px] rounded-2xl border border-rose-500/20 animate-in shake duration-500">
                              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> 
                              <span className="leading-relaxed">{error}</span>
                          </div>
                      )}

                      <button type="submit" disabled={isLoading} className="w-full group bg-indigo-600 text-white py-4 rounded-2xl font-black text-sm hover:bg-indigo-500 transition-all flex items-center justify-center gap-2 shadow-2xl shadow-indigo-600/20 active:scale-[0.98] disabled:opacity-50 mt-4">
                          {isLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : (
                              <>
                                  {authMode === 'login' && 'Ouvrir la session SII'}
                                  {authMode === 'signup' && "Créer mon profil"}
                                  {authMode === 'reset' && "Demander l'accès"}
                                  {authMode === 'update-password' && 'Confirmer le nouveau code'}
                                  <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                              </>
                          )}
                      </button>
                      
                      <div className="pt-8 border-t border-white/5 flex flex-col items-center gap-4">
                          <button type="button" onClick={() => setAuthMode(authMode === 'login' ? 'signup' : 'login')} className="text-[10px] font-bold text-slate-500 hover:text-indigo-400 uppercase tracking-widest transition-colors">
                              {authMode === 'login' ? "S'inscrire comme nouveau membre" : "Retour à l'identification"}
                          </button>
                          <div className="h-1 w-8 bg-slate-800 rounded-full"></div>
                      </div>
                  </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default LoginScreen;
