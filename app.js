import * as L from "./logic.js";
import * as API from "./api.js";

// ------------------------------------------------------------ utilidades y almacenamiento
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const r0 = (n) => Math.round(n);
const num = (v) => { const n = parseFloat(String(v).replace(",", ".")); return Number.isFinite(n) ? n : null; };
const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Madrid" });
const nowTime = () => new Date().toLocaleTimeString("es-ES", { timeZone: "Europe/Madrid", hour: "2-digit", minute: "2-digit" });

const store = {
  get(k, d) { try { const v = localStorage.getItem("nb_" + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { localStorage.setItem("nb_" + k, JSON.stringify(v)); },
};
const DEFAULTS = { geminiKey: "", usdaKey: "", model: "gemini-2.5-flash", targetActive: 2970, targetRest: 2360, deficit: 500 };
const settings = () => ({ ...DEFAULTS, ...store.get("settings", {}) });
const fmt = (t) => `${r0(t.kcal)} kcal · P ${r0(t.protein)} g · G ${r0(t.fat)} g · HC ${r0(t.carbs)} g`;

function toast(msg, ms = 3500) {
  const el = $("#toast"); el.textContent = msg; el.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (el.hidden = true), ms);
}

async function busy(btn, label, fn) {
  const old = btn.textContent; btn.disabled = true; btn.textContent = label;
  try { await fn(); } catch (e) { console.error(e); toast("⚠️ " + e.message, 6000); }
  finally { btn.disabled = false; btn.textContent = old; }
}

// ------------------------------------------------------------ navegación
let current = "add";
function show(tab) {
  current = tab;
  document.querySelectorAll(".tab").forEach((s) => s.classList.toggle("active", s.id === "tab-" + tab));
  document.querySelectorAll("nav button").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  ({ today: renderToday, recipes: renderRecipes, weight: renderWeight, settings: renderSettings, add: renderAdd }[tab] || (() => {}))();
  window.scrollTo(0, 0);
}
document.querySelectorAll("nav button").forEach((b) => b.addEventListener("click", () => show(b.dataset.tab)));

// ------------------------------------------------------------ foto
const MAX_PHOTOS = 3;
let photoBlobs = [];

function setPhotos(blobs) {
  if (blobs.length > MAX_PHOTOS) toast(`Uso solo las ${MAX_PHOTOS} primeras fotos.`);
  photoBlobs = blobs.slice(0, MAX_PHOTOS);
  const box = $("#photo-previews");
  box.innerHTML = ""; box.hidden = !photoBlobs.length;
  for (const b of photoBlobs) { const img = document.createElement("img"); img.src = URL.createObjectURL(b); box.append(img); }
  $("#photo-placeholder").hidden = !!photoBlobs.length;
  if (photoBlobs.length) $("#weight-input").focus();
}

$("#photo-input").addEventListener("change", (e) => { if (e.target.files.length) setPhotos([...e.target.files]); });
// Cámara: cada foto se añade a las que ya hay (máximo 3).
$("#camera-input").addEventListener("change", (e) => {
  const f = e.target.files[0]; e.target.value = "";
  if (!f) return;
  if (photoBlobs.length >= MAX_PHOTOS) return toast(`Máximo ${MAX_PHOTOS} fotos. Pulsa «Quitar fotos» para empezar de nuevo.`);
  setPhotos([...photoBlobs, f]);
  toast(photoBlobs.length < MAX_PHOTOS ? `Foto ${photoBlobs.length} añadida. Puedes hacer otra desde otro ángulo.` : "3 fotos listas.");
});
$("#btn-clear-photos").addEventListener("click", () => setPhotos([]));

// Reduce la foto a ~1280 px en JPEG para que la petición sea ligera.
async function toBase64Jpeg(blob, max = 1280) {
  const bmp = await createImageBitmap(blob);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  const out = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.85));
  const buf = new Uint8Array(await out.arrayBuffer());
  let bin = ""; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

// Foto recibida desde «Compartir» (la guarda el service worker).
async function loadSharedPhoto() {
  if (!location.search.includes("shared=1")) return;
  history.replaceState(null, "", location.pathname);
  const cache = await caches.open("shared"), blobs = [];
  for (let i = 0; i < MAX_PHOTOS + 2; i++) {
    const res = await cache.match(`shared-image-${i}`);
    if (!res) break;
    blobs.push(await res.blob()); await cache.delete(`shared-image-${i}`);
  }
  if (blobs.length) { setPhotos(blobs); toast(`${blobs.length === 1 ? "Foto recibida" : blobs.length + " fotos recibidas"}. Pon el peso y pulsa Calcular.`); }
}

// ------------------------------------------------------------ resolución con USDA
async function resolve(items) {
  const s = settings(), cache = store.get("foodCache", {});
  const results = await Promise.allSettled(items.map((i) => API.usdaLookup(s, i.usda_query, cache)));
  store.set("foodCache", cache);
  const ok = [], missing = [];
  results.forEach((r, k) => {
    if (r.status === "fulfilled" && r.value) ok.push({ ...items[k], food: r.value });
    else missing.push({ ...items[k], error: r.reason?.message });
  });
  return { ok, missing };
}

// ------------------------------------------------------------ resultado (comida o receta)
let pending = null; // {mode, desc, items, oil, source, notes, missing, weightEstimated, name, cooked}

function built() {
  return pending.mode === "meal" ? L.applyOil(pending.items, L.sumGrams(pending.items), pending.oil) : pending.items;
}

// Parte numérica del resultado: se actualiza sin redibujar los campos mientras escribes.
function summaryHtml() {
  const p = pending, items = built(), t = L.totals(items), g = L.sumGrams(items);
  const isRecipe = p.mode === "recipe";
  const shown = isRecipe ? L.per100(t, num(p.cooked) || g) : t;
  return `<h2>${esc(p.desc)} <small>· ${r0(g)} g${isRecipe ? " en crudo" : ""}</small></h2>
    ${isRecipe ? `<p class="hint">Olla completa: ${fmt(t)}</p><p class="hint">Por 100 g de plato cocinado:</p>` : ""}
    <div class="big">${r0(shown.kcal)} kcal</div>
    <div class="macros"><div><b>${r0(shown.protein)} g</b>proteína</div><div><b>${r0(shown.fat)} g</b>grasa</div><div><b>${r0(shown.carbs)} g</b>hidratos</div></div>`;
}

function itemLabel(i) {
  const v = L.line(i);
  return `${esc(i.name_es)} — ${r0(v.kcal)} kcal, P ${r0(v.protein)} g<small>[${esc(i.food.description)}]</small>`;
}

function updateNumbers() {
  $("#res-summary").innerHTML = summaryHtml();
  built().forEach((i, k) => { const el = document.querySelector(`[data-name="${k}"]`); if (el) el.innerHTML = itemLabel(i); });
}

function renderResult() {
  const p = pending, items = built(), isRecipe = p.mode === "recipe";
  let h = `<div class="card"><div id="res-summary">${summaryHtml()}</div>`;
  if (p.weightEstimated) h += `<div class="warn">Peso ESTIMADO por la IA: precisión baja. Pésalo si puedes.</div>`;
  if (p.missing.length) h += `<div class="warn">Sin datos, no sumados: ${p.missing.map((m) => esc(m.name_es || m.usda_query)).join(", ")}${p.missing[0].error ? ` (${esc(p.missing[0].error)})` : ""}</div>`;
  h += `<p class="hint">Corrige los gramos si hace falta. Entre corchetes, el alimento de USDA usado.</p>`;
  items.forEach((i, k) => {
    h += `<div class="item"><div class="name" data-name="${k}">${itemLabel(i)}</div>
      ${i.isOil ? `<span>${r0(i.grams)} g</span><span></span>`
        : `<input type="number" inputmode="decimal" data-i="${k}" value="${r0(i.grams)}"><button data-del="${k}" aria-label="Quitar">✕</button>`}</div>`;
  });
  if (p.notes) h += `<p class="hint">Supuestos: ${esc(p.notes)}</p>`;
  if (!isRecipe) {
    h += `<h2 style="margin-top:12px">Aceite añadido</h2><div class="chips">` +
      [[0, "Nada"], [5, "Poco · 5 g"], [10, "Normal · 10 g"], [20, "Mucho · 20 g"]]
        .map(([v, l]) => `<button data-oil="${v}" class="${p.oil === v ? "on" : ""}">${l}</button>`).join("") + `</div>`;
    h += `<button id="btn-log" class="primary">✅ Registrar</button><button id="btn-save-recipe">💾 Guardar como receta</button>`;
  } else {
    h += `<label>Peso cocinado (g) <input id="res-cooked" type="number" inputmode="decimal" value="${p.cooked ?? ""}"></label>`;
    h += `<p class="hint">Si lo dejas vacío uso el peso en crudo, y las raciones pesadas ya cocinadas saldrán mal.</p>`;
    h += `<button id="btn-save-rec" class="primary">💾 Guardar receta «${esc(p.name)}»</button>`;
  }
  h += `<button id="btn-discard">Descartar</button></div>`;
  $("#tab-result").innerHTML = h;
}

$("#tab-result").addEventListener("input", (e) => {
  if (!pending) return;
  const k = e.target.dataset.i;
  if (k !== undefined) { const v = num(e.target.value); pending.items[k].grams = v !== null && v >= 0 ? v : 0; updateNumbers(); }
  if (e.target.id === "res-cooked") { pending.cooked = num(e.target.value); updateNumbers(); }
});

$("#tab-result").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b || !pending) return;
  if (b.dataset.del !== undefined) { pending.items.splice(+b.dataset.del, 1); renderResult(); }
  else if (b.dataset.oil !== undefined) { pending.oil = +b.dataset.oil; renderResult(); }
  else if (b.id === "btn-log") {
    const items = built();
    addMeal(pending.desc, L.sumGrams(items), L.totals(items), pending.source);
    pending = null; clearAdd(); toast("✅ Registrado"); show("today");
  } else if (b.id === "btn-save-recipe") {
    const name = prompt("Nombre de la receta (se guarda por 100 g):", pending.desc);
    if (!name) return;
    const items = built(), g = L.sumGrams(items);
    saveRecipe(name, L.per100(L.totals(items), g), g);
    toast(`Receta «${name.toLowerCase()}» guardada. Recuerda registrar la comida.`);
  } else if (b.id === "btn-save-rec") {
    const items = built(), cooked = num(pending.cooked) || L.sumGrams(items);
    saveRecipe(pending.name, L.per100(L.totals(items), cooked), cooked);
    pending = null; toast("💾 Receta guardada"); show("recipes");
  } else if (b.id === "btn-discard") { pending = null; show("add"); }
});

