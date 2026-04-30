
import React, { useState, useRef } from 'react';
import { SupabaseClient } from '@supabase/supabase-js';
import { TeamMember, AppSettings } from '../types';
import { Users, UserPlus, Trash2, Pencil, Send, Loader2, CheckCircle2, AlertCircle, RefreshCw } from 'lucide-react';
interface TeamListProps {
  members: TeamMember[];
  onAddMember: (member: Omit<TeamMember, 'id'>) => void;
  onUpdateMember: (id: string, updates: Partial<TeamMember>) => void;
  onDeleteMember: (id: string) => void;
  onEditMember?: (member: TeamMember) => void;
  currentUser: TeamMember;
  settings?: AppSettings;
  supabase?: SupabaseClient | null;
}

const TeamList: React.FC<TeamListProps> = ({ members, onAddMember, onDeleteMember, onEditMember, currentUser, settings }) => {
  const [isAdding, setIsAdding] = useState(false);
  const [newMemberName, setNewMemberName] = useState('');
  const [newMemberEmail, setNewMemberEmail] = useState('');
  const [newMemberRole, setNewMemberRole] = useState<'Admin' | 'Membre' | 'Stagiaire' | 'Élève'>('Membre');
  const [isSending, setIsSending] = useState(false);
  const [resendingId, setResendingId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<{type: 'success' | 'error' | 'warning', text: string} | null>(null);
  const [actionLink, setActionLink] = useState<{email: string, link: string} | null>(null);
  const resendCooldowns = useRef<Record<string, number>>({});
  
  const isAdmin = currentUser.role === 'Admin';

  const sendInvite = async (name: string, email: string, role: string) => {
    if (!settings?.supabaseUrl) {
      throw new Error("URL Supabase manquante. Vérifiez les paramètres.");
    }
    const functionUrl = `${settings.supabaseUrl}/functions/v1/invite-user`;
    const redirectTo = window.location.origin + window.location.pathname.replace(/\/+$/, '');

    let res: Response;
    try {
      res = await fetch(functionUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${settings.supabaseKey}`,
          'apikey': settings.supabaseKey,
        },
        body: JSON.stringify({ email, name, role, redirectTo }),
      });
    } catch (netErr: any) {
      throw new Error(`Réseau : ${netErr.message}`);
    }

    let data: any = {};
    try { data = await res.json(); } catch {
      throw new Error(`Réponse invalide de l'Edge Function (HTTP ${res.status})`);
    }

    if (!res.ok) throw new Error(`[HTTP ${res.status}] ${data?.error ?? JSON.stringify(data)}`);
    return data;
  };

  const handleResend = async (member: TeamMember) => {
    const now = Date.now();
    const lastSent = resendCooldowns.current[member.id] ?? 0;
    const remaining = Math.ceil((lastSent + 60000 - now) / 1000);
    if (remaining > 0) {
      setStatusMsg({ type: 'warning', text: `Patientez ${remaining}s avant de renvoyer à ${member.email}.` });
      return;
    }
    setResendingId(member.id);
    setStatusMsg(null);
    setActionLink(null);
    try {
      if (!settings?.supabaseUrl) throw new Error("URL Supabase manquante.");
      const redirectTo = window.location.origin + window.location.pathname.replace(/\/+$/, '');
      const res = await fetch(`${settings.supabaseUrl}/functions/v1/invite-user`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${settings.supabaseKey}`,
          'apikey': settings.supabaseKey ?? '',
        },
        body: JSON.stringify({ email: member.email, name: member.name, role: member.role, redirectTo }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(`[${res.status}] ${data?.error ?? JSON.stringify(data)}`);
      resendCooldowns.current[member.id] = Date.now();
      if (data.action_link) {
        setActionLink({ email: member.email, link: data.action_link });
        setStatusMsg({ type: 'warning', text: `Email non envoyé automatiquement. Copiez le lien ci-dessous et partagez-le avec ${member.email} :` });
      } else {
        setStatusMsg({ type: 'success', text: `Lien d'accès envoyé à ${member.email}` });
      }
    } catch (error: any) {
      setStatusMsg({ type: 'error', text: `Échec : ${error?.message || 'Erreur inconnue'}` });
    } finally {
      setResendingId(null);
    }
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMemberName.trim() || !newMemberEmail.trim()) return;

    setIsSending(true);
    setStatusMsg(null);

    const emailToInvite = newMemberEmail.toLowerCase().trim();
    const colors = ['bg-indigo-500', 'bg-emerald-500', 'bg-rose-500', 'bg-amber-500', 'bg-blue-500', 'bg-purple-500'];
    const randomColor = colors[Math.floor(Math.random() * colors.length)];

    try {
        onAddMember({
          name: newMemberName,
          email: emailToInvite,
          role: newMemberRole,
          canManageStock: newMemberRole !== 'Stagiaire' && newMemberRole !== 'Élève',
          avatarColor: randomColor
        });

        try {
            await sendInvite(newMemberName, emailToInvite, newMemberRole);
            setStatusMsg({ type: 'success', text: `Membre habilité — invitation Supabase envoyée à ${emailToInvite}` });
        } catch (mailError: any) {
            setStatusMsg({
                type: 'warning',
                text: `Membre ajouté en base, mais l'invitation n'est pas partie : ${mailError?.message}`,
            });
        }

        setNewMemberName('');
        setNewMemberEmail('');
        setTimeout(() => { setIsAdding(false); setStatusMsg(null); }, 6000);
    } catch (dbError: any) {
        setStatusMsg({ type: 'error', text: "Erreur lors de l'enregistrement." });
    } finally {
        setIsSending(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
        <div className="p-6 border-b border-slate-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
              <Users className="w-5 h-5 text-indigo-600" />
              Équipe SII
            </h2>
            <p className="text-sm text-slate-500 mt-1">Gérez les accès des membres du FabLab.</p>
          </div>
          
          {isAdmin && (
            <button 
              onClick={() => setIsAdding(!isAdding)}
              className="flex items-center gap-2 px-4 py-2 bg-indigo-50 text-indigo-600 rounded-lg hover:bg-indigo-100 transition-colors font-medium border border-indigo-100"
            >
              <UserPlus className="w-4 h-4" />
              {isAdding ? 'Fermer' : 'Habiliter un membre'}
            </button>
          )}
        </div>

        {statusMsg && (
          <div className={`mx-6 mt-4 p-4 rounded-xl text-xs border flex items-start gap-3 ${
              statusMsg.type === 'success' ? 'bg-emerald-50 text-emerald-700 border-emerald-100' :
              statusMsg.type === 'warning'  ? 'bg-amber-50 text-amber-700 border-amber-100'    : 'bg-rose-50 text-rose-700 border-rose-100'
          }`}>
              {statusMsg.type === 'success' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
              <p className="font-medium">{statusMsg.text}</p>
          </div>
        )}

        {actionLink && (
          <div className="mx-6 mb-4 p-4 bg-slate-50 border border-slate-200 rounded-xl text-xs">
            <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2">Lien d'accès pour {actionLink.email}</p>
            <div className="flex items-center gap-2">
              <input
                readOnly
                value={actionLink.link}
                className="flex-1 px-3 py-2 bg-white border border-slate-200 rounded-lg text-slate-600 text-[11px] font-mono truncate"
              />
              <button
                onClick={() => { navigator.clipboard.writeText(actionLink.link); setStatusMsg({ type: 'success', text: 'Lien copié !' }); }}
                className="px-3 py-2 bg-indigo-600 text-white text-[10px] font-bold rounded-lg hover:bg-indigo-500 transition-colors whitespace-nowrap"
              >
                Copier
              </button>
            </div>
          </div>
        )}

        {isAdding && isAdmin && (
          <div className="p-6 bg-slate-50 border-b border-slate-100 animate-in fade-in slide-in-from-top-4 duration-300">
            <form onSubmit={handleAddSubmit} className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 items-end">
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Nom Complet</label>
                <input required type="text" className="w-full px-4 py-2 border border-slate-200 rounded-xl text-sm" value={newMemberName} onChange={(e) => setNewMemberName(e.target.value)} />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Email</label>
                <input required type="email" className="w-full px-4 py-2 border border-slate-200 rounded-xl text-sm" value={newMemberEmail} onChange={(e) => setNewMemberEmail(e.target.value)} />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Rôle</label>
                <select className="w-full px-4 py-2 border border-slate-200 rounded-xl text-sm bg-white"
                  value={newMemberRole} onChange={(e) => setNewMemberRole(e.target.value as 'Admin' | 'Membre' | 'Stagiaire' | 'Élève')}>
                  <option value="Admin">Admin</option>
                  <option value="Membre">Membre</option>
                  <option value="Stagiaire">Stagiaire</option>
                  <option value="Élève">Élève</option>
                </select>
              </div>
              <div className="flex justify-end">
                 <button type="submit" disabled={isSending} className="w-full flex items-center justify-center gap-2 px-6 py-2 bg-slate-900 text-white rounded-xl font-bold text-sm hover:bg-slate-800 disabled:opacity-50">
                  {isSending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  Habiliter & Inviter
                </button>
              </div>
            </form>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-600">
            <thead className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200">
              <tr>
                <th className="px-6 py-4">Utilisateur</th>
                <th className="px-6 py-4">Rôle</th>
                <th className="px-6 py-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {members.map((member) => (
                <tr key={member.id} className="hover:bg-slate-50 transition-colors">
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-3">
                      <div className={`w-8 h-8 rounded-full flex items-center justify-center text-white text-xs font-bold ${member.avatarColor}`}>
                        {member.name.charAt(0)}
                      </div>
                      <div>
                        <div className="font-medium text-slate-900">{member.name}</div>
                        <div className="text-[10px] text-slate-400">{member.email}</div>
                      </div>
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold border bg-slate-100 border-slate-200 text-slate-600 uppercase">
                        {member.role}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-right">
                    <div className="flex items-center justify-end gap-2">
                        {isAdmin && (
                            <button 
                                onClick={() => handleResend(member)}
                                title="Renvoyer l'invitation"
                                disabled={resendingId === member.id}
                                className="p-2 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-all"
                            >
                                {resendingId === member.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                            </button>
                        )}
                        {isAdmin && member.id !== currentUser.id && (
                            <>
                                <button onClick={() => onEditMember?.(member)} className="p-2 text-slate-400 hover:text-blue-600 rounded-lg"><Pencil className="w-4 h-4" /></button>
                                <button onClick={() => onDeleteMember(member.id)} className="p-2 text-slate-400 hover:text-red-600 rounded-lg"><Trash2 className="w-4 h-4" /></button>
                            </>
                        )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default TeamList;
