import React, { useState, useEffect } from 'react';
import { createClient } from '@supabase/supabase-js';
import { AppSettings, TeamMember } from '../types';
import { Mail, ArrowRight, Loader2, AlertCircle, Lock, User, CheckCircle2, Cpu, Settings } from 'lucide-react';
import emailjs from '@emailjs/browser';

interface LoginScreenProps {
  settings: AppSettings;
  teamMembers: TeamMember[];
  onLoginSuccess: (member: TeamMember) => void;
  onOpenSettings: () => void;
  onSaveSettings?: (settings: AppSettings) => void;
}

const LoginScreen: React.FC<LoginScreenProps> = ({ settings, teamMembers, onLoginSuccess, onOpenSettings }) => {
  const [authMode, setAuthMode] = useState<'login' | 'signup' | 'reset' | 'update-password'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const isConfigured = settings.supabaseUrl && settings.supabaseKey && settings.supabaseUrl.startsWith("http");

  useEffect(() => {
    const handleHash = () => {
        const hash = window.location.hash;
        if (hash === '#signup') {
            setAuthMode('signup');
        } else if (hash.includes('type=recovery')) {
            setAuthMode('update-password');
        }
    };
    handleHash();
    window.addEventListener('hashchange', handleHash);
    return () => window.removeEventListener('hashchange', handleHash);
  }, []);

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setIsLoading(true);

    try {
      if (!isConfigured) throw new Error("Configuration Cloud manquante. Cliquez sur l'icône de réglages en haut à droite.");
      const normalizedEmail = email.toLowerCase().trim();
      const supabase = createClient(settings.supabaseUrl, settings.supabaseKey);

      if (authMode === 'signup') {
        if (password.length < 6) throw new Error("Le mot de passe doit faire au moins 6 caractères.");
        
        const isAuthorized = teamMembers.some(m => m.email?.toLowerCase() === normalizedEmail) || 
                             ['amirf.feiz@gmail.com', 'f.moutki@gmail.com'].includes(normalizedEmail);
                             
        if (!isAuthorized) throw new Error("Accès refusé. Votre email n'est pas habilité par l'administrateur.");
        
        const { error: signUpError } = await supabase.auth.signUp({
            email: normalizedEmail,
            password: password,
            options: { data: { full_name: fullName } },
        });

        if (signUpError) {
            if (signUpError.message.includes("confirmation email") || signUpError.message.includes("provider")) {
                setSuccessMsg("Votre profil a été créé ! Vous pouvez maintenant essayer de vous connecter.");
                setTimeout(() => setAuthMode('login'), 2000);
            } else {
                throw signUpError;
            }
        } else {
            setSuccessMsg("Profil créé avec succès ! Connectez-vous pour accéder au stock.");
            setTimeout(() => setAuthMode('login'), 2000);
        }
      } 
      else if (authMode === 'reset') {
          const serviceId = (import.meta as any).env?.VITE_EMAILJS_SERVICE_ID || settings?.emailjsServiceId;
          const templateId = (import.meta as any).env?.VITE_EMAILJS_TEMPLATE_ID || settings?.emailjsTemplateId;
          const publicKey = (import.meta as any).env?.VITE_EMAILJS_PUBLIC_KEY || settings?.emailjsPublicKey;

          if (serviceId && templateId && publicKey) {
            await emailjs.send(
                serviceId,
                templateId,
                { 
                    to_name: "Admin SII",
                    user_email: normalizedEmail, 
                    message: `Demande de réinitialisation pour le compte : ${normalizedEmail}`,
                    to_email: teamMembers.find(m => m.role === 'Admin')?.email || 'amirf.feiz@gmail.com'
                },
                publicKey
            );
            setSuccessMsg("Demande envoyée à l'administrateur. Une action manuelle est requise.");
          } else {
            const { error: resetError } = await supabase.auth.resetPasswordForEmail(normalizedEmail);
            if (resetError) throw resetError;
            setSuccessMsg("Si un compte existe, un mail de récupération a été envoyé.");
          }
      } 
      else if (authMode === 'update-password') {
          const { error: updError } = await supabase.auth.updateUser({ password });
          if (updError) throw updError;
          setSuccessMsg("Mot de passe mis à jour !");
          setTimeout(() => { setAuthMode('login'); window.location.hash = ''; }, 3000);
      }
      else {
        const { error: signInError } = await supabase.auth.signInWithPassword({
            email: normalizedEmail,
            password: password,
        });
        if (signInError) throw signInError;
      }
    } catch (err: any) {
      setError(err.message || "Une erreur est survenue.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0a0c10] flex flex-col items-center justify-center p-6 relative font-sans overflow-hidden">
      <div className="absolute top-6 right-6 z-20">
          <button 
            onClick={onOpenSettings}
            className="p-3 bg-white/5 hover:bg-white/10 border border-white/10 rounded-2xl text-slate-400 hover:text-white transition-all group"
            title="Paramètres Cloud"
          >
              <Settings className="w-5 h-5 group-hover:rotate-45 transition-transform" />
          </button>
      </div>

      <div className="w-full max-w-md z-10">
        <div className="bg-slate-900/60 backdrop-blur-2xl rounded-[2.5rem] shadow-2xl border border-white/10 overflow-hidden">
          
          <div className="pt-12 pb-8 px-10 text-center">
              <div className="flex justify-center mb-6">
                  <div className="w-16 h-16 bg-gradient-to-br from-indigo-500 to-blue-700 rounded-2xl flex items-center justify-center shadow-xl">
                      <Cpu className="w-8 h-8 text-white" />
                  </div>
              </div>
              <h1 className="text-2xl font-black text-white italic uppercase tracking-tight">
                  SII <span className="text-indigo-400">FABSTOCK</span>
              </h1>
              <p className="text-[10px] text-slate-500 mt-2 font-bold uppercase tracking-wider leading-tight">
                Portail de gestion de stock de l'équipe SII
              </p>
          </div>

          <div className="px-10 pb-12">
              {successMsg ? (
                <div className="text-center py-6 animate-in zoom-in-95">
                    <div className="w-16 h-16 bg-emerald-500/10 rounded-full flex items-center justify-center mx-auto mb-4">
                        <CheckCircle2 className="w-8 h-8 text-emerald-500" />
                    </div>
                    <p className="text-slate-300 text-sm mb-6">{successMsg}</p>
                    <button 
                        onClick={() => { setSuccessMsg(null); setAuthMode('login'); }} 
                        className="text-indigo-400 text-xs font-bold uppercase tracking-widest hover:text-indigo-300 transition-colors"
                    >
                        Continuer
                    </button>
                </div>
              ) : (
                <form onSubmit={handleAuth} className="space-y-5">
                    <div className="text-center mb-6">
                        <h2 className="text-lg font-bold text-white">
                            {authMode === 'login' && 'Identification'}
                            {authMode === 'signup' && 'Nouvel Accès'}
                            {authMode === 'reset' && 'Récupération'}
                            {authMode === 'update-password' && 'Nouveau mot de passe'}
                        </h2>
                    </div>

                    {!isConfigured && (
                      <div className="p-4 bg-amber-500/10 border border-amber-500/20 rounded-2xl mb-4 text-center">
                        <p className="text-[10px] text-amber-500 font-bold uppercase tracking-widest mb-2">
                          ⚠️ Configuration Cloud manquante
                        </p>
                        <button 
                            type="button" 
                            onClick={onOpenSettings}
                            className="text-[9px] bg-amber-500 text-slate-900 px-3 py-1 rounded-full font-black uppercase tracking-tighter"
                        >
                            Saisir les clés maintenant
                        </button>
                      </div>
                    )}

                    {authMode === 'signup' && (
                        <div className="relative group">
                            <User className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500 group-focus-within:text-indigo-400 transition-colors" />
                            <input type="text" required className="w-full pl-11 pr-5 py-3.5 bg-white/5 border border-white/10 rounded-2xl text-white text-sm outline-none focus:ring-2 focus:ring-indigo-500/50" placeholder="Nom Complet" value={fullName} onChange={(e) => setFullName(e.target.value)} />
                        </div>
                    )}

                    {authMode !== 'update-password' && (
                        <div className="relative group">
                            <Mail className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500 group-focus-within:text-indigo-400 transition-colors" />
                            <input type="email" required className="w-full pl-11 pr-5 py-3.5 bg-white/5 border border-white/10 rounded-2xl text-white text-sm outline-none focus:ring-2 focus:ring-indigo-500/50" placeholder="Email professionnel" value={email} onChange={(e) => setEmail(e.target.value)} />
                        </div>
                    )}

                    {authMode !== 'reset' && (
                        <div className="relative group">
                            <Lock className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500 group-focus-within:text-indigo-400 transition-colors" />
                            <input type="password" required minLength={6} className="w-full pl-11 pr-5 py-3.5 bg-white/5 border border-white/10 rounded-2xl text-white text-sm outline-none focus:ring-2 focus:ring-indigo-500/50" placeholder="Mot de passe" value={password} onChange={(e) => setPassword(e.target.value)} />
                        </div>
                    )}

                    {error && (
                        <div className="p-3 bg-rose-500/10 text-rose-400 text-[11px] rounded-xl border border-rose-500/20 flex gap-2 animate-in slide-in-from-top-2">
                            <AlertCircle className="w-4 h-4 shrink-0" /> {error}
                        </div>
                    )}

                    <button type="submit" disabled={isLoading} className="w-full bg-indigo-600 text-white py-4 rounded-2xl font-black text-sm hover:bg-indigo-500 transition-all flex items-center justify-center gap-2 shadow-lg shadow-indigo-900/40 active:scale-95 disabled:opacity-50">
                        {isLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : (
                            <>
                                {authMode === 'login' ? 'Connexion' : authMode === 'signup' ? 'Valider le profil' : 'Envoyer la demande'}
                                <ArrowRight className="w-4 h-4" />
                            </>
                        )}
                    </button>
                    
                    <div className="pt-6 border-t border-white/5 flex flex-col items-center gap-4">
                        <button type="button" onClick={() => { setAuthMode(authMode === 'login' ? 'signup' : 'login'); window.location.hash = authMode === 'login' ? '#signup' : ''; }} className="text-[10px] font-bold text-slate-500 hover:text-indigo-400 uppercase tracking-widest transition-colors">
                            {authMode === 'login' ? "S'inscrire comme nouveau membre" : "Déjà un compte ? Retour à l'accueil"}
                        </button>
                        {authMode === 'login' && (
                            <button type="button" onClick={() => setAuthMode('reset')} className="text-[10px] font-bold text-slate-600 hover:text-indigo-400 uppercase tracking-widest transition-colors">Mot de passe oublié ?</button>
                        )}
                    </div>
                </form>
              )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default LoginScreen;