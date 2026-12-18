// Llamadas a Gemini (identifica y reparte) y a USDA (pone los nutrientes). Las claves viven solo en el móvil.
import { parseUsdaFood } from "./logic.js";

const PHOTO_PROMPT = (weightLine, hintLine) => `Eres un dietista. Analiza el plato de la foto.
${weightLine}
${hintLine}
Devuelve SOLO JSON con este formato:
{"dish": "nombre corto en español",
 "estimated_total_g": número o null,
 "items": [{"name_es": "arroz blanco cocido", "usda_query": "rice white long-grain cooked", "fraction": 0.45}],
 "notes": "supuestos importantes, en español, una frase"}
Reglas:
- "fraction" es la parte del PESO total que corresponde a cada alimento; deben sumar 1.
- "usda_query": términos en inglés de USDA SR Legacy, indicando el estado (raw, cooked, fried, boiled...).
- No incluyas como alimento aparte el aceite del plato; lo corrige el usuario.
- Si te dan el peso, "estimated_total_g" = null. Si no, estímalo.
- No calcules calorías.`;

const TEXT_PROMPT = (text, raw) => `Eres un dietista. Convierte este texto en una lista de alimentos con gramos.
Texto: """${text}"""
${raw ? "Son ingredientes de una receta pesados EN CRUDO salvo que el texto diga otra cosa."
      : "Si no se indica, el alimento está tal como se come."}
Devuelve SOLO JSON:
{"items": [{"name_es": "pechuga de pollo", "usda_query": "chicken breast meat only raw", "grams": 150}]}
Reglas:
- "usda_query": términos en inglés de USDA SR Legacy con el estado (raw, cooked, boiled, fried...).
- Usa los gramos del texto. Si un alimento no tiene gramos, estima una ración típica española.
- No calcules calorías.`;

async function gemini(s, parts) {
  if (!s.geminiKey) throw new Error("Falta la clave de Gemini (pestaña Ajustes).");
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(s.model)}` +
    `:generateContent?key=${encodeURIComponent(s.geminiKey)}`;
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contents: [{ role: "user", parts }],
      generationConfig: { responseMimeType: "application/json", temperature: 0 } }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error("Gemini: " + (j.error?.message || r.status));
  const text = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
  return JSON.parse(text.replace(/^\s*```(?:json)?|```\s*$/g, ""));
}

// images: lista de fotos en base64 del MISMO plato (1-3, distintos ángulos).
export function analyzePhoto(s, images, weightG, hint) {
  const multi = images.length > 1
    ? `Hay ${images.length} fotos del MISMO plato desde distintos ángulos: combínalas para ver lo que queda tapado y estimar las proporciones. No sumes el plato varias veces.`
    : "";
  const prompt = PHOTO_PROMPT(
    weightG ? `El plato pesa ${weightG} g netos (medido con báscula).` : "No hay peso medido.",
    [multi, hint ? `El usuario dice: ${hint}` : ""].filter(Boolean).join("\n"));
  return gemini(s, [...images.map((data) => ({ inline_data: { mime_type: "image/jpeg", data } })), { text: prompt }]);
}

export const parseText = (s, text, raw = false) => gemini(s, [{ text: TEXT_PROMPT(text, raw) }]);

// Valores por 100 g del primer resultado válido. Caché en el móvil para no repetir búsquedas.
export async function usdaLookup(s, query, cache) {
  const key = query.toLowerCase().trim();
  if (cache[key]) return cache[key];
  if (!s.usdaKey) throw new Error("Falta la clave de USDA (pestaña Ajustes).");
  const u = new URL("https://api.nal.usda.gov/fdc/v1/foods/search");
  u.searchParams.set("query", query);
  u.searchParams.set("dataType", "SR Legacy,Foundation");
  u.searchParams.set("pageSize", "8");
  u.searchParams.set("api_key", s.usdaKey);
  const r = await fetch(u); // GET simple: evita la petición previa de CORS
  if (!r.ok) throw new Error("USDA: " + r.status);
  for (const f of (await r.json()).foods || []) {
    const p = parseUsdaFood(f);
    if (p) { cache[key] = p; return p; }
  }
  return null;
}
