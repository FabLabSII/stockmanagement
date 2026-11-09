
import React from 'react';
import {
  LayoutDashboard, Package, Bot, Users, Settings,
  Cpu, Wrench, LogOut, BookOpen, CalendarClock, ShoppingCart, X, ScanLine,
} from 'lucide-react';
import { TeamMember } from '../types';

interface SidebarProps {
  currentView: string;
  onChangeView: (view: string) => void;
  currentUser: TeamMember;
  onLogout: () => void;
  onOpenSettings: () => void;
  isOpen: boolean;
  onClose: () => void;
}

const NAV_GROUPS = [
  {
    label: 'Articles',
    items: [
      { id: 'dashboard',    label: 'Tableau de bord',  icon: LayoutDashboard },
      { id: 'inventory',    label: 'Inventaire',        icon: Package },
      { id: 'loans',        label: 'Prêts & Emprunts',  icon: BookOpen },
      { id: 'orders',       label: 'Commandes',         icon: ShoppingCart },
    ],
  },
  {
    label: 'Équipements',
    items: [
      { id: 'machines',     label: 'Machines',          icon: Cpu },
      { id: 'reservations', label: 'Activité machines', icon: CalendarClock },
      { id: 'maintenance',  label: 'Maintenance',       icon: Wrench },
    ],
  },
  {
    label: '',
    items: [
      { id: 'scanner',      label: 'Scanner QR',        icon: ScanLine },
      { id: 'team',         label: 'Équipe',            icon: Users },
      { id: 'assistant',    label: 'Assistant IA',      icon: Bot },
    ],
  },
];

const Sidebar: React.FC<SidebarProps> = ({ currentView, onChangeView, currentUser, onLogout, onOpenSettings, isOpen, onClose }) => {
  const handleNav = (id: string) => {
    onChangeView(id);
    onClose();
  };

  return (
    <div
      className={`
        fixed left-0 top-0 z-50 h-screen w-64
        bg-slate-900 flex flex-col text-slate-300
        border-r border-slate-800
        transition-transform duration-300 ease-in-out
        ${isOpen ? 'translate-x-0' : '-translate-x-full'}
        md:translate-x-0
      `}
    >
      <div className="p-6 pb-4 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <img
            src="/logo-lgb.png"
            alt="Lycée Georges Brassens — Évry-Courcouronnes"
            className="w-36 h-auto mb-4"
          />
          <h1 className="text-2xl font-black text-white tracking-tighter">
            SII <span className="text-indigo-400">FABSTOCK</span>
          </h1>
          <p className="text-[9px] text-slate-500 mt-2 font-bold uppercase tracking-wider leading-tight">
            Portail de gestion de stock<br />des fab labs SII
          </p>
        </div>
        <button
          onClick={onClose}
          className="md:hidden p-1.5 text-slate-500 hover:text-white hover:bg-slate-800 rounded-lg transition-colors mt-1"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Filet aux trois couleurs du lycée */}
      <div className="mx-6 mb-4 h-0.5 rounded-full bg-gradient-to-r from-lgb-pink via-lgb-orange to-lgb-green" />

      <nav className="flex-1 px-4 overflow-y-auto custom-scrollbar pb-4">
        {NAV_GROUPS.map((group, gi) => (
          <div key={gi} className={gi > 0 ? 'mt-5' : ''}>
            {group.label && (
              <p className="text-[9px] font-black uppercase tracking-[0.2em] text-slate-600 px-2 mb-2">
                {group.label}
              </p>
            )}
            <div className="space-y-1">
              {group.items.map(item => {
                const Icon = item.icon;
                const isActive = currentView === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => handleNav(item.id)}
                    className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-xl transition-all duration-200 ${
                      isActive
                        ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-900/50'
                        : 'hover:bg-slate-800 hover:text-white'
                    }`}
                  >
                    <Icon className="w-4 h-4 flex-shrink-0" />
                    <span className="font-medium text-sm truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="p-4 border-t border-slate-800">
        <div className="flex items-center gap-2 mb-4">
          <div className="flex-1 min-w-0 flex items-center gap-3 px-3 py-2 bg-slate-800/50 rounded-lg border border-slate-700/50">
            <div className={`w-8 h-8 rounded-full flex-shrink-0 flex items-center justify-center text-white text-xs font-bold ${currentUser.avatarColor}`}>
              {currentUser.name.charAt(0)}
            </div>
            <div className="overflow-hidden min-w-0">
              <p className="text-sm font-medium text-white truncate">{currentUser.name}</p>
              <p className="text-[10px] text-slate-500 uppercase font-black">{currentUser.role}</p>
            </div>
          </div>

          {currentUser.role === 'Admin' && (
            <button
              onClick={onOpenSettings}
              className="flex-shrink-0 p-2.5 bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white rounded-lg border border-slate-700 transition-colors"
            >
              <Settings className="w-5 h-5" />
            </button>
          )}
        </div>

        <button
          onClick={onLogout}
          className="w-full flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-black uppercase tracking-widest text-slate-500 hover:text-rose-400 hover:bg-rose-900/10 rounded-xl transition-all border border-transparent hover:border-rose-900/20"
        >
          <LogOut className="w-3 h-3" />
          Déconnexion
        </button>

        <div className="mt-4 text-center">
          <p className="text-[9px] font-black text-slate-600 uppercase tracking-[0.2em]">Equipe SII</p>
        </div>
      </div>
    </div>
  );
};

export default Sidebar;