function openResult(p) { pending = { oil: 0, notes: "", missing: [], ...p }; renderResult(); show("result"); }

// ------------------------------------------------------------ acciones de añadir
$("#btn-photo").addEventListener("click", (e) => busy(e.target, "Analizando…", async () => {
  if (!photoBlobs.length) throw new Error("Elige primero una foto.");
  const w = num($("#weight-input").value), hint = $("#hint-input").value.trim();
  const images = await Promise.all(photoBlobs.map((b) => toBase64Jpeg(b)));
  const res = await API.analyzePhoto(settings(), images, w, hint);
  const total = w || num(res.estimated_total_g) || 0;
  if (!total || !res.items?.length) throw new Error("No he identificado el plato. Prueba con otra foto o escríbelo.");
  const { ok, missing } = await resolve(L.gramsFromFractions(res.items, total));
  openResult({ mode: "meal", desc: res.dish || hint || "plato", items: ok, missing, notes: res.notes,
    source: (images.length > 1 ? `${images.length} fotos` : "foto") + (w ? "+peso" : ""), weightEstimated: !w });
}));

$("#btn-text").addEventListener("click", (e) => busy(e.target, "Calculando…", async () => {
  const text = $("#text-input").value.trim(); if (!text) throw new Error("Escribe qué has comido.");
  const res = await API.parseText(settings(), text);
  const items = (res.items || []).filter((i) => num(i.grams)).map((i) => ({ ...i, grams: num(i.grams) }));
  if (!items.length) throw new Error("No he entendido alimentos con gramos.");
  const { ok, missing } = await resolve(items);
  openResult({ mode: "meal", desc: text.slice(0, 60), items: ok, missing, source: "texto" });
}));

