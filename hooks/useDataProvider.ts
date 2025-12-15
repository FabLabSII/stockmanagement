
import React, { useState, useEffect } from 'react';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { InventoryItem, TeamMember, AppSettings, Machine, MaintenanceTicket } from '../types';
import { INITIAL_INVENTORY, INITIAL_TEAM, INITIAL_MACHINES, INITIAL_MAINTENANCE } from '../services/mockData';

// --- CONFIGURATION SUPABASE EN DUR (OPTIONNELLE) ---
// Si ces valeurs restent "VOTRE_...", l'application demandera à l'utilisateur de les saisir.
const HARDCODED_SUPABASE_URL = "VOTRE_URL_SUPABASE_ICI";
const HARDCODED_SUPABASE_KEY = "VOTRE_CLE_PUBLIQUE_ANON_ICI";

const SETTINGS_KEY = 'fabstock_settings';

// Helper pour vérifier si une valeur est valide (pas vide et pas le placeholder)
const isValid = (val: string) => val && val.length > 0 && !val.includes("VOTRE_");

export function useDataProvider() {
  // --- States ---
  const [settings, setSettings] = useState<AppSettings>(() => {
    // 1. Définir les valeurs par défaut
    const defaults: AppSettings = {
        mode: 'supabase',
        supabaseUrl: '',
        supabaseKey: '',
        emailJsServiceId: '',
        emailJsTemplateId: '',
        emailJsPublicKey: ''
    };

    // 2. Vérifier si des clés en dur valides existent
    const hasHardcoded = isValid(HARDCODED_SUPABASE_URL) && isValid(HARDCODED_SUPABASE_KEY);

    if (hasHardcoded) {
        return {
            ...defaults,
            supabaseUrl: HARDCODED_SUPABASE_URL,
            supabaseKey: HARDCODED_SUPABASE_KEY
        };
    }

    // 3. Sinon, vérifier le LocalStorage
    if (typeof window !== 'undefined') {
        const stored = window.localStorage.getItem(SETTINGS_KEY);
        if (stored) {
            const parsed = JSON.parse(stored);
            return { ...defaults, ...parsed, mode: 'supabase' };
        }
    }

    return defaults;
  });

  const [items, setItems] = useState<InventoryItem[]>([]);
  const [machines, setMachines] = useState<Machine[]>([]);
  const [maintenanceTickets, setMaintenanceTickets] = useState<MaintenanceTicket[]>([]);
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [supabase, setSupabase] = useState<SupabaseClient | null>(null);

  // --- Initialization & Fetch ---
  useEffect(() => {
    const initData = async () => {
      setIsLoading(true);
      setError(null);

      let client: SupabaseClient | null = null;
      
      // Validation de la config
      if (!isValid(settings.supabaseUrl) || !isValid(settings.supabaseKey)) {
          // On ne met pas d'erreur bloquante ici pour laisser l'UI afficher le formulaire de config
          setSupabase(null);
          setIsLoading(false);
          return;
      }

      try {
        client = createClient(settings.supabaseUrl, settings.supabaseKey);
        setSupabase(client);
      } catch (e) {
        console.error("Invalid Supabase config", e);
        setError("Configuration Supabase invalide.");
        setIsLoading(false);
        return;
      }

      if (client) {
        try {
            const fetchData = async (table: string) => {
                const { data, error } = await client!.from(table).select('*');
                if (error) throw error;
                // Filtrer les entrées nulles ou invalides pour éviter les crashs
                const parsed = data?.map((row: any) => row.data).filter((item: any) => item && typeof item === 'object') || [];
                return parsed; 
            };

            // Fetch initial data
            const [fetchedItems, fetchedMachines, fetchedTickets, fetchedTeam] = await Promise.all([
                fetchData('inventory'),
                fetchData('machines'),
                fetchData('maintenance'),
                fetchData('team')
            ]);

            setItems(fetchedItems);
            setMachines(fetchedMachines);
            setMaintenanceTickets(fetchedTickets);
            setTeamMembers(fetchedTeam);

        } catch (err: any) {
          console.error("Supabase Load Error", err);
          if (err.code === 'PGRST116') {
             // Tables inexistantes ou vides
          } else {
             // On ne bloque pas tout si erreur réseau, mais on le signale
             console.warn(`Erreur de connexion base de données: ${err.message}`);
          }
        }
      }
      setIsLoading(false);
    };

    initData();
  }, [settings.supabaseUrl, settings.supabaseKey]);

  // --- Supabase Realtime Subscription ---
  useEffect(() => {
    if (!supabase) return;

    const reloadTable = async (table: string, setter: React.Dispatch<any>) => {
       const { data } = await supabase.from(table).select('*');
       if (data) {
           setter(data.map((row: any) => row.data).filter((item: any) => item && typeof item === 'object'));
       }
    };

    const channel = supabase.channel('db-changes')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'inventory' }, () => reloadTable('inventory', setItems))
        .on('postgres_changes', { event: '*', schema: 'public', table: 'machines' }, () => reloadTable('machines', setMachines))
        .on('postgres_changes', { event: '*', schema: 'public', table: 'maintenance' }, () => reloadTable('maintenance', setMaintenanceTickets))
        .on('postgres_changes', { event: '*', schema: 'public', table: 'team' }, () => reloadTable('team', setTeamMembers))
        .subscribe();

    return () => {
        supabase.removeChannel(channel);
    };
  }, [supabase]);


  // --- CRUD Operations Wrappers ---

  const updateSettings = (newSettings: AppSettings) => {
    const merged = { ...settings, ...newSettings, mode: 'supabase' as const };
    setSettings(merged);
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(merged));
  };

  const persistData = async <T extends { id: string }>(
    data: T[], 
    setter: React.Dispatch<React.SetStateAction<T[]>>, 
    tableName: string
  ) => {
    setter(data); // Optimistic UI
    if (supabase) {
      try {
          const upserts = data.map(item => ({ id: item.id, data: item }));
          const { error } = await supabase.from(tableName).upsert(upserts);
          if (error) console.error("Supabase upsert error", error);
      } catch (e) { console.error(e); }
    }
  };

  const deleteData = async <T extends { id: string }>(
    id: string,
    currentData: T[],
    setter: React.Dispatch<React.SetStateAction<T[]>>,
    tableName: string
  ) => {
      const newData = currentData.filter(i => i.id !== id);
      setter(newData);
      if (supabase) {
          await supabase.from(tableName).delete().eq('id', id);
      }
  };

  const uploadLocalData = async (targetSettings: AppSettings) => {};
  const downloadCloudData = async (targetSettings: AppSettings) => {};

  return {
    items, machines, maintenanceTickets, teamMembers,
    isLoading, error, settings,
    updateSettings,
    
    setItems: (data: InventoryItem[]) => persistData(data, setItems, 'inventory'),
    deleteItem: (id: string, data: InventoryItem[]) => deleteData(id, data, setItems, 'inventory'),
    
    setMachines: (data: Machine[]) => persistData(data, setMachines, 'machines'),
    deleteMachine: (id: string, data: Machine[]) => deleteData(id, data, setMachines, 'machines'),

    setMaintenanceTickets: (data: MaintenanceTicket[]) => persistData(data, setMaintenanceTickets, 'maintenance'),
    deleteTicket: (id: string, data: MaintenanceTicket[]) => deleteData(id, data, setMaintenanceTickets, 'maintenance'),

    setTeamMembers: (data: TeamMember[]) => persistData(data, setTeamMembers, 'team'),
    deleteMember: (id: string, data: TeamMember[]) => deleteData(id, data, setTeamMembers, 'team'),
    
    uploadLocalData,
    downloadCloudData
  };
}
