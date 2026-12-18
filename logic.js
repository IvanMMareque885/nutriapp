// Cálculos puros (sin red ni DOM). Probados con node.
export const KEYS = ["kcal", "protein", "fat", "carbs"];
// Aceite de oliva: 100 g de grasa por 100 g; 9 kcal/g según el Reglamento (UE) 1169/2011, anexo XIV.
export const OIL = { description: "aceite de oliva (añadido)", kcal: 900, protein: 0, fat: 100, carbs: 0 };
export const KCAL_PER_KG = 7700; // regla clásica aproximada; sirve para calibrar tendencias

export const sumGrams = (items) => items.reduce((a, i) => a + (Number(i.grams) || 0), 0);

// La IA da fracciones del peso; se normalizan para que sumen exactamente totalG.
export function gramsFromFractions(items, totalG) {
  const s = items.reduce((a, i) => a + Math.max(Number(i.fraction) || 0, 0), 0) || 1;
  return items.map((i) => ({ ...i, grams: (totalG * Math.max(Number(i.fraction) || 0, 0)) / s }));
}

// Sustituye oilG gramos del plato por aceite, manteniendo el peso total.
export function applyOil(items, totalG, oilG) {
  if (!oilG || oilG <= 0 || totalG <= 0) return items;
  const k = Math.max(totalG - oilG, 0) / totalG;
  return [...items.map((i) => ({ ...i, grams: i.grams * k })),
    { name_es: "aceite añadido", grams: oilG, food: OIL, isOil: true }];
}

export function line(item) {
  const out = {};
  for (const k of KEYS) out[k] = item.food ? (item.grams * item.food[k]) / 100 : 0;
  return out;
}

export function totals(items) {
  const t = Object.fromEntries(KEYS.map((k) => [k, 0]));
  for (const i of items) { const v = line(i); for (const k of KEYS) t[k] += v[k]; }
  return t;
}

export const per100 = (t, grams) => Object.fromEntries(KEYS.map((k) => [k, (t[k] * 100) / grams]));
export const scale = (p100, grams) => Object.fromEntries(KEYS.map((k) => [k, (p100[k] * grams) / 100]));

// Respuesta de USDA FoodData Central -> valores por 100 g.
// Energía: 1008 (kcal) o 2048/2047 (Atwater, en Foundation foods). Proteína 1003, grasa 1004, hidratos 1005.
const ENERGY_IDS = [1008, 2048, 2047];
export function parseUsdaFood(food) {
  const byId = {};
  for (const n of food.foodNutrients || []) {
    const id = n.nutrientId, v = n.value;
    if (id == null || v == null) continue;
    if (ENERGY_IDS.includes(id) && String(n.unitName || "").toUpperCase() !== "KCAL") continue;
    if (!(id in byId)) byId[id] = Number(v);
  }
  const eid = ENERGY_IDS.find((i) => i in byId);
  if (eid === undefined) return null;
  return { description: food.description || "?", kcal: byId[eid],
    protein: byId[1003] || 0, fat: byId[1004] || 0, carbs: byId[1005] || 0 };
}

// Gasto real = media de kcal registradas - pendiente del peso (kg/día) x 7700 (regresión lineal).
export function calibrate(dailyKcal, weights, today, minDays = 14) {
  if (weights.length < 4) return { ok: false, reason: "Necesito al menos 4 pesajes." };
  const d = (s) => Date.parse(s + "T00:00:00Z") / 86400000;
  const x0 = d(weights[0][0]);
  const xs = weights.map(([day]) => d(day) - x0), ys = weights.map(([, kg]) => kg);
  const span = xs[xs.length - 1] - xs[0];
  if (span < minDays) return { ok: false, reason: `Los pesajes cubren ${span} días; necesito al menos ${minDays}.` };
  const n = xs.length, mx = xs.reduce((a, b) => a + b) / n, my = ys.reduce((a, b) => a + b) / n;
  let num = 0, den = 0;
  xs.forEach((x, i) => { num += (x - mx) * (ys[i] - my); den += (x - mx) ** 2; });
  const slope = num / den;
  const start = weights[0][0], end = weights[weights.length - 1][0];
  const logged = Object.entries(dailyKcal).filter(([day]) => day >= start && day <= end && day < today);
  if (!logged.length) return { ok: false, reason: "No hay comidas registradas en ese periodo." };
  const mean = logged.reduce((a, [, k]) => a + k, 0) / logged.length;
  return { ok: true, days: span + 1, loggedDays: logged.length, coverage: logged.length / (span + 1),
    meanKcal: mean, slopeKgWeek: slope * 7, tdee: mean - slope * KCAL_PER_KG };
}