$("#btn-recipe-log").addEventListener("click", () => {
  const name = $("#recipe-select").value, g = num($("#recipe-grams").value);
  const r = store.get("recipes", {})[name];
  if (!r) return toast("Aún no tienes recetas: créalas en la pestaña Recetas.");
  if (!g) return toast("Pon los gramos de la ración.");
  addMeal(`${name} ${r0(g)} g`, g, L.scale(r, g), "receta");
  $("#recipe-grams").value = ""; toast(`✅ ${name}: ${fmt(L.scale(r, g))}`); show("today");
});

function clearAdd() {
  setPhotos([]);
  ["#weight-input", "#hint-input", "#text-input", "#photo-input", "#camera-input"].forEach((s) => ($(s).value = ""));
}

function renderAdd() {
  const names = Object.keys(store.get("recipes", {})).sort();
  $("#recipe-select").innerHTML = names.length ? names.map((n) => `<option>${esc(n)}</option>`).join("")
    : `<option value="">(sin recetas todavía)</option>`;
}

// ------------------------------------------------------------ datos: comidas y recetas
function addMeal(desc, grams, t, source) {
  const meals = store.get("meals", []);
  meals.push({ id: Date.now(), day: today(), time: nowTime(), desc, grams, ...t, source });
  store.set("meals", meals);
}

