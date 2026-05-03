import { SupabaseClient } from '@supabase/supabase-js';
import { InventoryItem, Category, FabLabLocation } from '../types';

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export const analyzeItemText = async (text: string, supabase: SupabaseClient): Promise<any> => {
  const { data, error } = await supabase.functions.invoke('groq-proxy', {
    body: {
      action: 'analyze',
      text,
      categories: Object.values(Category).join(', '),
      locations: Object.values(FabLabLocation).join(', '),
    },
  });

  if (error) throw new Error(error.message);
  if (data?.error) throw new Error(data.error);
  return JSON.parse(data.content || '{}');
};

export const getFabLabAdvice = async (
  query: string,
  inventory: InventoryItem[],
  supabase: SupabaseClient,
  history: ChatMessage[] = []
): Promise<string> => {
  const inventoryContext = inventory
    .map(i => {
      const desc = i.description?.trim();
      const stockNote = i.quantity <= i.minQuantity ? ', ⚠️ stock faible' : '';
      const price = i.pricePerUnit ? `, ~${i.pricePerUnit}€/u` : '';
      return `- [${i.category}] ${i.name}${desc ? ` — ${desc}` : ''} (Qté: ${i.quantity}${stockNote}${price}, Emplacement: ${i.location})`;
    })
    .join('\n');

  const { data, error } = await supabase.functions.invoke('groq-proxy', {
    body: {
      action: 'chat',
      query,
      inventoryContext,
      locations: Object.values(FabLabLocation).join(', '),
      history,
    },
  });

  if (error) return `Erreur : ${error.message}`;
  if (data?.error) return `Erreur : ${data.error}`;
  return data?.content || "Désolé, je n'ai pas pu générer de réponse.";
};
