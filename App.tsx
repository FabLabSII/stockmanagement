import React, { useState, useEffect, useRef } from 'react';
import UpdateBanner from './components/UpdateBanner';
import Sidebar from './components/Sidebar';
import Dashboard from './components/Dashboard';
import InventoryList from './components/InventoryList';
import MachineList from './components/MachineList';
import MaintenancePanel from './components/MaintenancePanel';
import TeamList from './components/TeamList';
import AddItemModal from './components/AddItemModal';
import EditItemModal from './components/EditItemModal';
import EditMachineModal from './components/EditMachineModal';
import EditMemberModal from './components/EditMemberModal';
import ItemHistoryModal from './components/ItemHistoryModal';
import ConfirmModal from './components/ConfirmModal';
import SettingsModal from './components/SettingsModal';
import LoginScreen from './components/LoginScreen';
import AIAssistant, { ChatUIMessage, CHAT_WELCOME } from './components/AIAssistant';
import LoanPanel from './components/LoanPanel';
import ReservationPanel from './components/ReservationPanel';
import StockAuditPanel from './components/StockAuditPanel';
import { nextMachineOrder } from './services/machineOrder';
import { usePrinterStatuses, usePrintJobs, setPrinterAccessCode, sendPrinterCommand, PrinterCommand } from './services/printerStatus';
import { isSuperAdmin, canManageMember, protectSuperAdmin } from './services/superAdmin';
import { configureNotifications } from './services/notificationService';
import { createHistoryEntry, applyStockMovement, openUnit, applyCount, setOpenedLevel } from './services/stockUtils';
import OrderPanel from './components/OrderPanel';
import QRModal from './components/QRModal';
import ScannerView from './components/ScannerView';
import { InventoryItem, StockMovementType, TeamMember, Machine, MaintenanceTicket, MachineStatus, LoanRecord, Reservation, ReservationStatus } from './types';
import {
  byRole, findByName, BROADCAST_ROLES,
  notifyReservationConfirmed, notifyReservationCancelled, notifyReservationCreated, notifyReservationEnded,
  notifyMachineMaintenance, notifyMachineRestored,
  notifyTicketAssigned, notifyTicketClosed,
  notifyStockRestored, notifyLowStock,
  notifyLoanCreated, notifyLoanOverdue, notifyLoanDueTomorrow,
} from './services/notificationService';
import { useDataProvider } from './hooks/useDataProvider';
import { Plus, Loader2, AlertCircle, Menu } from 'lucide-react';