function saveRecipe(name, p100, cooked) {
  const recipes = store.get("recipes", {});
  recipes[name.toLowerCase().trim()] = { ...p100, cooked, created: today() };
  store.set("recipes", recipes);
}

// ------------------------------------------------------------ HOY
function renderToday() {
  const s = settings(), day = today();
  const types = store.get("dayType", {}), type = types[day] || "rest";
  const meals = store.get("meals", []).filter((m) => m.day === day);
  const t = Object.fromEntries(L.KEYS.map((k) => [k, meals.reduce((a, m) => a + m[k], 0)]));
  const target = type === "active" ? s.targetActive : s.targetRest;
  const pct = Math.min(100, (t.kcal / target) * 100), left = target - t.kcal;
  let h = `<div class="card"><div class="chips">
      <button data-type="rest" class="${type === "rest" ? "on" : ""}">Día tranquilo</button>
      <button data-type="active" class="${type === "active" ? "on" : ""}">Día activo</button></div>
    <div class="big">${r0(t.kcal)} <small>/ ${target} kcal</small></div>
    <div class="progress ${left < 0 ? "over" : ""}"><div style="width:${pct}%"></div></div>
    <p class="hint">${left >= 0 ? `Te quedan ${r0(left)} kcal` : `Te has pasado ${r0(-left)} kcal`}</p>
    <div class="macros"><div><b>${r0(t.protein)} g</b>proteína</div><div><b>${r0(t.fat)} g</b>grasa</div><div><b>${r0(t.carbs)} g</b>hidratos</div></div></div>
    <div class="card"><h2>Comidas de hoy</h2>`;
  h += meals.length ? meals.map((m) => `<div class="list-row"><div>${esc(m.time)} · ${esc(m.desc)}<br>
      <small>${fmt(m)} · ${esc(m.source)}</small></div><button data-delmeal="${m.id}">✕</button></div>`).join("")
    : `<p class="hint">Nada registrado todavía.</p>`;
  $("#tab-today").innerHTML = h + "</div>";
}

$("#tab-today").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.type) { const t = store.get("dayType", {}); t[today()] = b.dataset.type; store.set("dayType", t); renderToday(); }
  if (b.dataset.delmeal && confirm("¿Borrar esta comida?")) {
    store.set("meals", store.get("meals", []).filter((m) => String(m.id) !== b.dataset.delmeal)); renderToday();
  }
});

// ------------------------------------------------------------ RECETAS
$("#btn-rec-calc").addEventListener("click", (e) => busy(e.target, "Calculando…", async () => {
  const name = $("#rec-name").value.trim(), text = $("#rec-ingredients").value.trim();
  if (!name || !text) throw new Error("Pon nombre e ingredientes.");
  const res = await API.parseText(settings(), text, true);
  const items = (res.items || []).filter((i) => num(i.grams)).map((i) => ({ ...i, grams: num(i.grams) }));
  if (!items.length) throw new Error("No he entendido los ingredientes.");
  const { ok, missing } = await resolve(items);
  openResult({ mode: "recipe", name, desc: name, items: ok, missing, cooked: num($("#rec-cooked").value) });
  ["#rec-name", "#rec-ingredients", "#rec-cooked"].forEach((s) => ($(s).value = ""));
}));

function renderRecipes() {
  const recipes = store.get("recipes", {}), names = Object.keys(recipes).sort();
  $("#recipe-list").innerHTML = names.length ? names.map((n) => `<div class="list-row"><div>${esc(n)}<br>
      <small>Por 100 g: ${fmt(recipes[n])}</small></div><button data-delrec="${esc(n)}">✕</button></div>`).join("")
    : `<p class="hint">Aún no hay recetas. Créalas arriba o guarda un plato analizado.</p>`;
}

