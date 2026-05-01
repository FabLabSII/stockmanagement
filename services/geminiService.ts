import { GoogleGenAI, Type } from "@google/genai";
import { InventoryItem, Category, FabLabLocation } from '../types';

export const analyzeItemText = async (text: string): Promise<any> => {
  if (!process.env.GEMINI_API_KEY) throw new Error("API Key Gemini manquante.");
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

  try {
    const locations = Object.values(FabLabLocation).join(', ');
    const response = await ai.models.generateContent({
      model: "gemini-2.0-flash",
      contents: `Analyse le texte suivant décrivant un matériel de FabLab : "${text}".
      
      Règles strictes :
      1. Catégorie : choisir parmi [${Object.values(Category).join(', ')}].
      2. Emplacement : choisir obligatoirement UN SEUL parmi [${locations}].
      3. Quantité : Détecter le nombre mentionné, sinon 1.
      4. Prix : Estimer un prix unitaire logique en Euros.`,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            name: { type: Type.STRING, description: "Nom court de l'article" },
            description: { type: Type.STRING, description: "Description technique" },
            category: { type: Type.STRING, enum: Object.values(Category) },
            suggestedQuantity: { type: Type.NUMBER },
            suggestedMinQuantity: { type: Type.NUMBER },
            locationSuggestion: { type: Type.STRING, enum: Object.values(FabLabLocation) },
            estimatedPrice: { type: Type.NUMBER }
          },
          required: ["name", "category", "suggestedQuantity", "locationSuggestion"],
        }
      }
    });

    return JSON.parse(response.text || '{}');
  } catch (error) {
    console.error("Erreur Gemini Analysis:", error);
    throw error;
  }
};

export const getFabLabAdvice = async (query: string, inventory: InventoryItem[]): Promise<string> => {
    if (!process.env.GEMINI_API_KEY) return "Veuillez configurer votre clé API Gemini.";
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

    try {
        const inventoryContext = inventory.map(i => 
            `- ${i.name} (Qté: ${i.quantity}, Emplacement: ${i.location})`
        ).join('\n');

        const prompt = `Tu es l'assistant expert du FabLab SII.
        Inventaire actuel :
        ${inventoryContext}

        Emplacements autorisés : ${Object.values(FabLabLocation).join(', ')}.

        Réponds à la question : "${query}"
        Sois technique, concis et utile. Indique précisément l'emplacement si l'objet est en stock.`;

        const response = await ai.models.generateContent({
            model: "gemini-2.0-flash",
            contents: prompt,
        });

        return response.text || "Désolé, je n'ai pas pu générer de réponse.";
    } catch (error) {
        console.error("Erreur Gemini Chat:", error);
        return "Une erreur est survenue lors de la consultation de l'assistant.";
    }
}