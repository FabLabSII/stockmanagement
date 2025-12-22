
import React, { useState, useEffect, useCallback } from 'react';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { InventoryItem, TeamMember, AppSettings, Machine, MaintenanceTicket } from '../types';
import { INITIAL_INVENTORY, INITIAL_TEAM, INITIAL_MACHINES, INITIAL_MAINTENANCE } from '../services/mockData';

const SETTINGS_KEY = 'fabstock_settings';

// Validation plus souple mais sûre
const isConfigValid = (url: string, key: string) => 
  url && key && url.startsWith("http") && key.length > 20;

export function useDataProvider() {
  const [settings, setSettings] = useState<AppSettings>(() => {
    // 1. Valeurs par défaut (Secrets GitHub injectés via Vite)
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

    // 2. Surcharge par le localStorage si disponible
    if (typeof window !== 'undefined') {
        const stored = window.localStorage.getItem(SETTINGS_KEY);
        if (stored) {
            try { 
              const parsed = JSON.parse(stored);
              return { 
                ...defaults, 
                ...parsed,
                // On garde les secrets si le localStorage est vide pour ces champs précis
                supabaseUrl: parsed.supabaseUrl || envUrl,
                supabaseKey: parsed.supabaseKey || envKey,
                emailjsServiceId: parsed.emailjsServiceId || envEmailService,
                emailjsTemplateId: parsed.emailjsTemplateId || envEmailTemplate,
                emailjsPublicKey: parsed.emailjsPublicKey || envEmailPublic
              }; 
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
  
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [supabase, setSupabase] = useState<SupabaseClient | null>(null);

  // Initialisation du client Supabase
  useEffect(() => {
    if (isConfigValid(settings.supabaseUrl, settings.supabaseKey)) {
        const client = createClient(settings.supabaseUrl, settings.supabaseKey);
        setSupabase(client);
    } else {
        setSupabase(null);
        // Si aucune config (env ou local), on affiche les démos
        setItems(INITIAL_INVENTORY);
        setMachines(INITIAL_MACHINES);
        setMaintenanceTickets(INITIAL_MAINTENANCE);
        setTeamMembers(INITIAL_TEAM);
        setIsLoading(false);
    }
  }, [settings.supabaseUrl, settings.supabaseKey]);

  const refreshData = useCallback(async () => {
    if (!supabase) return;

    setIsLoading(true);
    try {
        const fetchData = async (table: string) => {
            const { data, error: fetchError } = await supabase.from(table).select('*');
            if (fetchError) throw fetchError;
            return (data || []).map((row: any) => row.data);
        };

        const [fItems, fMachines, fTickets, fTeam] = await Promise.all([
            fetchData('inventory'),
            fetchData('machines'),
            fetchData('maintenance'),
            fetchData('team')
        ]);

        setItems(fItems);
        setMachines(fMachines);
        setMaintenanceTickets(fTickets);
        setTeamMembers(fTeam);
        setError(null);
    } catch (e: any) {
        console.error("Supabase Sync Error:", e.message);
        setError(`Erreur Cloud : ${e.message}`);
    } finally {
        setIsLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    if (supabase) refreshData();
  }, [supabase, refreshData]);

  const updateSettings = (newSettings: AppSettings) => {
    setSettings(newSettings);
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(newSettings));
  };

  const persistData = async <T extends { id: string }>(data: T[], setter: React.Dispatch<React.SetStateAction<T[]>>, tableName: string) => {
    setter(data);
    if (supabase) {
      try {
          const upserts = data.map(item => ({ id: item.id, data: item }));
          const { error: upsertError } = await supabase.from(tableName).upsert(upserts);
          if (upsertError) throw upsertError;
      } catch (e: any) {
          console.error(`Save failed for ${tableName}:`, e.message);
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
    items, machines, maintenanceTickets, teamMembers, isLoading, error, settings, supabase, updateSettings, refreshData,
    setItems: (data: InventoryItem[]) => persistData(data, setItems, 'inventory'),
    deleteItem: (id: string, data: InventoryItem[]) => deleteData(id, data, setItems, 'inventory'),
    setMachines: (data: Machine[]) => persistData(data, setMachines, 'machines'),
    deleteMachine: (id: string, data: Machine[]) => deleteData(id, data, setMachines, 'machines'),
    setMaintenanceTickets: (data: MaintenanceTicket[]) => persistData(data, setMaintenanceTickets, 'maintenance'),
    deleteTicket: (id: string, data: MaintenanceTicket[]) => deleteData(id, data, setMaintenanceTickets, 'maintenance'),
    setTeamMembers: (data: TeamMember[]) => persistData(data, setTeamMembers, 'team'),
    deleteMember: (id: string, data: TeamMember[]) => deleteData(id, data, setTeamMembers, 'team'),
  };
}