$("#recipe-list").addEventListener("click", (e) => {
  const n = e.target.closest("button")?.dataset.delrec;
  if (n && confirm(`¿Borrar la receta «${n}»?`)) { const r = store.get("recipes", {}); delete r[n]; store.set("recipes", r); renderRecipes(); }
});

// ------------------------------------------------------------ PESO Y CALIBRACIÓN
$("#btn-kg").addEventListener("click", () => {
  const kg = num($("#kg-input").value); if (!kg) return toast("Pon el peso en kg.");
  const w = store.get("weights", {}); w[today()] = kg; store.set("weights", w);
  $("#kg-input").value = ""; toast(`Peso ${kg.toFixed(1)} kg guardado`); renderWeight();
});

function renderWeight() {
  const w = store.get("weights", {}), days = Object.keys(w).sort();
  $("#weight-list").innerHTML = days.slice(-8).reverse().map((d) => `<div class="list-row"><span>${d}</span><b>${w[d].toFixed(1)} kg</b></div>`).join("");
  const since = new Date(Date.now() - 28 * 86400000).toLocaleDateString("sv-SE", { timeZone: "Europe/Madrid" });
  const daily = {};
  for (const m of store.get("meals", [])) if (m.day >= since) daily[m.day] = (daily[m.day] || 0) + m.kcal;
  const r = L.calibrate(daily, days.filter((d) => d >= since).map((d) => [d, w[d]]), today());
  const s = settings();
  $("#calib").innerHTML = !r.ok ? `<p class="hint">Aún no puedo calibrar: ${esc(r.reason)}</p>` :
    `<p>Periodo: ${r.days} días (${r.loggedDays} con comidas registradas)</p>
     <p>Media registrada: <b>${r0(r.meanKcal)} kcal/día</b></p>
     <p>Tendencia: <b>${r.slopeKgWeek >= 0 ? "+" : ""}${r.slopeKgWeek.toFixed(2)} kg/semana</b></p>
     <p>Gasto real estimado: <b>${r0(r.tdee)} kcal/día</b></p>
     <p>Para −${s.deficit} kcal/día: come de media <b>${r0(r.tdee - s.deficit)} kcal/día</b> (medidas con esta app).</p>
     ${r.coverage < 0.85 ? `<div class="warn">Faltan días por registrar: el resultado puede estar sesgado.</div>` : ""}`;
}

// ------------------------------------------------------------ AJUSTES Y COPIA
function renderSettings() {
  const s = settings();
  $("#set-gemini").value = s.geminiKey; $("#set-usda").value = s.usdaKey; $("#set-model").value = s.model;
  $("#set-active").value = s.targetActive; $("#set-rest").value = s.targetRest; $("#set-deficit").value = s.deficit;
}

$("#btn-save-settings").addEventListener("click", () => {
  store.set("settings", {
    geminiKey: $("#set-gemini").value.trim(), usdaKey: $("#set-usda").value.trim(),
    model: $("#set-model").value.trim() || DEFAULTS.model,
    targetActive: num($("#set-active").value) || DEFAULTS.targetActive,
    targetRest: num($("#set-rest").value) || DEFAULTS.targetRest,
    deficit: num($("#set-deficit").value) ?? DEFAULTS.deficit,
  });
  toast("Ajustes guardados");
});

$("#btn-export").addEventListener("click", () => {
  const data = Object.fromEntries(["meals", "recipes", "weights", "dayType", "foodCache"].map((k) => [k, store.get(k, null)]));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }));
  a.download = `nutriapp-${today()}.json`; a.click();
});

$("#import-input").addEventListener("change", async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (!confirm("Esto sustituye tus datos actuales por los del archivo. ¿Seguir?")) return;
    for (const [k, v] of Object.entries(data)) if (v !== null) store.set(k, v);
    toast("Datos importados"); show("today");
  } catch { toast("Archivo no válido"); }
  e.target.value = "";
});

// ------------------------------------------------------------ arranque
$("#hdr-day").textContent = new Date().toLocaleDateString("es-ES", { timeZone: "Europe/Madrid", weekday: "short", day: "numeric", month: "short" });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(console.error);
if (!settings().geminiKey || !settings().usdaKey) toast("Primero pon tus claves en Ajustes ⚙️", 5000);
renderAdd();
loadSharedPhoto().catch(console.error);
