
import React, { useState } from 'react';
import { createClient } from '@supabase/supabase-js';
import { AppSettings, TeamMember } from '../types';
import { Mail, ArrowRight, Settings, Loader2, AlertCircle, Lock, User, CheckCircle2, Cloud, Database, Key, Printer, HelpCircle } from 'lucide-react';

interface LoginScreenProps {
  settings: AppSettings;
  teamMembers: TeamMember[];
  onLoginSuccess: (member: TeamMember) => void;
  onOpenSettings: () => void;
  onSaveSettings?: (settings: AppSettings) => void; // New prop to allow saving settings from here
}

const LoginScreen: React.FC<LoginScreenProps> = ({ settings, teamMembers, onLoginSuccess, onOpenSettings, onSaveSettings }) => {
  const [authMode, setAuthMode] = useState<'login' | 'signup' | 'reset'>('login');
  
  // Auth Form State
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  
  // Config Form State
  const [configUrl, setConfigUrl] = useState('');
  const [configKey, setConfigKey] = useState('');

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmationSent, setConfirmationSent] = useState(false);
  const [resetSent, setResetSent] = useState(false);

  // Vérification : L'URL doit être définie et ne pas être le placeholder
  const isConfigured = settings.supabaseUrl && settings.supabaseKey && !settings.supabaseUrl.includes("VOTRE_URL");

  const handleSaveConfig = (e: React.FormEvent) => {
      e.preventDefault();
      if (!onSaveSettings) return;
      
      if (!configUrl.trim() || !configKey.trim()) {
          setError("Veuillez remplir les deux champs.");
          return;
      }
      
      onSaveSettings({
          ...settings,
          supabaseUrl: configUrl.trim(),
          supabaseKey: configKey.trim(),
          mode: 'supabase'
      });
      // Le composant App détectera le changement et rechargera les données
      window.location.reload(); // Simple reload to ensure clean connection state
  };

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsLoading(true);

    try {
      if (!isConfigured) {
          throw new Error("Configuration manquante.");
      }

      const normalizedEmail = email.toLowerCase().trim();
      const supabase = createClient(settings.supabaseUrl, settings.supabaseKey);

      // --- MOT DE PASSE OUBLIÉ ---
      if (authMode === 'reset') {
          const { error: resetError } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
              redirectTo: window.location.href, // Redirige vers l'app après clic dans l'email
          });
          if (resetError) throw resetError;
          setResetSent(true);
      }
      // --- INSCRIPTION (SIGN UP) ---
      else if (authMode === 'signup') {
        if (!password || password.length < 6) throw new Error("Le mot de passe doit contenir au moins 6 caractères.");
        if (!fullName.trim()) throw new Error("Le nom est obligatoire.");

        // 1. VERIFICATION WHITELIST
        // On vérifie si l'email existe dans la table 'team' (chargée dans teamMembers)
        // EXCEPTION POUR BOOTSTRAP : Fahd et Farid peuvent toujours créer leur compte initial, même si la table est vide.
        const superAdmins = ['amirf.feiz@gmail.com', 'f.moutki@gmail.com'];
        const isSuperAdmin = superAdmins.includes(normalizedEmail);
        
        const isAuthorized = isSuperAdmin || teamMembers.some(member => member.email && member.email.toLowerCase() === normalizedEmail);

        if (!isAuthorized) {
            throw new Error("Cet email n'est pas autorisé. Demandez à un administrateur de vous ajouter à l'équipe avant de créer votre compte.");
        }

        // 2. TENTATIVE D'INSCRIPTION
        const { error: signUpError } = await supabase.auth.signUp({
            email: normalizedEmail,
            password: password,
            options: {
              data: { full_name: fullName },
              emailRedirectTo: window.location.href,
            },
        });

        if (signUpError) {
            // Si l'utilisateur existe déjà, Supabase peut renvoyer une erreur spécifique ou envoyer un mail générique.
            if (signUpError.message.includes("User already registered")) {
                 throw new Error("Ce compte existe déjà. Veuillez vous connecter ou réinitialiser votre mot de passe.");
            }
            throw signUpError;
        }
        
        setConfirmationSent(true);
      } 
      
      // --- CONNEXION (LOGIN) ---
      else {
        if (!password) throw new Error("Veuillez entrer votre mot de passe.");

        const { error: signInError } = await supabase.auth.signInWithPassword({
            email: normalizedEmail,
            password: password,
        });

        if (signInError) {
             if (signInError.message.includes("Email not confirmed")) {
               throw new Error("Votre email n'est pas encore confirmé. Vérifiez votre boîte de réception.");
             } else if (signInError.message.includes("Invalid login credentials")) {
               // Message personnalisé si c'est potentiellement un admin qui n'a pas encore créé son compte
               const superAdmins = ['amirf.feiz@gmail.com', 'f.moutki@gmail.com'];
               if (superAdmins.includes(normalizedEmail)) {
                   throw new Error("Compte introuvable ou mot de passe incorrect. Si c'est votre première visite, veuillez utiliser l'onglet 'Créer un profil' pour enregistrer votre compte administrateur.");
               }
               throw new Error("Email ou mot de passe incorrect.");
             }
             throw signInError;
        }
      }

    } catch (err: any) {
      console.error(err);
      setError(err.message || "Une erreur est survenue.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-900 flex flex-col items-center justify-center p-4 relative overflow-hidden">
      {/* Background decoration */}
      <div className="absolute top-0 left-0 w-full h-full overflow-hidden z-0 opacity-20 pointer-events-none">
         <div className="absolute -top-[20%] -left-[10%] w-[50%] h-[50%] bg-indigo-600 rounded-full blur-[100px]"></div>
         <div className="absolute top-[60%] -right-[10%] w-[40%] h-[60%] bg-blue-600 rounded-full blur-[100px]"></div>
      </div>

      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl overflow-hidden z-10 relative">
        <div className="p-8">
          {/* Logo Imprimante 3D (Droit et sans inclinaison) */}
          <div className="flex justify-center mb-8">
            <div className="w-24 h-24 bg-gradient-to-b from-slate-800 to-slate-900 rounded-2xl flex items-center justify-center shadow-xl shadow-indigo-200/50 border border-slate-700 relative overflow-hidden">
                {/* Glow interne */}
                <div className="absolute inset-0 bg-indigo-500/5 rounded-2xl pointer-events-none"></div>
                <div className="absolute -top-10 -right-10 w-20 h-20 bg-indigo-500/20 blur-xl rounded-full"></div>
                
                {/* Icone Imprimante */}
                <Printer className="w-12 h-12 text-indigo-400 relative z-10" strokeWidth={1.5} />
                
                {/* Indicateur 'Actif' */}
                <div className="absolute bottom-3 right-3 w-2 h-2 bg-emerald-400 rounded-full shadow-[0_0_8px_rgba(52,211,153,0.8)] animate-pulse z-10"></div>
            </div>
          </div>
          
          <h1 className="text-2xl font-bold text-center text-slate-800 mb-2">FabStock Manager</h1>
          
          {!isConfigured ? (
               <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
                   <div className="text-center mb-6">
                       <h3 className="font-bold text-amber-600 flex items-center justify-center gap-2">
                           <AlertCircle className="w-5 h-5" />
                           Configuration Requise
                       </h3>
                       <p className="text-sm text-slate-500 mt-2">
                           Connectez l'application à votre projet Supabase.
                       </p>
                   </div>
                   
                   <form onSubmit={handleSaveConfig} className="space-y-4">
                       <div>
                           <label className="block text-sm font-medium text-slate-700 mb-1">URL du Projet</label>
                           <div className="relative group">
                               <Database className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
                               <input 
                                   required
                                   type="text" 
                                   placeholder="https://xyz.supabase.co"
                                   className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-amber-500 outline-none"
                                   value={configUrl}
                                   onChange={e => setConfigUrl(e.target.value)}
                               />
                           </div>
                       </div>
                       <div>
                           <label className="block text-sm font-medium text-slate-700 mb-1">Clé Publique (Anon Key)</label>
                           <div className="relative group">
                               <Key className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
                               <input 
                                   required
                                   type="text" 
                                   placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6..."
                                   className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-amber-500 outline-none"
                                   value={configKey}
                                   onChange={e => setConfigKey(e.target.value)}
                               />
                           </div>
                       </div>
                       <button 
                           type="submit"
                           className="w-full bg-amber-600 text-white py-2.5 rounded-lg font-medium hover:bg-amber-700 transition-colors shadow-lg shadow-amber-900/10 mt-2"
                       >
                           Enregistrer et Continuer
                       </button>
                   </form>
               </div>
          ) : (
             <>
                <p className="text-center text-slate-500 text-sm mb-8">
                    {authMode === 'login' ? 'Authentification Sécurisée' : 
                     authMode === 'signup' ? 'Finaliser votre inscription' : 'Réinitialisation du mot de passe'}
                </p>

                {confirmationSent ? (
                    <div className="bg-emerald-50 border border-emerald-100 rounded-xl p-6 text-center animate-in fade-in zoom-in-95">
                        <div className="w-12 h-12 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto mb-4">
                            <CheckCircle2 className="w-6 h-6" />
                        </div>
                        <h3 className="text-lg font-bold text-emerald-800 mb-2">Vérifiez vos emails !</h3>
                        <p className="text-sm text-emerald-700 mb-4">
                            Un lien de confirmation a été envoyé à <strong>{email}</strong>.
                            <br />Cliquez dessus pour activer votre compte.
                        </p>
                        <button 
                            onClick={() => { setConfirmationSent(false); setAuthMode('login'); }}
                            className="text-xs text-emerald-600 underline hover:text-emerald-800"
                        >
                            Retour à la connexion
                        </button>
                    </div>
                ) : resetSent ? (
                    <div className="bg-blue-50 border border-blue-100 rounded-xl p-6 text-center animate-in fade-in zoom-in-95">
                        <div className="w-12 h-12 bg-blue-100 text-blue-600 rounded-full flex items-center justify-center mx-auto mb-4">
                            <Mail className="w-6 h-6" />
                        </div>
                        <h3 className="text-lg font-bold text-blue-800 mb-2">Email envoyé</h3>
                        <p className="text-sm text-blue-700 mb-4">
                            Si un compte existe pour <strong>{email}</strong>, vous recevrez un lien pour réinitialiser votre mot de passe.
                        </p>
                        <button 
                            onClick={() => { setResetSent(false); setAuthMode('login'); }}
                            className="text-xs text-blue-600 underline hover:text-blue-800"
                        >
                            Retour à la connexion
                        </button>
                    </div>
                ) : (
                    <form onSubmit={handleAuth} className="space-y-4">
                    
                    {authMode === 'signup' && (
                        <div className="animate-in slide-in-from-top-2 fade-in duration-200">
                        <label className="block text-sm font-medium text-slate-700 mb-1.5 ml-1">Nom Complet</label>
                        <div className="relative group">
                            <User className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-5 h-5 group-focus-within:text-indigo-600 transition-colors" />
                            <input
                            type="text"
                            required
                            className="w-full pl-10 pr-4 py-3 border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-all"
                            placeholder="Prénom Nom"
                            value={fullName}
                            onChange={(e) => setFullName(e.target.value)}
                            />
                        </div>
                        </div>
                    )}

                    <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1.5 ml-1">Adresse Email</label>
                        <div className="relative group">
                        <Mail className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-5 h-5 group-focus-within:text-indigo-600 transition-colors" />
                        <input
                            type="email"
                            required
                            className="w-full pl-10 pr-4 py-3 border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-all"
                            placeholder="membre@fablab.com"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                        />
                        </div>
                    </div>

                    {authMode !== 'reset' && (
                        <div>
                            <div className="flex justify-between items-center mb-1.5 ml-1">
                                <label className="block text-sm font-medium text-slate-700">Mot de passe</label>
                                {authMode === 'login' && (
                                    <button 
                                        type="button"
                                        onClick={() => { setAuthMode('reset'); setError(null); }}
                                        className="text-xs text-indigo-600 hover:text-indigo-800 hover:underline"
                                    >
                                        Oublié ?
                                    </button>
                                )}
                            </div>
                            <div className="relative group">
                            <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-5 h-5 group-focus-within:text-indigo-600 transition-colors" />
                            <input
                                type="password"
                                required
                                minLength={6}
                                className="w-full pl-10 pr-4 py-3 border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-all"
                                placeholder="••••••••"
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                            />
                            </div>
                            {authMode === 'signup' && (
                            <p className="text-xs text-slate-400 mt-1 ml-1">Minimum 6 caractères</p>
                            )}
                        </div>
                    )}

                    {error && (
                        <div className="flex items-start gap-3 p-3 bg-red-50 text-red-700 text-sm rounded-lg border border-red-100 animate-in fade-in slide-in-from-top-1">
                        <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
                        <span>{error}</span>
                        </div>
                    )}

                    <button
                        type="submit"
                        disabled={isLoading}
                        className="w-full bg-slate-900 text-white py-3 rounded-xl font-medium hover:bg-slate-800 transition-all transform active:scale-[0.98] flex items-center justify-center gap-2 shadow-lg shadow-slate-900/20 disabled:opacity-70 disabled:cursor-not-allowed mt-4"
                    >
                        {isLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : <ArrowRight className="w-5 h-5" />}
                        {isLoading ? 'Chargement...' : (
                            authMode === 'login' ? 'Se connecter' : 
                            authMode === 'signup' ? "S'inscrire" : 
                            "Envoyer le lien"
                        )}
                    </button>
                    </form>
                )}

                {!confirmationSent && !resetSent && (
                    <div className="mt-6 pt-6 border-t border-slate-100 text-center">
                    <p className="text-sm text-slate-600 mb-2">
                        {authMode === 'login' ? "Nouveau membre autorisé ?" : "Déjà un compte ?"}
                    </p>
                    <button 
                        onClick={() => {
                            setAuthMode(authMode === 'login' ? 'signup' : 'login');
                            setError(null);
                            setConfirmationSent(false);
                            setResetSent(false);
                        }}
                        className="text-sm font-semibold text-indigo-600 hover:text-indigo-800 hover:underline transition-colors"
                    >
                        {authMode === 'login' ? "Créer un profil" : "Se connecter"}
                    </button>
                    </div>
                )}
             </>
          )}
        </div>

        <div className="bg-slate-50 p-4 border-t border-slate-100 flex justify-center items-center text-xs text-slate-500">
          <div className="flex items-center gap-2">
            <Cloud className="w-3 h-3 text-emerald-500" />
            Stockage Cloud Sécurisé (Supabase)
          </div>
        </div>
      </div>
    </div>
  );
};

export default LoginScreen;
