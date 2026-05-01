import Groq from "groq-sdk";
import { InventoryItem, Category, FabLabLocation } from '../types';

const getClient = () => new Groq({
  apiKey: process.env.GROQ_API_KEY,
  dangerouslyAllowBrowser: true,
});

export const analyzeItemText = async (text: string): Promise<any> => {
  if (!process.env.GROQ_API_KEY) throw new Error("Clé API Groq manquante.");

  try {
    const groq = getClient();
    const locations = Object.values(FabLabLocation).join(', ');
    const categories = Object.values(Category).join(', ');

    const response = await groq.chat.completions.create({
      model: "llama-3.3-70b-versatile",
      response_format: { type: "json_object" },
      messages: [{
        role: "user",
        content: `Analyse le texte suivant décrivant un matériel de FabLab : "${text}".

Retourne uniquement un JSON valide avec ces champs :
- name : nom court de l'article
- description : description technique
- category : choisir parmi [${categories}]
- suggestedQuantity : nombre détecté dans le texte, sinon 1
- suggestedMinQuantity : seuil d'alerte suggéré
- locationSuggestion : choisir UN SEUL parmi [${locations}]
- estimatedPrice : prix unitaire estimé en euros (nombre)`,
      }],
    });

    return JSON.parse(response.choices[0]?.message?.content || '{}');
  } catch (error) {
    console.error("Erreur Groq Analysis:", error);
    throw error;
  }
};

export const getFabLabAdvice = async (query: string, inventory: InventoryItem[]): Promise<string> => {
  if (!process.env.GROQ_API_KEY) return "Veuillez configurer votre clé API Groq.";

  try {
    const groq = getClient();
    const inventoryContext = inventory.map(i =>
      `- ${i.name} (Qté: ${i.quantity}, Emplacement: ${i.location})`
    ).join('\n');

    const response = await groq.chat.completions.create({
      model: "llama-3.3-70b-versatile",
      messages: [
        {
          role: "system",
          content: `Tu es l'assistant expert du FabLab SII. Emplacements autorisés : ${Object.values(FabLabLocation).join(', ')}. Sois technique, concis et utile. Indique précisément l'emplacement si l'objet est en stock.`,
        },
        {
          role: "user",
          content: `Inventaire actuel :\n${inventoryContext}\n\nQuestion : ${query}`,
        },
      ],
    });

    return response.choices[0]?.message?.content || "Désolé, je n'ai pas pu générer de réponse.";
  } catch (error: any) {
    console.error("Erreur Groq Chat:", error);
    return `Erreur : ${error?.message || error}`;
  }
};
