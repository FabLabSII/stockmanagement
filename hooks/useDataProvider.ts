
import React, { useState, useEffect, useCallback } from 'react';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { InventoryItem, TeamMember, AppSettings, Machine, MaintenanceTicket, LoanRecord, Reservation } from '../types';
import { INITIAL_INVENTORY, INITIAL_TEAM, INITIAL_MACHINES, INITIAL_MAINTENANCE } from '../services/mockData';

const SETTINGS_KEY = 'fabstock_settings';

// Validation stricte de l'URL et de la clé
const isConfigValid = (url: string, key: string) => {
  try {
    const parsedUrl = new URL(url);
    return parsedUrl.protocol === 'https:' && parsedUrl.hostname.endsWith('.supabase.co') && key.length > 20;
  } catch {
    return false;
  }
};

export function useDataProvider() {
  const [settings, setSettings] = useState<AppSettings>(() => {
    const envUrl = (import.meta as any).env?.VITE_SUPABASE_URL || '';
    const envKey = (import.meta as any).env?.VITE_SUPABASE_KEY || '';
    const envEmailService = (import.meta as any).env?.VITE_EMAILJS_SERVICE_ID || '';
    const envEmailTemplate = (import.meta as any).env?.VITE_EMAILJS_TEMPLATE_ID || '';
    const envEmailPublic = (import.meta as any).env?.VITE_EMAILJS_PUBLIC_KEY || '';

    const defaults: AppSettings = { 
      mode: 'supabase', 
      supabaseUrl: envUrl, 
      supabaseKey: envKey,
      emailjsServiceId: envEmailService,
      emailjsTemplateId: envEmailTemplate,
      emailjsPublicKey: envEmailPublic
    };

    if (typeof window !== 'undefined') {
        const stored = window.localStorage.getItem(SETTINGS_KEY);
        if (stored) {
            try {
              const parsed = JSON.parse(stored);
              const merged = { ...defaults, ...parsed };
              // Env vars always win when set at build time
              if (envUrl) merged.supabaseUrl = envUrl;
              if (envKey) merged.supabaseKey = envKey;
              if (envEmailService) merged.emailjsServiceId = envEmailService;
              if (envEmailTemplate) merged.emailjsTemplateId = envEmailTemplate;
              if (envEmailPublic) merged.emailjsPublicKey = envEmailPublic;
              return merged;
            } catch (e) {
              return defaults;
            }
        }
    }
    return defaults;
  });

  const [items, setItems] = useState<InventoryItem[]>([]);
  const [machines, setMachines] = useState<Machine[]>([]);
  const [maintenanceTickets, setMaintenanceTickets] = useState<MaintenanceTicket[]>([]);
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [loans, setLoans] = useState<LoanRecord[]>([]);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [supabase, setSupabase] = useState<SupabaseClient | null>(null);

  useEffect(() => {
    if (isConfigValid(settings.supabaseUrl, settings.supabaseKey)) {
        try {
            const client = createClient(settings.supabaseUrl, settings.supabaseKey);
            setSupabase(client);
        } catch (e) {
            setSupabase(null);
            setError("L'URL Supabase est malformée.");
        }
    } else {
        setSupabase(null);
        setItems(INITIAL_INVENTORY);
        setMachines(INITIAL_MACHINES);
        setMaintenanceTickets(INITIAL_MAINTENANCE);
        setTeamMembers(INITIAL_TEAM);
        setIsLoading(false);
    }
  }, [settings.supabaseUrl, settings.supabaseKey]);

  // Données effacées à la déconnexion : elles ne restent pas en mémoire
  const clearData = useCallback(() => {
    setItems([]); setMachines([]); setMaintenanceTickets([]); setTeamMembers([]); setLoans([]); setReservations([]);
  }, []);

  const refreshData = useCallback(async () => {
    if (!supabase) return;
    // Données réservées aux membres connectés (règles Supabase) : rien à charger avant la connexion
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) { setIsLoading(false); return; }

    setIsLoading(true);
    try {
        const fetchData = async (table: string) => {
            const { data, error: fetchError } = await supabase.from(table).select('*');
            if (fetchError) throw fetchError;
            return (data || []).map((row: any) => row.data);
        };

        // Équipe : annuaire filtré par Supabase (adresses e-mail réservées aux Admin et à soi-même).
        // Repli sur la table si la migration n'est pas encore appliquée.
        const fetchTeam = async () => {
            const { data, error: rpcError } = await supabase.rpc('team_directory');
            if (!rpcError) return (data || []).map((row: any) => row.data);
            return fetchData('team');
        };

        const [fItems, fMachines, fTickets, fTeam] = await Promise.all([
            fetchData('inventory'),
            fetchData('machines'),
            fetchData('maintenance'),
            fetchTeam()
        ]);

        setItems(fItems);
        setMachines(fMachines);
        setMaintenanceTickets(fTickets);
        setTeamMembers(fTeam);

        // Loans & reservations — tables optionnelles (créées séparément)
        try {
            const [fLoans, fReservations] = await Promise.all([
                fetchData('loans'),
                fetchData('reservations')
            ]);
            setLoans(fLoans);
            setReservations(fReservations);
        } catch {
            // Tables pas encore créées — on ignore silencieusement
        }

        setError(null);
    } catch (e: any) {
        console.error("Sync Error:", e);
        if (e.message === 'Failed to fetch') {
            setError("Impossible de joindre Supabase. Vérifiez l'URL, votre connexion internet ou vos bloqueurs de publicité.");
        } else {
            setError(`Erreur Cloud : ${e.message}`);
        }
    } finally {
        setIsLoading(false);
    }
  }, [supabase]);

  // Chargement à l'ouverture s'il y a une session, puis à chaque connexion d'un autre compte ;
  // effacement à la déconnexion. Un même compte (jeton renouvelé, onglet revenu…) ne recharge pas.
  useEffect(() => {
    if (!supabase) return;
    let loadedFor: string | null | undefined;   // compte dont les données sont chargées
    const load = (uid: string | null) => {
      if (uid === loadedFor) return;
      loadedFor = uid;
      if (uid) refreshData();
      else { clearData(); setIsLoading(false); }
    };
    supabase.auth.getSession().then(({ data: { session } }) => load(session?.user?.id ?? null));
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      // Hors du rappel : appeler Supabase pendant le rappel bloquerait la session (supabase-js)
      setTimeout(() => load(session?.user?.id ?? null), 0);
    });
    return () => subscription.unsubscribe();
  }, [supabase, refreshData, clearData]);

  const updateSettings = (newSettings: AppSettings) => {
    setSettings(newSettings);
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(newSettings));
    setError(null); // Reset error when settings change
  };

  const persistData = async <T extends { id: string }>(data: T[], setter: React.Dispatch<React.SetStateAction<T[]>>, tableName: string) => {
    setter(data);
    if (supabase) {
      try {
          const upserts = data.map(item => ({ id: item.id, data: item }));
          const { error: upsertError } = await supabase.from(tableName).upsert(upserts);
          if (upsertError) throw upsertError;
      } catch (e: any) {
          setError(`Échec de sauvegarde : ${e.message}`);
      }
    }
  };

  const deleteData = async <T extends { id: string }>(id: string, currentData: T[], setter: React.Dispatch<React.SetStateAction<T[]>>, tableName: string) => {
      setter(currentData.filter(i => i.id !== id));
      if (supabase) {
          try {
            const { error: deleteError } = await supabase.from(tableName).delete().eq('id', id);
            if (deleteError) throw deleteError;
          } catch(e: any) {
            console.error(`Delete failed for ${tableName}:`, e.message);
          }
      }
  };

  return {
    items, machines, maintenanceTickets, teamMembers, loans, reservations,
    isLoading, error, settings, supabase, updateSettings, refreshData,
    setItems: (data: InventoryItem[]) => persistData(data, setItems, 'inventory'),
    deleteItem: (id: string, data: InventoryItem[]) => deleteData(id, data, setItems, 'inventory'),
    setMachines: (data: Machine[]) => persistData(data, setMachines, 'machines'),
    deleteMachine: (id: string, data: Machine[]) => deleteData(id, data, setMachines, 'machines'),
    setMaintenanceTickets: (data: MaintenanceTicket[]) => persistData(data, setMaintenanceTickets, 'maintenance'),
    deleteTicket: (id: string, data: MaintenanceTicket[]) => deleteData(id, data, setMaintenanceTickets, 'maintenance'),
    setTeamMembers: (data: TeamMember[]) => persistData(data, setTeamMembers, 'team'),
    deleteMember: (id: string, data: TeamMember[]) => deleteData(id, data, setTeamMembers, 'team'),
    setLoans: (data: LoanRecord[]) => persistData(data, setLoans, 'loans'),
    setReservations: (data: Reservation[]) => persistData(data, setReservations, 'reservations'),
  };
}