const App: React.FC = () => {
  const [currentView, setCurrentView] = useState('dashboard');
  
  const {
    items, setItems, deleteItem,
    machines, setMachines, deleteMachine,
    maintenanceTickets, setMaintenanceTickets,
    teamMembers, setTeamMembers, deleteMember,
    loans, setLoans,
    reservations, setReservations,
    isLoading, error, settings, supabase, updateSettings, refreshData
  } = useDataProvider();

  const [chatMessages, setChatMessages] = useState<ChatUIMessage[]>([
    { id: '0', role: 'assistant', content: CHAT_WELCOME },
  ]);

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [editingMachine, setEditingMachine] = useState<Machine | null>(null);
  const [editingMember, setEditingMember] = useState<TeamMember | null>(null);
  const [historyItem, setHistoryItem] = useState<InventoryItem | null>(null);
  const [currentUser, setCurrentUser] = useState<TeamMember | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [qrItem, setQrItem] = useState<InventoryItem | null>(null);
  const [qrMachine, setQrMachine] = useState<Machine | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Les mails partent par la fonction Supabase « send-notification »
  useEffect(() => { configureNotifications(supabase); }, [supabase]);

  // Gestion de l'authentification
  useEffect(() => {
    if (!supabase) {
        setAuthLoading(false);
        return;
    }

    const resolveUser = async (user: any) => {
        if (sessionStorage.getItem('awaitingPasswordSetup')) {
            setAuthLoading(false);
            return;
        }
        if (!user) {
            setCurrentUser(null);
            setAuthLoading(false);
            return;
        }

        const email = user.email.toLowerCase();
        
        // Admins Système prioritaires
        const superAdminMap: Record<string, string> = {
            'amirf.feiz@gmail.com': 'Farid Feiz',
            'amir.farid.feiz@gmail.com': 'Compte Test',
            'f.moutki@gmail.com': 'Fahd Moutki'
        };

        // On cherche d'abord dans la table teamMembers chargée de Supabase
        let member = teamMembers.find(m => m.email?.toLowerCase() === email);

        // Fallback pour les admins système si la table team est vide ou en cours de chargement
        if (!member && superAdminMap[email]) {
            member = {
                id: 'sys-admin-' + email.split('@')[0],
                name: superAdminMap[email],
                email: email,
                role: 'Admin',
                canManageStock: true,
                avatarColor: 'bg-indigo-600'
            };
        }

        // Le superadmin reste Admin quoi qu'indique la table
        if (member && isSuperAdmin(member)) member = { ...member, role: 'Admin', canManageStock: true };

        setCurrentUser(member || null);
        setAuthLoading(false);
    };

    // Vérification initiale
    supabase.auth.getSession().then(({ data: { session } }) => {
        resolveUser(session?.user);
    });

    // Écoute des changements de session
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
        resolveUser(session?.user);
    });

    return () => subscription.unsubscribe();
  }, [supabase, teamMembers]);

  const handleLogout = async () => {
    if (supabase) await supabase.auth.signOut();
    setCurrentUser(null);
    j1CheckedRef.current = false;
    setChatMessages([{ id: Date.now().toString(), role: 'assistant', content: CHAT_WELCOME }]);
  };

  // Statut live des imprimantes Bambu — attend l'auth pour satisfaire la RLS policy.
  // Statut périmé (pont Raspberry arrêté) → OFFLINE, pour ne pas bloquer une réservation à tort.
  const { live: livePrinterStatuses } = usePrinterStatuses(supabase, !!currentUser, 'app-printer-status');
  // Archive des impressions (pièce, résultat, réservation), affichée dans les réservations
  const printArchive = usePrintJobs(supabase, !!currentUser);

  // Rappel J-1 : vérifie une fois par session les prêts à rendre demain
  const j1CheckedRef = useRef(false);
  useEffect(() => {
    if (!currentUser || isLoading || j1CheckedRef.current) return;
    j1CheckedRef.current = true;
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowStr = tomorrow.toISOString().split('T')[0];
    loans
      .filter(l => !l.returnedAt && l.expectedReturn === tomorrowStr)
      .forEach(l => notifyLoanDueTomorrow(byRole(teamMembers, ['Admin']), l.borrowerName, l.itemName, l.expectedReturn, settings));
  }, [currentUser?.id, isLoading]);

  const [confirmModal, setConfirmModal] = useState({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {},
    isDestructive: true
  });

  // `opened` : le mouvement concerne une unité entamée (sinon une unité non entamée)
  const handleUpdateQuantity = (id: string, delta: number, project?: string, opened = false) => {
    if (!currentUser?.canManageStock) return;
    const updatedItems = items.map(item => {
      if (item.id === id) {
        const updated = applyStockMovement(item, delta, currentUser.name, project, opened);
        if (updated === item) return item;
        const newQuantity = updated.quantity;
        const notifRecipients = byRole(teamMembers, BROADCAST_ROLES).filter(m => m.id !== currentUser.id);
        const actor = currentUser.name;

        if (delta > 0 && item.quantity <= item.minQuantity && newQuantity > item.minQuantity) {
          notifyStockRestored(notifRecipients, item.name, newQuantity, settings, actor);
        }
        if (delta < 0 && item.quantity > item.minQuantity && newQuantity <= item.minQuantity && newQuantity > 0) {
          notifyLowStock(notifRecipients, item.name, newQuantity, item.minQuantity, settings, actor);
        }
        return updated;
      }
      return item;
    });
    setItems(updatedItems);
  };

  // Déduction (ou annulation) du filament d'une impression : articles modifiés + alertes de seuil habituelles
  const handleApplyItems = (changed: InventoryItem[]) => {
    if (!currentUser || !changed.length || !(currentUser.canManageStock || currentUser.role === 'Admin')) return;
    const byId = new Map(changed.map(i => [i.id, i]));
    const notifRecipients = byRole(teamMembers, BROADCAST_ROLES).filter(m => m.id !== currentUser.id);
    setItems(items.map(item => {
      const next = byId.get(item.id);
      if (!next) return item;
      if (item.quantity > item.minQuantity && next.quantity <= next.minQuantity && next.quantity > 0) {
        notifyLowStock(notifRecipients, next.name, next.quantity, next.minQuantity, settings, currentUser.name);
      }
      if (item.quantity <= item.minQuantity && next.quantity > next.minQuantity) {
        notifyStockRestored(notifRecipients, next.name, next.quantity, settings, currentUser.name);
      }
      return next;
    }));
  };

  // Journal du stock : restauration d'un article (état d'avant une modification, ou article supprimé recréé)
  const handleRestoreItem = (restored: InventoryItem) => {
    if (!isSuperAdmin(currentUser)) return;
    setItems(items.some(i => i.id === restored.id) ? items.map(i => (i.id === restored.id ? restored : i)) : [restored, ...items]);
  };

  const handleUpdateItemDetails = (updatedItem: InventoryItem) => {
    setItems(items.map(i => i.id === updatedItem.id ? updatedItem : i));
  };

  // Entamer une unité : bascule une unité non entamée vers les entamées (quantité totale inchangée)
  const handleOpenUnit = (id: string) =>
    setItems(items.map(item => item.id === id ? openUnit(item) : item));

  const handleSetOpenedLevel = (id: string, pct: number) => {
    if (!currentUser?.canManageStock) return;
    setItems(items.map(item => item.id === id ? setOpenedLevel(item, pct) : item));
  };

  // Inventaire physique : applique les quantités comptées (id → quantité)
  const handleApplyCounts = (counts: Record<string, number>) => {
    if (!currentUser?.canManageStock) return;
    setItems(items.map(item => counts[item.id] !== undefined ? applyCount(item, counts[item.id], currentUser.name) : item));
  };

  const handleAddItem = (newItemData: Omit<InventoryItem, 'id' | 'lastUpdated' | 'history'>) => {
    if (!currentUser) return;
    const historyEntry = createHistoryEntry(StockMovementType.CREATION, newItemData.quantity, newItemData.quantity, currentUser.name);
    const newItem: InventoryItem = { ...newItemData, id: Date.now().toString(), lastUpdated: new Date().toISOString().split('T')[0], history: [historyEntry] };
    setItems([newItem, ...items]);
  };

  const handleAddMachine = (newMachine: Omit<Machine, 'id'>) =>
    setMachines([...machines, { ...newMachine, id: 'm' + Date.now(), order: nextMachineOrder(machines) }]);
  // Glisser-déposer dans « Parc Machines » : seul le rang change (ordre interne inchangé : couleurs du calendrier stables)
  const handleReorderMachines = (changed: Machine[]) => {
    if (!currentUser?.canManageStock || !changed.length) return;
    const byId = new Map(changed.map(m => [m.id, m]));
    setMachines(machines.map(m => byId.get(m.id) ?? m));
  };
  const handleUpdateMachineDetails = (m: Machine) => setMachines(machines.map(old => old.id === m.id ? m : old));
  const handleDeleteMachine = (id: string) => {
      setConfirmModal({
        isOpen: true, title: "Supprimer machine", message: "Cette action est irréversible.", 
        onConfirm: () => deleteMachine(id, machines.filter(m => m.id !== id)), isDestructive: true
      });
  };

  const handleAddTicket = (t: Omit<MaintenanceTicket, 'id' | 'dateCreated' | 'status'>) => {
      setMaintenanceTickets([{ ...t, id: 'mt' + Date.now(), dateCreated: new Date().toISOString(), status: 'Open' }, ...maintenanceTickets]);
      setMachines(machines.map(m => m.id === t.machineId ? { ...m, status: MachineStatus.MAINTENANCE_REQ } : m));
      // Notifier tous les membres + stagiaires qu'une machine est en maintenance
      notifyMachineMaintenance(byRole(teamMembers, BROADCAST_ROLES), t.machineName, t.description, settings);
      // Notifier le membre assigné
      if (t.assignedToId) {
        const assignee = teamMembers.find(m => m.id === t.assignedToId);
        if (assignee) notifyTicketAssigned(assignee, t.machineName, t.description, settings);
      }
  };

  const handleUpdateTicket = (id: string, updates: Partial<MaintenanceTicket>) => {
      setMaintenanceTickets(maintenanceTickets.map(t => t.id === id ? { ...t, ...updates } : t));
      if (updates.status === 'Done') {
          const ticket = maintenanceTickets.find(t => t.id === id);
          if (ticket) {
            setMachines(machines.map(m => m.id === ticket.machineId ? { ...m, status: MachineStatus.OPERATIONAL } : m));
            // Notifier admins + membres que la machine est de retour
            notifyMachineRestored(byRole(teamMembers, BROADCAST_ROLES), ticket.machineName, settings);
            notifyTicketClosed(byRole(teamMembers, ['Admin']), ticket.machineName, updates.performedBy || '', updates.notes || '', settings);
          }
      }
  };

  // Toute modification de l'équipe passe par ce garde-fou (superadmin protégé)
  // Pilotage des imprimantes (pause, reprise, arrêt, éclairage) : Admin seulement
  const onPrinterCommand = currentUser?.role === 'Admin'
    ? (serial: string, command: PrinterCommand) => sendPrinterCommand(supabase, serial, command)
    : undefined;

  const saveTeam = (next: TeamMember[]) => currentUser && setTeamMembers(protectSuperAdmin(teamMembers, next, currentUser));
  const handleAddMember = (m: Omit<TeamMember, 'id'>) => {
    if (isSuperAdmin(m) && teamMembers.some(isSuperAdmin)) return;
    saveTeam([...teamMembers, { ...m, id: 'u' + Date.now() }]);
  };
  const handleUpdateMember = (id: string, upd: Partial<TeamMember>) => saveTeam(teamMembers.map(m => m.id === id ? { ...m, ...upd } : m));

  // Loans
  const handleAddLoan = (loan: Omit<LoanRecord, 'id'>) => {
    setLoans([{ ...loan, id: 'l' + Date.now() }, ...loans]);
    // Notifier l'emprunteur s'il est dans l'équipe
    const borrower = findByName(teamMembers, loan.borrowerName);
    if (borrower) notifyLoanCreated(borrower, loan.itemName, loan.quantity, loan.expectedReturn, settings);
    // Vérifier les prêts en retard existants et notifier les admins
    const today = new Date().toISOString().split('T')[0];
    loans.filter(l => !l.returnedAt && l.expectedReturn < today).forEach(l => {
      notifyLoanOverdue(byRole(teamMembers, ['Admin']), l.borrowerName, l.itemName, l.expectedReturn, settings);
    });
  };
  const handleReturnLoan = (id: string) =>
    setLoans(loans.map(l => l.id === id ? { ...l, returnedAt: new Date().toISOString() } : l));

  // Reservations
  const handleAddReservation = (r: Omit<Reservation, 'id'>) => {
    setReservations([{ ...r, id: 'r' + Date.now() }, ...reservations]);
    if (r.status === 'Confirmée') {
      const broadcastRecipients = byRole(teamMembers, BROADCAST_ROLES)
        .filter(m => m.id !== currentUser?.id);
      notifyReservationCreated(broadcastRecipients, r.reservedBy, r.machineName, r.dateStart, r.dateEnd, settings);
    }
  };
  const handleUpdateReservationStatus = (id: string, status: ReservationStatus) => {
    const reservation = reservations.find(r => r.id === id);
    setReservations(reservations.map(r => r.id === id ? { ...r, status } : r));
    if (reservation) {
      const member = findByName(teamMembers, reservation.reservedBy);
      // Destinataires broadcast : tous sauf l'acteur courant et le réservant (s'il est dans l'équipe)
      const broadcastRecipients = byRole(teamMembers, BROADCAST_ROLES)
        .filter(m => m.id !== currentUser?.id && m.id !== member?.id);

      if (status === 'Confirmée') {
        if (member) notifyReservationConfirmed(member, reservation.machineName, reservation.dateStart, reservation.dateEnd, settings);
        notifyReservationCreated(broadcastRecipients, reservation.reservedBy, reservation.machineName, reservation.dateStart, reservation.dateEnd, settings);
      }
      if (status === 'Annulée') {
        if (member) notifyReservationCancelled(member, reservation.machineName, reservation.dateStart, settings);
      }
      if (status === 'Terminée') {
        if (member) notifyReservationEnded(member, reservation.machineName, settings);
      }
    }
  };
  const handleUpdateMemberDetails = (m: TeamMember) => {
    if (isSuperAdmin(m) && teamMembers.some(o => isSuperAdmin(o) && o.id !== m.id)) return; // e-mail réservé
    saveTeam(teamMembers.map(old => old.id === m.id ? m : old));
  };

  const handleDeleteMember = (id: string) => {
     const target = teamMembers.find(m => m.id === id);
     if (!currentUser || !target || !canManageMember(currentUser, target)) return;
     setConfirmModal({
        isOpen: true, title: "Supprimer membre", message: "Confirmer la suppression ?",
        onConfirm: () => deleteMember(id, teamMembers.filter(m => m.id !== id)), isDestructive: true
     });
  };

  if (isLoading || authLoading) {
      return (
        <div className="min-h-screen flex flex-col items-center justify-center bg-[#0a0c10] text-white">
            <Loader2 className="animate-spin w-12 h-12 text-indigo-500 mb-4" />
            <p className="text-sm font-bold tracking-widest uppercase opacity-40">Synchronisation Cloud SII...</p>
        </div>
      );
  }

  if (!currentUser) {
      return (
          <>
            <LoginScreen
                settings={settings}
                teamMembers={teamMembers}
                onLoginSuccess={setCurrentUser}
                onOpenSettings={() => setIsSettingsModalOpen(true)}
                onSaveSettings={updateSettings}
                supabase={supabase}
            />
            <SettingsModal isOpen={isSettingsModalOpen} onClose={() => setIsSettingsModalOpen(false)} settings={settings} onSave={updateSettings} onUpload={async () => {}} onDownload={async () => {}} />
          </>
      );
  }

  return (
    <div className="flex min-h-screen bg-slate-50">
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-40 md:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <Sidebar
        currentView={currentView}
        onChangeView={setCurrentView}
        currentUser={currentUser}
        onLogout={handleLogout}
        onOpenSettings={() => setIsSettingsModalOpen(true)}
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />
      <main className="flex-1 md:ml-64 p-4 md:p-8 h-screen overflow-hidden flex flex-col">
        {error && (
            <div className="mb-4 bg-amber-50 p-4 rounded-xl text-amber-700 flex items-center justify-between border border-amber-100 shadow-sm animate-in fade-in duration-300">
                <div className="flex items-center gap-3">
                    <AlertCircle className="w-5 h-5" />
                    <div><p className="font-bold text-sm">Problème de synchronisation</p><p className="text-xs opacity-80">{error}</p></div>
                </div>
                <button onClick={() => refreshData()} className="text-xs font-black uppercase tracking-widest bg-amber-200/50 px-3 py-1.5 rounded-lg hover:bg-amber-200 transition-colors">Réessayer</button>
            </div>
        )}

        <div className="flex justify-between items-center mb-4 md:mb-8 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setSidebarOpen(true)}
              className="md:hidden flex-shrink-0 p-2 bg-white border border-slate-200 rounded-xl text-slate-600 hover:bg-slate-50 transition-colors shadow-sm"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-xl md:text-3xl font-black text-slate-800 tracking-tight truncate">
                  {currentView === 'dashboard' && 'Dashboard'}
                  {currentView === 'inventory' && 'Inventaire'}
                  {currentView === 'loans' && 'Prêts & Emprunts'}
                  {currentView === 'reservations' && 'Activité des machines'}
                  {currentView === 'orders' && 'Bon de Commande'}
                  {currentView === 'machines' && 'Équipements'}
                  {currentView === 'maintenance' && 'Maintenance'}
                  {currentView === 'scanner' && 'Scanner QR'}
                  {currentView === 'team' && 'Équipe SII'}
                  {currentView === 'assistant' && 'FabAssistant IA'}
              </h1>
              <p className="text-xs text-slate-500 font-medium uppercase tracking-widest mt-0.5 hidden sm:block">Plateforme SII • {currentUser.name}</p>
            </div>
          </div>
          {currentView === 'inventory' && currentUser.canManageStock && (
            <button onClick={() => setIsAddModalOpen(true)} className="flex items-center gap-2 px-3 py-2 md:px-6 md:py-3 bg-indigo-600 text-white rounded-2xl hover:bg-indigo-500 shadow-xl shadow-indigo-200 transition-all active:scale-95 font-bold text-sm flex-shrink-0">
              <Plus className="w-4 h-4 md:w-5 md:h-5" /> <span className="hidden sm:inline">Nouvel Article</span><span className="sm:hidden">Ajouter</span>
            </button>
          )}
        </div>
        <div className="flex-1 overflow-y-auto custom-scrollbar pr-1 md:pr-2">
            {currentView === 'dashboard' && <Dashboard items={items} machines={machines} loans={loans} reservations={reservations} maintenanceTickets={maintenanceTickets} onChangeView={setCurrentView} supabase={supabase ?? undefined} onPrinterCommand={onPrinterCommand} />}
            {currentView === 'inventory' && <InventoryList items={items} onUpdateQuantity={handleUpdateQuantity} onDeleteItem={(id) => setConfirmModal({ isOpen: true, title: "Supprimer", message: "Cette action supprimera définitivement l'article.", onConfirm: () => deleteItem(id, items.filter(i => i.id !== id)), isDestructive: true })} onViewHistory={setHistoryItem} onEditItem={setEditingItem} onShowQR={setQrItem} onOpenUnit={handleOpenUnit} onApplyCounts={handleApplyCounts} onSetOpenedLevel={handleSetOpenedLevel} onCalibrateItem={updated => handleApplyItems([updated])} journal={isSuperAdmin(currentUser) ? <StockAuditPanel supabase={supabase} items={items} members={teamMembers} currentUser={currentUser} onRestore={handleRestoreItem} /> : undefined} currentUser={currentUser} />}
            {currentView === 'loans' && <LoanPanel loans={loans} items={items} members={teamMembers} currentUser={currentUser} onAddLoan={handleAddLoan} onReturnLoan={handleReturnLoan} />}
            {currentView === 'reservations' && <ReservationPanel reservations={reservations} machines={machines} members={teamMembers} currentUser={currentUser} onAddReservation={handleAddReservation} onUpdateReservationStatus={handleUpdateReservationStatus} printerStatuses={livePrinterStatuses} printArchive={printArchive} items={items} onApplyItems={handleApplyItems} settings={settings} />}
            {currentView === 'orders' && <OrderPanel items={items} />}
            {currentView === 'machines' && <MachineList machines={machines} onAddMachine={handleAddMachine} onDeleteMachine={handleDeleteMachine} onRequestMaintenance={() => setCurrentView('maintenance')} onEditMachine={setEditingMachine} onShowQR={setQrMachine} currentUser={currentUser} printerStatuses={livePrinterStatuses} onSetAccessCode={(serial, code) => setPrinterAccessCode(supabase, serial, code)} onPrinterCommand={onPrinterCommand} onReorderMachines={handleReorderMachines} thumbnailUrls={printArchive.thumbnailUrls} />}
            {currentView === 'maintenance' && <MaintenancePanel tickets={maintenanceTickets} machines={machines} teamMembers={teamMembers} onAddTicket={handleAddTicket} onUpdateTicket={handleUpdateTicket} currentUser={currentUser} />}
            {currentView === 'team' && <TeamList members={teamMembers} onAddMember={handleAddMember} onUpdateMember={handleUpdateMember} onDeleteMember={handleDeleteMember} onEditMember={setEditingMember} currentUser={currentUser} settings={settings} supabase={supabase} />}
            {currentView === 'scanner' && <ScannerView items={items} machines={machines} onNavigate={setCurrentView} />}
            {currentView === 'assistant' && <AIAssistant inventory={items} machines={machines} loans={loans} reservations={reservations} maintenanceTickets={maintenanceTickets} printJobs={printArchive.jobs} printers={livePrinterStatuses} supabase={supabase!} messages={chatMessages} onMessagesChange={setChatMessages} />}
        </div>
      </main>
      <AddItemModal isOpen={isAddModalOpen} onClose={() => setIsAddModalOpen(false)} onAdd={handleAddItem} supabase={supabase!} />
      <EditItemModal isOpen={!!editingItem} item={editingItem} onClose={() => setEditingItem(null)} onSave={handleUpdateItemDetails} />
      <EditMachineModal isOpen={!!editingMachine} machine={editingMachine} onClose={() => setEditingMachine(null)} onSave={handleUpdateMachineDetails} supabase={supabase!} />
      <EditMemberModal isOpen={!!editingMember} member={editingMember} onClose={() => setEditingMember(null)} onSave={handleUpdateMemberDetails} />
      <ItemHistoryModal isOpen={!!historyItem} item={historyItem} onClose={() => setHistoryItem(null)} />
      <ConfirmModal isOpen={confirmModal.isOpen} title={confirmModal.title} message={confirmModal.message} onConfirm={confirmModal.onConfirm} onClose={() => setConfirmModal(prev => ({ ...prev, isOpen: false }))} isDestructive={confirmModal.isDestructive} />
      <SettingsModal isOpen={isSettingsModalOpen} onClose={() => setIsSettingsModalOpen(false)} settings={settings} onSave={updateSettings} onUpload={async () => {}} onDownload={async () => {}} />
      <QRModal isOpen={!!qrItem} onClose={() => setQrItem(null)} items={items} displayItem={qrItem} />
      <QRModal isOpen={!!qrMachine} onClose={() => setQrMachine(null)} items={[]} displayMachine={qrMachine} />
      <UpdateBanner />
    </div>
  );
};

export default App;