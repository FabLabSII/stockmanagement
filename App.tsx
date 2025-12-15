
import React, { useState, useEffect } from 'react';
import Sidebar from './components/Sidebar';
import Dashboard from './components/Dashboard';
import InventoryList from './components/InventoryList';
import MachineList from './components/MachineList';
import MaintenancePanel from './components/MaintenancePanel';
import TeamList from './components/TeamList';
import AIAssistant from './components/AIAssistant';
import AddItemModal from './components/AddItemModal';
import EditItemModal from './components/EditItemModal';
import EditMachineModal from './components/EditMachineModal';
import EditMemberModal from './components/EditMemberModal';
import ItemHistoryModal from './components/ItemHistoryModal';
import ConfirmModal from './components/ConfirmModal';
import SettingsModal from './components/SettingsModal';
import LoginScreen from './components/LoginScreen';
import { InventoryItem, StockMovementType, StockHistoryEntry, TeamMember, Machine, MaintenanceTicket, MachineStatus } from './types';
import { useDataProvider } from './hooks/useDataProvider';
import { Plus, Loader2, AlertCircle } from 'lucide-react';
import { createClient } from '@supabase/supabase-js';

const App: React.FC = () => {
  const [currentView, setCurrentView] = useState('dashboard');
  
  const { 
    items, setItems, deleteItem,
    machines, setMachines, deleteMachine,
    maintenanceTickets, setMaintenanceTickets,
    teamMembers, setTeamMembers, deleteMember,
    isLoading, error, settings, updateSettings,
    uploadLocalData, downloadCloudData
  } = useDataProvider();

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  
  // States for Edit Modals
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [editingMachine, setEditingMachine] = useState<Machine | null>(null);
  const [editingMember, setEditingMember] = useState<TeamMember | null>(null);

  const [historyItem, setHistoryItem] = useState<InventoryItem | null>(null);
  
  // Authentication State
  const [currentUser, setCurrentUser] = useState<TeamMember | null>(null);
  const [authLoading, setAuthLoading] = useState(true);

  // --- AUTHENTIFICATION EFFECT ---
  useEffect(() => {
    let subscription: { unsubscribe: () => void } | null = null;

    const initAuth = async () => {
      // Si Supabase n'est pas configuré, on arrête le chargement de l'auth pour afficher le LoginScreen (qui affichera le form de config)
      if (!settings.supabaseUrl || !settings.supabaseKey || settings.supabaseUrl.includes("VOTRE_URL")) {
          setAuthLoading(false);
          return;
      }

      try {
        const supabase = createClient(settings.supabaseUrl, settings.supabaseKey);

        // Fonction de résolution de l'utilisateur
        const resolveUser = (sessionUser: any) => {
          if (sessionUser?.email) {
              const email = sessionUser.email.toLowerCase();
              
              // Définition explicite des Super Admins et de leurs noms d'affichage
              // Cela garantit que même si la DB est vide, ces utilisateurs ont accès avec les bonnes identités.
              const superAdminMap: Record<string, string> = {
                  'amirf.feiz@gmail.com': 'Farid Feiz',
                  'f.moutki@gmail.com': 'Fahd Moutki'
              };
              
              const isSuperAdmin = Object.keys(superAdminMap).includes(email);

              // 1. Logique Spéciale Super Admin (Fallback pour bootstrap)
              if (isSuperAdmin) {
                // On essaie de trouver le membre dans la DB pour avoir les données à jour
                // Sinon on utilise les données "en dur" pour permettre l'initialisation
                const adminMember = teamMembers.find(m => m.email?.toLowerCase() === email) || {
                    id: 'admin-' + email.split('@')[0].replace('.', ''),
                    name: superAdminMap[email],
                    email: email,
                    role: 'Admin',
                    canManageStock: true,
                    avatarColor: email.includes('feiz') ? 'bg-blue-600' : 'bg-indigo-600'
                };
                setCurrentUser(adminMember as TeamMember);
              } 
              // 2. Utilisateur standard
              else {
                const member = teamMembers.find(m => m.email?.toLowerCase() === email);
                if (member) {
                  setCurrentUser(member);
                } else {
                  console.warn("Utilisateur connecté mais non trouvé dans l'équipe FabLab");
                  setCurrentUser(null); 
                }
              }
          } else {
              setCurrentUser(null);
          }
          setAuthLoading(false);
        };

        // A. Vérifier la session existante
        const { data: { session } } = await supabase.auth.getSession();
        resolveUser(session?.user);

        // B. Écouter les changements d'état
        const { data } = supabase.auth.onAuthStateChange((_event, session) => {
            resolveUser(session?.user);
        });
        subscription = data.subscription;

      } catch (e) {
        console.error("Auth check failed", e);
        setAuthLoading(false);
      }
    };

    initAuth();

    return () => {
      if (subscription) subscription.unsubscribe();
    };
  }, [settings.supabaseUrl, settings.supabaseKey, teamMembers]);


  const handleLoginSuccess = (member: TeamMember) => {
    setCurrentUser(member);
  };

  const handleLogout = async () => {
    if (settings.supabaseUrl && settings.supabaseKey) {
        const supabase = createClient(settings.supabaseUrl, settings.supabaseKey);
        await supabase.auth.signOut();
    }
    setCurrentUser(null);
  };


  const [confirmModal, setConfirmModal] = useState({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {},
    isDestructive: true
  });

  // --- LOGIQUE METIER INVENTAIRE / MACHINE / ETC ---
  const createHistoryEntry = (type: StockMovementType, change: number, remaining: number, user: string): StockHistoryEntry => ({
    id: Date.now().toString() + Math.random().toString(36).substr(2, 5),
    date: new Date().toISOString(),
    type, quantityChange: change, remainingQuantity: remaining, user
  });

  const handleUpdateQuantity = (id: string, delta: number) => {
    if (!currentUser?.canManageStock) { alert("Accès refusé"); return; }
    const updatedItems = items.map(item => {
      if (item.id === id) {
        const newQuantity = Math.max(0, item.quantity + delta);
        if (newQuantity === item.quantity) return item; 
        const historyEntry = createHistoryEntry(delta > 0 ? StockMovementType.ADDITION : StockMovementType.REMOVAL, delta, newQuantity, currentUser.name);
        return { ...item, quantity: newQuantity, lastUpdated: new Date().toISOString().split('T')[0], history: [...item.history, historyEntry] };
      }
      return item;
    });
    setItems(updatedItems);
  };

  const handleUpdateItemDetails = (updatedItem: InventoryItem) => {
    const newItems = items.map(i => i.id === updatedItem.id ? updatedItem : i);
    setItems(newItems);
  };

  const handleAddItem = (newItemData: Omit<InventoryItem, 'id' | 'lastUpdated' | 'history'>) => {
    if (!currentUser) return;
    const historyEntry = createHistoryEntry(StockMovementType.CREATION, newItemData.quantity, newItemData.quantity, currentUser.name);
    const newItem: InventoryItem = { ...newItemData, id: Date.now().toString(), lastUpdated: new Date().toISOString().split('T')[0], history: [historyEntry] };
    setItems([newItem, ...items]);
  };

  const handleAddMachine = (newMachine: Omit<Machine, 'id'>) => {
      const m: Machine = { ...newMachine, id: 'm' + Date.now().toString() };
      setMachines([...machines, m]);
  };

  const handleUpdateMachineDetails = (updatedMachine: Machine) => {
      const newMachines = machines.map(m => m.id === updatedMachine.id ? updatedMachine : m);
      setMachines(newMachines);
  };

  const handleDeleteMachine = (id: string) => {
      if (!currentUser?.canManageStock) return;
      setConfirmModal({
        isOpen: true, title: "Supprimer la machine", message: "Confirmation requise.", 
        onConfirm: () => deleteMachine(id, machines.filter(m => m.id !== id)), isDestructive: true
      });
  };

  const handleRequestMaintenance = (machineId: string) => {
      setCurrentView('maintenance');
  };

  const handleAddTicket = (t: Omit<MaintenanceTicket, 'id' | 'dateCreated' | 'status'>) => {
      const newTicket: MaintenanceTicket = { ...t, id: 'mt' + Date.now(), dateCreated: new Date().toISOString(), status: 'Open' };
      setMaintenanceTickets([newTicket, ...maintenanceTickets]);
      const updatedMachines = machines.map(m => m.id === t.machineId ? { ...m, status: MachineStatus.MAINTENANCE_REQ } : m);
      setMachines(updatedMachines);
  };

  const handleUpdateTicket = (id: string, updates: Partial<MaintenanceTicket>) => {
      const updatedTickets = maintenanceTickets.map(t => t.id === id ? { ...t, ...updates } : t);
      setMaintenanceTickets(updatedTickets);
      if (updates.status === 'Done') {
          const ticket = maintenanceTickets.find(t => t.id === id);
          if (ticket) {
              const updatedMachines = machines.map(m => m.id === ticket.machineId ? { ...m, status: MachineStatus.OPERATIONAL } : m);
              setMachines(updatedMachines);
          }
      }
  };

  const handleAddMember = (m: Omit<TeamMember, 'id'>) => setTeamMembers([...teamMembers, { ...m, id: 'u' + Date.now() }]);
  const handleUpdateMember = (id: string, upd: Partial<TeamMember>) => setTeamMembers(teamMembers.map(m => m.id === id ? { ...m, ...upd } : m));
  const handleUpdateMemberDetails = (updatedMember: TeamMember) => {
      const newMembers = teamMembers.map(m => m.id === updatedMember.id ? updatedMember : m);
      setTeamMembers(newMembers);
  };

  const handleDeleteMember = (id: string) => {
     setConfirmModal({
        isOpen: true, title: "Supprimer membre", message: "Confirmer ?",
        onConfirm: () => deleteMember(id, teamMembers.filter(m => m.id !== id)), isDestructive: true
     });
  };

  // --- RENDER ---
  if (isLoading || authLoading) {
      return <div className="min-h-screen flex items-center justify-center bg-slate-50"><Loader2 className="animate-spin w-10 h-10 text-indigo-600" /></div>;
  }

  // SI NON CONNECTÉ -> Afficher LoginScreen
  if (!currentUser) {
      return (
          <>
            <LoginScreen 
                settings={settings}
                teamMembers={teamMembers}
                onLoginSuccess={handleLoginSuccess}
                onOpenSettings={() => setIsSettingsModalOpen(true)}
                onSaveSettings={updateSettings}
            />
             <SettingsModal 
                isOpen={isSettingsModalOpen} 
                onClose={() => setIsSettingsModalOpen(false)} 
                settings={settings} 
                onSave={updateSettings} 
                onUpload={uploadLocalData}
                onDownload={downloadCloudData}
            />
          </>
      );
  }

  // SI CONNECTÉ -> Afficher l'App
  return (
    <div className="flex min-h-screen bg-slate-50">
      <Sidebar 
        currentView={currentView} onChangeView={setCurrentView} 
        currentUser={currentUser} 
        onLogout={handleLogout}
        onOpenSettings={() => setIsSettingsModalOpen(true)}
      />
      
      <main className="flex-1 ml-64 p-8 h-screen overflow-hidden flex flex-col">
        {error && <div className="mb-4 bg-red-50 p-3 rounded text-red-700 flex gap-2"><AlertCircle />{error}</div>}

        <div className="flex justify-between items-center mb-8">
          <div>
            <h1 className="text-2xl font-bold text-slate-800">
                {currentView === 'dashboard' && 'Tableau de Bord'}
                {currentView === 'inventory' && 'Inventaire Consommables'}
                {currentView === 'machines' && 'Parc Machines'}
                {currentView === 'maintenance' && 'Maintenance'}
                {currentView === 'team' && 'Équipe'}
                {currentView === 'assistant' && 'Assistant IA'}
            </h1>
            <p className="text-sm text-slate-500">FabLab Manager • {currentUser.name}</p>
          </div>

          {currentView === 'inventory' && currentUser.canManageStock && (
            <button onClick={() => setIsAddModalOpen(true)} className="flex items-center gap-2 px-4 py-2 bg-slate-900 text-white rounded-lg hover:bg-slate-800 shadow-lg">
              <Plus className="w-5 h-5" /> <span>Article</span>
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto custom-scrollbar">
            {currentView === 'dashboard' && <Dashboard items={items} />}
            {currentView === 'inventory' && (
                <InventoryList 
                    items={items} onUpdateQuantity={handleUpdateQuantity} 
                    onDeleteItem={(id) => {
                        setConfirmModal({
                            isOpen: true, title: "Supprimer", message: "Irréversible.", 
                            onConfirm: () => deleteItem(id, items.filter(i => i.id !== id)), isDestructive: true
                        })
                    }} 
                    onViewHistory={setHistoryItem} 
                    onEditItem={setEditingItem}
                    currentUser={currentUser}
                />
            )}
            {currentView === 'machines' && (
                <MachineList 
                    machines={machines} onAddMachine={handleAddMachine} 
                    onDeleteMachine={handleDeleteMachine} 
                    onRequestMaintenance={handleRequestMaintenance}
                    onEditMachine={setEditingMachine}
                    currentUser={currentUser}
                />
            )}
            {currentView === 'maintenance' && (
                <MaintenancePanel 
                    tickets={maintenanceTickets} machines={machines} teamMembers={teamMembers}
                    onAddTicket={handleAddTicket} onUpdateTicket={handleUpdateTicket}
                    currentUser={currentUser}
                />
            )}
            {currentView === 'team' && (
                <TeamList 
                  members={teamMembers} 
                  onAddMember={handleAddMember} 
                  onUpdateMember={handleUpdateMember} 
                  onDeleteMember={handleDeleteMember} 
                  onEditMember={setEditingMember}
                  currentUser={currentUser}
                  settings={settings}
                />
            )}
            {currentView === 'assistant' && <AIAssistant inventory={items} />}
        </div>
      </main>

      {/* Modals */}
      <AddItemModal isOpen={isAddModalOpen} onClose={() => setIsAddModalOpen(false)} onAdd={handleAddItem} />
      <EditItemModal isOpen={!!editingItem} item={editingItem} onClose={() => setEditingItem(null)} onSave={handleUpdateItemDetails} />
      <EditMachineModal isOpen={!!editingMachine} machine={editingMachine} onClose={() => setEditingMachine(null)} onSave={handleUpdateMachineDetails} />
      <EditMemberModal isOpen={!!editingMember} member={editingMember} onClose={() => setEditingMember(null)} onSave={handleUpdateMemberDetails} />
      <ItemHistoryModal isOpen={!!historyItem} item={historyItem} onClose={() => setHistoryItem(null)} />
      <ConfirmModal isOpen={confirmModal.isOpen} title={confirmModal.title} message={confirmModal.message} onConfirm={confirmModal.onConfirm} onClose={() => setConfirmModal(prev => ({ ...prev, isOpen: false }))} isDestructive={confirmModal.isDestructive} />
      <SettingsModal isOpen={isSettingsModalOpen} onClose={() => setIsSettingsModalOpen(false)} settings={settings} onSave={updateSettings} onUpload={uploadLocalData} onDownload={downloadCloudData} />
    </div>
  );
};

export default App;
