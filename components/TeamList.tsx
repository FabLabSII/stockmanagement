
import React, { useState } from 'react';
import { TeamMember, AppSettings } from '../types';
import { Users, UserPlus, Trash2, Pencil, Mail, Send, Loader2, Info, CheckCircle2, AlertCircle, RefreshCw } from 'lucide-react';
import emailjs from '@emailjs/browser';

interface TeamListProps {
  members: TeamMember[];
  onAddMember: (member: Omit<TeamMember, 'id'>) => void;
  onUpdateMember: (id: string, updates: Partial<TeamMember>) => void;
  onDeleteMember: (id: string) => void;
  onEditMember?: (member: TeamMember) => void;
  currentUser: TeamMember;
  settings?: AppSettings;
}

const TeamList: React.FC<TeamListProps> = ({ members, onAddMember, onUpdateMember, onDeleteMember, onEditMember, currentUser, settings }) => {
  const [isAdding, setIsAdding] = useState(false);
  const [newMemberName, setNewMemberName] = useState('');
  const [newMemberEmail, setNewMemberEmail] = useState('');
  const [newMemberRole, setNewMemberRole] = useState<'Admin' | 'Membre' | 'Stagiaire'>('Membre');
  const [isSending, setIsSending] = useState(false);
  const [resendingId, setResendingId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<{type: 'success' | 'error' | 'warning', text: string} | null>(null);
  
  const isAdmin = currentUser.role === 'Admin';

  const sendEmail = async (name: string, email: string) => {
    if (!settings?.emailjsServiceId || !settings?.emailjsTemplateId || !settings?.emailjsPublicKey) {
      throw new Error("EmailJS non configuré");
    }

    const templateParams = {
        user_name: name,
        user_email: email,
        to_email: email,
        // Le lien inclut désormais #signup pour diriger vers la bonne vue
        invite_link: window.location.origin + window.location.pathname + '#signup',
        admin_name: currentUser.name,
        reply_to: currentUser.email
    };

    console.log("EMAILJS publicKey (settings):", settings?.emailjsPublicKey);
    console.log("EMAILJS publicKey (env):", import.meta.env.VITE_EMAILJS_PUBLIC_KEY);
    console.log("EMAILJS serviceId:", settings?.emailjsServiceId);
    console.log("EMAILJS templateId:", settings?.emailjsTemplateId);

    return emailjs.send(
        settings.emailjsServiceId,
        settings.emailjsTemplateId,
        templateParams,
        { publicKey: import.meta.env.VITE_EMAILJS_PUBLIC_KEY }
    )
  };

  const handleResend = async (member: TeamMember) => {
    setResendingId(member.id);
    setStatusMsg(null);
    try {
        await sendEmail(member.name, member.email);
        setStatusMsg({ type: 'success', text: `Invitation renvoyée avec succès à ${member.email}` });
    } catch (error: any) {
        setStatusMsg({ type: 'error', text: `Échec du renvoi : ${error?.text || error?.message || 'Identifiants EmailJS incorrects'}` });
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
          canManageStock: newMemberRole !== 'Stagiaire',
          avatarColor: randomColor
        });

        try {
            await sendEmail(newMemberName, emailToInvite);
            setStatusMsg({ type: 'success', text: `Membre habilité et invitation envoyée à ${emailToInvite}` });
        } catch (mailError: any) {
            console.error("Détails erreur EmailJS:", mailError);
            const errorDetail = mailError?.text || mailError?.message || 'Identifiants invalides';
            setStatusMsg({ 
                type: 'warning', 
                text: `Habilité en base, mais le mail n'est pas parti. Erreur : ${errorDetail}` 
            });
        }

        setNewMemberName('');
        setNewMemberEmail('');
        setNewMemberRole('Membre');
        setTimeout(() => { setIsAdding(false); setStatusMsg(null); }, 8000);

    } catch (dbError: any) {
        setStatusMsg({ type: 'error', text: "Erreur lors de l'habilitation en base de données." });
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
            <p className="text-sm text-slate-500 mt-1">
              Membres habilités à accéder au portail FabStock.
            </p>
          </div>
          
          {isAdmin && (
            <button 
              onClick={() => { setIsAdding(!isAdding); setStatusMsg(null); }}
              className="flex items-center gap-2 px-4 py-2 bg-indigo-50 text-indigo-600 rounded-lg hover:bg-indigo-100 transition-colors font-medium border border-indigo-100"
            >
              <UserPlus className="w-4 h-4" />
              {isAdding ? 'Fermer' : 'Habiliter un membre'}
            </button>
          )}
        </div>

        {isAdding && isAdmin && (
          <div className="p-6 bg-slate-50 border-b border-slate-100 animate-in fade-in slide-in-from-top-4 duration-300">
             {statusMsg && (
                <div className={`mb-4 p-4 rounded-xl text-xs border flex items-start gap-3 animate-in zoom-in-95 ${
                    statusMsg.type === 'success' ? 'bg-emerald-50 text-emerald-700 border-emerald-100' : 
                    statusMsg.type === 'warning' ? 'bg-amber-50 text-amber-700 border-amber-100' :
                    'bg-rose-50 text-rose-700 border-rose-100'
                }`}>
                    {statusMsg.type === 'success' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
                    <div className="flex-1">
                        <p className="font-bold mb-1">{statusMsg.type === 'success' ? 'Succès' : 'Attention'}</p>
                        <p className="opacity-90">{statusMsg.text}</p>
                    </div>
                </div>
            )}

            <form onSubmit={handleAddSubmit} className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Nom Complet</label>
                <input required disabled={isSending} type="text" className="w-full px-4 py-2.5 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 transition-all text-sm" value={newMemberName} onChange={(e) => setNewMemberName(e.target.value)} />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Email SII (nom@sii.fr)</label>
                <input required disabled={isSending} type="email" className="w-full px-4 py-2.5 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 transition-all text-sm" value={newMemberEmail} onChange={(e) => setNewMemberEmail(e.target.value)} />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Rôle Initial</label>
                <select disabled={isSending} className="w-full px-4 py-2.5 border border-slate-200 rounded-xl bg-white outline-none focus:ring-2 focus:ring-indigo-500 transition-all text-sm" value={newMemberRole} onChange={(e) => setNewMemberRole(e.target.value as any)}>
                  <option value="Admin">Admin</option>
                  <option value="Membre">Membre</option>
                  <option value="Stagiaire">Stagiaire</option>
                </select>
              </div>
              <div className="md:col-span-3 flex justify-end">
                 <button type="submit" disabled={isSending || !newMemberName || !newMemberEmail} className="flex items-center gap-2 px-8 py-2.5 bg-slate-900 text-white rounded-xl hover:bg-slate-800 transition-all shadow-lg shadow-slate-900/10 disabled:opacity-50 active:scale-95 font-bold text-sm">
                  {isSending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  {isSending ? "Habilitation..." : "Habiliter & Inviter"}
                </button>
              </div>
            </form>
          </div>
        )}

        {statusMsg && !isAdding && (
             <div className="m-4 p-3 rounded-xl text-xs border flex items-center gap-3 animate-in fade-in bg-slate-50 border-slate-200 text-slate-600">
                <Info className="w-4 h-4" />
                {statusMsg.text}
             </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-600">
            <thead className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200">
              <tr>
                <th className="px-6 py-4">Utilisateur</th>
                {isAdmin && <th className="px-6 py-4">Rôle</th>}
                {isAdmin && <th className="px-6 py-4">Gestion Stock</th>}
                <th className="px-6 py-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {members.map((member) => (
                <tr key={member.id} className="hover:bg-slate-50 transition-colors">
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-3">
                      <div className={`w-9 h-9 rounded-full flex items-center justify-center text-white font-bold shadow-sm ${member.avatarColor}`}>
                        {member.name.charAt(0).toUpperCase()}
                      </div>
                      <div>
                        <div className="font-medium text-slate-900">{member.name}</div>
                        <div className="text-[11px] text-indigo-500 font-medium">{member.email}</div>
                      </div>
                    </div>
                  </td>
                  {isAdmin && (
                    <td className="px-6 py-4">
                      <span className={`inline-flex px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border
                        ${member.role === 'Admin' ? 'bg-purple-50 text-purple-700 border-purple-100' : 'bg-blue-50 text-blue-700 border-blue-100'}`}>
                        {member.role}
                      </span>
                    </td>
                  )}
                  {isAdmin && (
                    <td className="px-6 py-4">
                       <label className={`relative inline-flex items-center ${member.id !== currentUser.id ? 'cursor-pointer' : 'opacity-50 cursor-not-allowed'}`}>
                        <input type="checkbox" className="sr-only peer" checked={member.canManageStock} onChange={(e) => member.id !== currentUser.id && onUpdateMember(member.id, { canManageStock: e.target.checked })} disabled={member.id === currentUser.id} />
                        <div className="w-11 h-6 bg-slate-200 rounded-full peer peer-checked:bg-emerald-500 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:after:translate-x-full"></div>
                      </label>
                    </td>
                  )}
                  <td className="px-6 py-4 text-right">
                    {isAdmin && (
                      <div className="flex items-center justify-end gap-2">
                        <button 
                            onClick={() => handleResend(member)} 
                            disabled={resendingId === member.id}
                            className="p-2 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors"
                            title="Renvoyer l'invitation EmailJS"
                        >
                            {resendingId === member.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                        </button>
                        {member.id !== currentUser.id && (
                          <>
                            <button onClick={() => onEditMember && onEditMember(member)} className="p-2 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"><Pencil className="w-4 h-4" /></button>
                            <button onClick={() => onDeleteMember(member.id)} className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"><Trash2 className="w-4 h-4" /></button>
                          </>
                        )}
                      </div>
                    )}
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
