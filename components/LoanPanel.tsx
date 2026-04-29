
import React, { useState, useMemo } from 'react';
import { LoanRecord, InventoryItem, TeamMember } from '../types';
import { BookOpen, Plus, RotateCcw, AlertTriangle, CheckCircle, Clock, Printer, Bell } from 'lucide-react';
import { printTable } from '../services/printService';

interface LoanPanelProps {
  loans: LoanRecord[];
  items: InventoryItem[];
  members: TeamMember[];
  currentUser: TeamMember;
  onAddLoan: (loan: Omit<LoanRecord, 'id'>) => void;
  onReturnLoan: (id: string) => void;
}

const LoanPanel: React.FC<LoanPanelProps> = ({ loans, items, members, currentUser, onAddLoan, onReturnLoan }) => {
  const [isAdding, setIsAdding] = useState(false);
  const [filter, setFilter] = useState<'active' | 'overdue' | 'all'>('active');
  const [selectedMember, setSelectedMember] = useState<string>('');
  const [customBorrower, setCustomBorrower] = useState('');
  const [form, setForm] = useState({
    itemId: '', quantity: 1, borrowerName: '', borrowerClass: '', expectedReturn: '', notes: ''
  });

  const isAdmin = currentUser.role === 'Admin' || currentUser.role === 'Membre';
  const today = new Date().toISOString().split('T')[0];
  const tomorrow = (() => { const d = new Date(); d.setDate(d.getDate() + 1); return d.toISOString().split('T')[0]; })();
  const dueTomorrow = useMemo(() => loans.filter(l => !l.returnedAt && l.expectedReturn === tomorrow), [loans, tomorrow]);

  const isOverdue = (loan: LoanRecord) => !loan.returnedAt && loan.expectedReturn < today;

  const filteredLoans = useMemo(() => {
    switch (filter) {
      case 'active': return loans.filter(l => !l.returnedAt);
      case 'overdue': return loans.filter(l => isOverdue(l));
      case 'all': return loans;
    }
  }, [loans, filter, today]);

  const activeCount = loans.filter(l => !l.returnedAt).length;
  const overdueCount = loans.filter(l => isOverdue(l)).length;
  const returnedCount = loans.filter(l => !!l.returnedAt).length;

  const resolvedBorrower = selectedMember === 'autre' ? customBorrower : selectedMember;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const selectedItem = items.find(i => i.id === form.itemId);
    if (!selectedItem || !resolvedBorrower.trim()) return;
    onAddLoan({
      itemId: form.itemId,
      itemName: selectedItem.name,
      quantity: form.quantity,
      borrowerName: resolvedBorrower.trim(),
      borrowerClass: form.borrowerClass,
      dateOut: new Date().toISOString(),
      expectedReturn: form.expectedReturn,
      notes: form.notes,
      managedBy: currentUser.name
    });
    setForm({ itemId: '', quantity: 1, borrowerName: '', borrowerClass: '', expectedReturn: '', notes: '' });
    setSelectedMember('');
    setCustomBorrower('');
    setIsAdding(false);
  };

  const handlePrint = () => printTable(
    'Prêts & Emprunts',
    ['Article', 'Qté', 'Emprunteur', 'Classe', 'Date sortie', 'Retour prévu', 'Statut', 'Géré par'],
    filteredLoans.map(l => [
      l.itemName, l.quantity, l.borrowerName, l.borrowerClass,
      new Date(l.dateOut).toLocaleDateString('fr-FR'),
      new Date(l.expectedReturn + 'T00:00:00').toLocaleDateString('fr-FR'),
      l.returnedAt ? 'Rendu' : isOverdue(l) ? 'En retard' : 'En cours',
      l.managedBy,
    ])
  );

  return (
    <div className="space-y-6">
      {dueTomorrow.length > 0 && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-3">
          <Bell className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
          <div className="text-sm text-amber-800">
            <span className="font-bold">Rappel J-1 :</span>{' '}
            {dueTomorrow.length === 1
              ? `Le prêt de ${dueTomorrow[0].itemName} (${dueTomorrow[0].borrowerName}) doit être rendu demain.`
              : `${dueTomorrow.length} prêts à retourner demain : ${dueTomorrow.map(l => `${l.itemName} (${l.borrowerName})`).join(', ')}.`}
          </div>
        </div>
      )}

      <div className="grid grid-cols-3 gap-4">
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm text-center">
          <p className="text-2xl font-bold text-slate-800">{activeCount}</p>
          <p className="text-xs text-slate-500 mt-1 font-medium uppercase tracking-wider">Prêts actifs</p>
        </div>
        <div className="bg-white p-4 rounded-xl border border-amber-200 shadow-sm text-center">
          <p className="text-2xl font-bold text-amber-600">{overdueCount}</p>
          <p className="text-xs text-amber-500 mt-1 font-medium uppercase tracking-wider">En retard</p>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm text-center">
          <p className="text-2xl font-bold text-slate-800">{returnedCount}</p>
          <p className="text-xs text-slate-500 mt-1 font-medium uppercase tracking-wider">Retournés</p>
        </div>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-slate-200">
        <div className="p-6 border-b border-slate-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
              <BookOpen className="w-5 h-5 text-indigo-600" />
              Prêts & Emprunts
            </h2>
            <p className="text-sm text-slate-500 mt-1">Suivi des outils et matériaux empruntés.</p>
          </div>
          <div className="flex gap-2 flex-wrap">
            <div className="flex rounded-lg border border-slate-200 overflow-hidden text-xs">
              {(['active', 'overdue', 'all'] as const).map(f => (
                <button key={f} onClick={() => setFilter(f)}
                  className={`px-3 py-2 font-medium transition-colors ${filter === f ? 'bg-indigo-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}>
                  {f === 'active' ? 'Actifs' : f === 'overdue' ? 'En retard' : 'Tous'}
                </button>
              ))}
            </div>
            <button onClick={handlePrint}
              className="flex items-center gap-2 px-3 py-2 border border-slate-200 rounded-lg text-xs text-slate-600 hover:bg-slate-50 transition-colors">
              <Printer className="w-4 h-4" /> Imprimer
            </button>
            {isAdmin && (
              <button onClick={() => setIsAdding(!isAdding)}
                className="flex items-center gap-2 px-4 py-2 bg-indigo-50 text-indigo-600 rounded-lg hover:bg-indigo-100 transition-colors font-medium border border-indigo-100">
                <Plus className="w-4 h-4" />
                Nouveau prêt
              </button>
            )}
          </div>
        </div>

        {isAdding && isAdmin && (
          <div className="p-6 bg-slate-50 border-b border-slate-100 animate-in fade-in slide-in-from-top-4 duration-300">
            <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Article</label>
                <select required className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm bg-white"
                  value={form.itemId} onChange={e => setForm({ ...form, itemId: e.target.value })}>
                  <option value="">Sélectionner...</option>
                  {items.filter(i => i.quantity > 0).map(i => (
                    <option key={i.id} value={i.id}>{i.name} (stock : {i.quantity})</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Quantité</label>
                <input required type="number" min="1" className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
                  value={form.quantity} onChange={e => setForm({ ...form, quantity: parseInt(e.target.value) || 1 })} />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Emprunteur</label>
                <select required className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm bg-white"
                  value={selectedMember} onChange={e => setSelectedMember(e.target.value)}>
                  <option value="">Sélectionner...</option>
                  {members.map(m => (
                    <option key={m.id} value={m.name}>{m.name} ({m.role})</option>
                  ))}
                  <option value="autre">Autre...</option>
                </select>
                {selectedMember === 'autre' && (
                  <input required type="text" placeholder="Nom Prénom" className="w-full mt-2 px-3 py-2 border border-indigo-300 rounded-xl text-sm"
                    value={customBorrower} onChange={e => setCustomBorrower(e.target.value)} />
                )}
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Classe</label>
                <input required type="text" placeholder="Ex: Tle SI, 1ère STI2D..." className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
                  value={form.borrowerClass} onChange={e => setForm({ ...form, borrowerClass: e.target.value })} />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Retour prévu</label>
                <input required type="date" min={today} className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
                  value={form.expectedReturn} onChange={e => setForm({ ...form, expectedReturn: e.target.value })} />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Notes (optionnel)</label>
                <input type="text" placeholder="Projet, salle..." className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
                  value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} />
              </div>
              <div className="md:col-span-2 lg:col-span-3 flex justify-end gap-3 pt-2">
                <button type="button" onClick={() => setIsAdding(false)}
                  className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-xl text-sm font-medium">Annuler</button>
                <button type="submit"
                  className="px-6 py-2 bg-slate-900 text-white rounded-xl text-sm font-bold hover:bg-slate-800">
                  Enregistrer le prêt
                </button>
              </div>
            </form>
          </div>
        )}

        <div className="overflow-x-auto">
          {filteredLoans.length === 0 ? (
            <div className="p-12 text-center text-slate-400">
              <BookOpen className="w-10 h-10 mx-auto mb-3 opacity-20" />
              <p>Aucun prêt {filter === 'active' ? 'actif' : filter === 'overdue' ? 'en retard' : ''}.</p>
            </div>
          ) : (
            <table className="w-full text-left text-sm text-slate-600">
              <thead className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200">
                <tr>
                  <th className="px-6 py-4">Article</th>
                  <th className="px-6 py-4">Emprunteur</th>
                  <th className="px-6 py-4">Date sortie</th>
                  <th className="px-6 py-4">Retour prévu</th>
                  <th className="px-6 py-4">Statut</th>
                  {isAdmin && <th className="px-6 py-4 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredLoans.map(loan => (
                  <tr key={loan.id} className={`hover:bg-slate-50 transition-colors ${isOverdue(loan) ? 'bg-amber-50/40' : ''}`}>
                    <td className="px-6 py-4">
                      <div className="font-medium text-slate-900">{loan.itemName}</div>
                      <div className="text-xs text-slate-400">Qté : {loan.quantity}</div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="font-medium">{loan.borrowerName}</div>
                      <div className="text-xs text-slate-400">{loan.borrowerClass}</div>
                    </td>
                    <td className="px-6 py-4 text-slate-500">
                      {new Date(loan.dateOut).toLocaleDateString('fr-FR')}
                    </td>
                    <td className="px-6 py-4">
                      <span className={isOverdue(loan) ? 'text-amber-600 font-bold' : 'text-slate-500'}>
                        {new Date(loan.expectedReturn + 'T00:00:00').toLocaleDateString('fr-FR')}
                        {isOverdue(loan) && <span className="ml-2 text-[10px] bg-amber-100 px-1 rounded">RETARD</span>}
                      </span>
                    </td>
                    <td className="px-6 py-4">
                      {loan.returnedAt ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-100 text-emerald-700 border border-emerald-200">
                          <CheckCircle className="w-3 h-3" /> Rendu
                        </span>
                      ) : isOverdue(loan) ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-700 border border-amber-200">
                          <AlertTriangle className="w-3 h-3" /> En retard
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-blue-100 text-blue-700 border border-blue-200">
                          <Clock className="w-3 h-3" /> En cours
                        </span>
                      )}
                    </td>
                    {isAdmin && (
                      <td className="px-6 py-4 text-right">
                        {!loan.returnedAt && (
                          <button onClick={() => onReturnLoan(loan.id)}
                            className="flex items-center gap-1 px-3 py-1.5 text-xs font-bold bg-emerald-50 text-emerald-600 hover:bg-emerald-100 rounded-lg border border-emerald-200 transition-colors ml-auto">
                            <RotateCcw className="w-3 h-3" /> Rendu
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};

export default LoanPanel;
