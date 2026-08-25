import React, { useState, useEffect } from 'react';
import { SupabaseClient } from '@supabase/supabase-js';
import { AppSettings, TeamMember } from '../types';
import { Mail, ArrowRight, Loader2, AlertCircle, Lock, CheckCircle2 } from 'lucide-react';

interface LoginScreenProps {
  settings: AppSettings;
  teamMembers: TeamMember[];
  onLoginSuccess: (member: TeamMember) => void;
  onOpenSettings: () => void;
  onSaveSettings?: (settings: AppSettings) => void;
  supabase?: SupabaseClient | null;
}

const LoginScreen: React.FC<LoginScreenProps> = ({ settings, onOpenSettings, supabase }) => {
  const [authMode, setAuthMode] = useState<'login' | 'reset' | 'update-password' | 'accept-invite'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [recoveryLink, setRecoveryLink] = useState<string | null>(null);

  const isConfigured = !!(settings.supabaseUrl && settings.supabaseKey && settings.supabaseUrl.startsWith('http'));

  useEffect(() => {
    if (!supabase) return;

    const exchangeToken = async () => {
      const searchParams = new URLSearchParams(window.location.search);
      const hashParams   = new URLSearchParams(window.location.hash.substring(1));

      // Erreur retournée par Supabase dans le hash
      const hashError = hashParams.get('error_code') || hashParams.get('error');
      if (hashError) {
        if (hashError === 'otp_expired') {
          setError("Ce lien d'invitation a expiré.");
        } else {
          setError(`Lien invalide : ${hashParams.get('error_description') || hashError}`);
        }
        window.history.replaceState({}, document.title, window.location.pathname);
        return;
      }

      // Uniquement le token_hash PKCE depuis les query params — jamais l'access_token JWT du hash
      const tokenHash = searchParams.get('token_hash');

      // Le type peut venir de l'URL (si le hash est encore présent) ou du flag posé
      // dans index.tsx avant que supabase-js efface le hash de façon asynchrone.
      const type = searchParams.get('type')
        || hashParams.get('type')
        || sessionStorage.getItem('awaitingPasswordSetup');

      if (!type || type === '1') return; // '1' est un flag générique sans type précis

      if (type === 'invite') {
        if (tokenHash) {
          const { error: verifyErr } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: 'invite' });
          if (verifyErr) {
            sessionStorage.removeItem('awaitingPasswordSetup');
            setError("Lien d'invitation invalide ou expiré."); return;
          }
        }
        // Session déjà établie (flux implicite) — le flag sessionStorage est déjà posé
        setAuthMode('accept-invite');
        window.history.replaceState({}, document.title, window.location.pathname);
      } else if (type === 'recovery') {
        if (tokenHash) {
          const { error: verifyErr } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: 'recovery' });
          if (verifyErr) { setError("Lien de récupération invalide ou expiré."); return; }
        }
        setAuthMode('update-password');
        window.history.replaceState({}, document.title, window.location.pathname);
      }
    };

    exchangeToken();
  }, [supabase]);

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setIsLoading(true);

    try {
      if (!supabase) throw new Error("Configuration Cloud manquante. Cliquez sur l'icône de réglages en haut à droite.");
      const normalizedEmail = email.toLowerCase().trim();

      if (authMode === 'reset') {
        // Vérifier que l'email existe dans la table team_members avant d'envoyer
        const { data: found, error: lookupError } = await supabase
          .from('team_members')
          .select('id')
          .eq('email', normalizedEmail)
          .maybeSingle();

        // Si la requête réussit mais l'email est inconnu → message neutre sans envoi
        if (!lookupError && !found) {
          setSuccessMsg("Si un compte est associé à cet email, un lien vous a été envoyé.");
          setIsLoading(false);
          return;
        }

        const redirectTo = window.location.origin + window.location.pathname.replace(/\/+$/, '');
        const res = await fetch(`${settings.supabaseUrl}/functions/v1/invite-user`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${settings.supabaseKey}`,
            'apikey': settings.supabaseKey,
          },
          body: JSON.stringify({ email: normalizedEmail, redirectTo }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || "Erreur lors de la récupération.");
        if (data.action_link) {
          setRecoveryLink(data.action_link);
          setSuccessMsg("Cliquez sur le bouton ci-dessous pour accéder à la réinitialisation :");
        } else {
          setSuccessMsg("Un lien de réinitialisation a été envoyé à votre adresse email.");
        }
      }
      else if (authMode === 'update-password' || authMode === 'accept-invite') {
        if (password !== confirmPassword) throw new Error("Les deux mots de passe ne correspondent pas.");
        sessionStorage.removeItem('awaitingPasswordSetup');
        const { error: updError } = await supabase.auth.updateUser({ password });
        if (updError) throw updError;
        setSuccessMsg(authMode === 'accept-invite' ? "Mot de passe défini ! Bienvenue sur FabStock." : "Mot de passe mis à jour !");
        setTimeout(() => { setAuthMode('login'); }, 3000);
      }
      else {
        const { error: signInError } = await supabase.auth.signInWithPassword({ email: normalizedEmail, password });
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
<div className="w-full max-w-md z-10">
        <div className="bg-slate-900/60 backdrop-blur-2xl rounded-[2.5rem] shadow-2xl border border-white/10 overflow-hidden">

          <div className="pt-12 pb-8 px-10 text-center">
            <div className="flex justify-center mb-6">
              <img
                src="/logo-lgb.png"
                alt="Lycée Georges Brassens — Évry-Courcouronnes"
                className="w-52 h-auto"
              />
            </div>
            {/* Filet aux trois couleurs du lycée */}
            <div className="mx-auto mb-6 h-0.5 w-24 rounded-full bg-gradient-to-r from-lgb-pink via-lgb-orange to-lgb-green" />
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
                {recoveryLink && (
                  <a
                    href={recoveryLink}
                    className="block w-full bg-indigo-600 text-white py-3 rounded-2xl font-black text-sm hover:bg-indigo-500 transition-all text-center mb-4"
                  >
                    Réinitialiser mon mot de passe →
                  </a>
                )}
                <button
                  onClick={() => { setSuccessMsg(null); setRecoveryLink(null); setAuthMode('login'); }}
                  className="text-indigo-400 text-xs font-bold uppercase tracking-widest hover:text-indigo-300 transition-colors"
                >
                  Retour à la connexion
                </button>
              </div>
            ) : (
              <form onSubmit={handleAuth} className="space-y-5">
                <div className="text-center mb-6">
                  <h2 className="text-lg font-bold text-white">
                    {authMode === 'login'          && 'Identification'}
                    {authMode === 'reset'          && 'Récupération'}
                    {authMode === 'update-password'&& 'Nouveau mot de passe'}
                    {authMode === 'accept-invite'  && 'Choisir un mot de passe'}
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

                {authMode !== 'update-password' && authMode !== 'accept-invite' && (
                  <div className="relative group">
                    <Mail className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500 group-focus-within:text-indigo-400 transition-colors" />
                    <input
                      type="email" required
                      className="w-full pl-11 pr-5 py-3.5 bg-white/5 border border-white/10 rounded-2xl text-white text-sm outline-none focus:ring-2 focus:ring-indigo-500/50"
                      placeholder="Email professionnel"
                      value={email} onChange={(e) => setEmail(e.target.value)}
                    />
                  </div>
                )}

                {authMode !== 'reset' && (
                  <div className="relative group">
                    <Lock className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500 group-focus-within:text-indigo-400 transition-colors" />
                    <input
                      type="password" required minLength={6}
                      className="w-full pl-11 pr-5 py-3.5 bg-white/5 border border-white/10 rounded-2xl text-white text-sm outline-none focus:ring-2 focus:ring-indigo-500/50"
                      placeholder={authMode === 'accept-invite' ? 'Choisir un mot de passe (6 car. min.)' : 'Mot de passe'}
                      value={password} onChange={(e) => setPassword(e.target.value)}
                    />
                  </div>
                )}

                {(authMode === 'accept-invite' || authMode === 'update-password') && (
                  <div className="relative group">
                    <Lock className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500 group-focus-within:text-indigo-400 transition-colors" />
                    <input
                      type="password" required minLength={6}
                      className="w-full pl-11 pr-5 py-3.5 bg-white/5 border border-white/10 rounded-2xl text-white text-sm outline-none focus:ring-2 focus:ring-indigo-500/50"
                      placeholder="Confirmer le mot de passe"
                      value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)}
                    />
                  </div>
                )}

                {error && (
                  <div className="p-3 bg-rose-500/10 text-rose-400 text-[11px] rounded-xl border border-rose-500/20 flex gap-2 animate-in slide-in-from-top-2">
                    <AlertCircle className="w-4 h-4 shrink-0" /> {error}
                  </div>
                )}

                <button
                  type="submit" disabled={isLoading}
                  className="w-full bg-indigo-600 text-white py-4 rounded-2xl font-black text-sm hover:bg-indigo-500 transition-all flex items-center justify-center gap-2 shadow-lg shadow-indigo-900/40 active:scale-95 disabled:opacity-50"
                >
                  {isLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : (
                    <>
                      {authMode === 'login'           ? 'Connexion'
                       : authMode === 'accept-invite' ? 'Définir mon mot de passe'
                       : authMode === 'update-password'? 'Mettre à jour'
                       : 'Envoyer le lien'}
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>

                <div className="pt-6 border-t border-white/5 flex flex-col items-center gap-4">
                  {(authMode === 'login' || authMode === 'reset') && (
                    <button
                      type="button"
                      onClick={() => setAuthMode(authMode === 'login' ? 'reset' : 'login')}
                      className="text-[10px] font-bold text-slate-600 hover:text-indigo-400 uppercase tracking-widest transition-colors"
                    >
                      {authMode === 'login' ? 'Mot de passe oublié ?' : '← Retour à la connexion'}
                    </button>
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
