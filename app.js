import * as cfg from './firebase-config.js';
import { RECIPES, SUBS, OFF_PLAN, SNACKS } from './recipes.js';
import { BUILDS } from './builds.js';
import { FOODS, GROUP_TAGS } from './foods.js';
const BUILD = Object.fromEntries(BUILDS.map((b) => [b.id, b]));

/* ------------------------------------------------------------------ *
 *  Prep Pal: a daily calorie target turned into breakfast, lunch and
 *  dinner. Portions are sized to fit, the rest of the day resizes
 *  around anything off-plan, and it nudges you towards variety.
 *
 *  Everything lives in ONE state object (S). It's saved on this phone
 *  straight away (localStorage). With a Firebase config it also syncs
 *  to prepPal/{uid} in Firestore, so it follows you between devices.
 *  With no config it runs on this phone only.
 * ------------------------------------------------------------------ */

const { firebaseConfig, FIREBASE_VERSION } = cfg;
const $app = document.getElementById('app');
const $tabbar = document.getElementById('tabbar');
const $sheet = document.getElementById('sheet');
const $toast = document.getElementById('toast');

const SLOTS = ['b', 'l', 'd'];
const SLOT = { b: 'Breakfast', l: 'Lunch', d: 'Dinner' };
const SPLIT = { b: 25, l: 35, d: 40 };
const AISLES = [['m', 'Meat and fish'], ['d', 'Dairy and eggs'], ['v', 'Fruit and veg'], ['b', 'Bread'], ['f', 'Freezer'], ['c', 'Cupboard']];

const ls = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
  del: (k) => { try { localStorage.removeItem(k); } catch {} },
};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => Math.round(n).toLocaleString('en-GB');
const cap = (s) => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
const rid = () => Math.random().toString(36).slice(2, 9);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const listNames = (a) => a.length <= 1 ? (a[0] || '') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/* ---------------- dates ---------------- */
const dkey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parseKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (k, n) => { const d = parseKey(k); d.setDate(d.getDate() + n); return dkey(d); };
const diffDays = (a, b) => Math.round((parseKey(a) - parseKey(b)) / 864e5);
const todayKey = () => dkey();
const dow = (k, len = 'short') => parseKey(k).toLocaleDateString('en-GB', { weekday: len });
const dnum = (k) => parseKey(k).getDate();
const longDate = (k) => parseKey(k).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

/* ---------------- state ---------------- */
function freshState() {
  return {
    v: 1, setup: false, updatedAt: 0,
    target: 2500, on: { b: true, l: true, d: true }, split: { ...SPLIT },
    regulars: [], dislikes: {}, blocked: {}, subs: {}, favs: {}, custom: {}, addins: {},
    days: {}, shop: {}, shopFor: '',
    help: { tour: false, hide: false, did: {} },
  };
}
function normalize(s) {
  const f = freshState();
  s = Object.assign(f, s || {});
  for (const k of ['on', 'split']) s[k] = Object.assign({}, f[k], s[k]);
  s.help = Object.assign({ tour: false, hide: false, did: {} }, s.help); s.help.did ||= {};
  // People who were already using the app before the guide existed don't need the tour
  if (s.setup && Object.keys(s.days).length && s.help.tour === false) s.help.tour = true;
  // Keep the last 90 days of history; older days aren't used for anything
  const cutoff = addDays(todayKey(), -90);
  for (const k of Object.keys(s.days)) if (k < cutoff) delete s.days[k];
  return s;
}

let S = null;            // the state
let store = null;        // local or firebase
let user = null;         // { uid, email, name } when signed in
let authScreen = null;   // { mode, error, busy } while signed out
let sync = 'local';      // local | synced | saving | offline | error
let gen = 0;             // bumped on every change: clears caches
const ui = { tab: ls.get('pp.tab') || 'today', off: 0, sheet: null, q: '', filter: 'all', range: Number(ls.get('pp.range')) || 3, setupStep: 1 };

function save(silent) {
  S.updatedAt = Date.now();
  gen++;
  store.save(S);
  if (!silent) render();
}
function day(k) {
  S.days[k] ||= { plan: {}, mult: {}, multUser: {}, eaten: {}, rep: {}, extras: [], skip: {}, combo: {}, comboUser: {} };
  const d = S.days[k];
  d.plan ||= {}; d.mult ||= {}; d.multUser ||= {}; d.eaten ||= {}; d.rep ||= {}; d.extras ||= []; d.skip ||= {}; d.combo ||= {}; d.comboUser ||= {};
  return d;
}
const peek = (k) => S.days[k] || null;

/* ---------------- recipes, with this person's swaps ---------------- */
let _em = null, _emGen = -1;
function baseRecipes() {
  const builds = BUILDS.map((b) => ({ id: b.id, s: b.slots[0], slots: b.slots, name: b.name, mins: b.mins, build: b.id, defaults: b.defaults }));
  return RECIPES.concat(builds, Object.values(S.custom || {}));
}
const fits = (r, s) => (r.slots || [r.s]).includes(s);

/* ---------------- build-your-own meals ---------------- */
let _bd = {}, _bdGen = -1;
/** A base with this person's own add-ins merged in and foods they don't like left out */
function buildDef(r) {
  if (_bdGen !== gen) { _bd = {}; _bdGen = gen; }
  const id = r.build; if (_bd[id]) return _bd[id];
  const b = BUILD[id]; if (!b) return null;
  const mine = S.addins?.[id] || [];
  const groups = b.groups.map((g) => ({ ...g, opts: g.opts.filter((o) => !S.dislikes[o.name.toLowerCase()]).concat(mine.filter((x) => x.g === g.id).map((x) => ({ ...x, mine: true }))) }));
  return (_bd[id] = { ...b, groups, opt: Object.fromEntries(groups.flatMap((g) => g.opts.map((o) => [o.id, { o, g }]))) });
}
function comboTot(def, combo) {
  const t = { kcal: 0, p: 0, c: 0, f: 0 };
  for (const [id, q] of Object.entries(combo || {})) { const x = def.opt[id]; if (!x || !q) continue; t.kcal += x.o.kcal * q; t.p += x.o.p * q; t.c += x.o.c * q; t.f += x.o.f * q; }
  return t;
}
const groupSteps = (g, c) => g.opts.reduce((a, o) => a + (c[o.id] || 0), 0);
/** Top a combo up (or trim it down) towards a calorie budget, favouring protein */
function fitCombo(def, start, budget, keep = []) {
  const c = {}; for (const [id, q] of Object.entries(start || {})) if (def.opt[id] && q > 0) c[id] = q;
  for (const g of def.groups) if (g.min && groupSteps(g, c) < g.min) { const o = g.opts.find((x) => c[x.id]) || g.opts[0]; if (o) c[o.id] = (c[o.id] || 0) + g.min - groupSteps(g, c); }
  const all = Object.values(def.opt); const tot = () => comboTot(def, c).kcal;
  for (let i = 0; i < 40; i++) {
    const gap = budget - tot(); if (gap <= 35) break;
    let best = null, bv = -1e9;
    for (const { o, g } of all) {
      const q = c[o.id] || 0;
      if (!g.top || o.kcal <= 0 || q >= o.max || o.kcal > gap + 60) continue;
      if (g.pick === 'one' && !q && groupSteps(g, c) > 0) continue;
      if (!q && g.opts.filter((x) => c[x.id]).length >= (g.mix || 2)) continue;
      // protein counts, but so does a balanced bowl: fill empty groups first, don't pile on one thing
      const v = (o.p / o.kcal) * 3 + (groupSteps(g, c) ? 0 : 1.2) + (q ? 0.4 : groupSteps(g, c) ? -1.6 : 0) - (q >= Math.ceil(o.max * 0.75) ? 1 : 0) - Math.abs(gap - o.kcal) / 400;
      if (v > bv) { bv = v; best = o; }
    }
    if (!best) break; c[best.id] = (c[best.id] || 0) + 1;
  }
  for (let i = 0; i < 60; i++) {
    const over = tot() - budget; if (over <= 40) break;
    let best = null;
    // trim things you didn't choose yourself first
    for (const protect of [true, false]) {
      let bv = 1e9;
      for (const { o, g } of all) {
        const q = c[o.id] || 0; if (!q || o.kcal <= 0) continue;
        if (protect && keep.includes(o.id)) continue;
        if (g.min && groupSteps(g, c) - 1 < g.min) continue;
        const v = (o.p / o.kcal) * 10;
        if (v < bv) { bv = v; best = o; }
      }
      if (best) break;
    }
    if (!best) break; if (!--c[best.id]) delete c[best.id];
  }
  return c;
}
let _fit = {}, _fitGen = -1;
function fitFor(r, budget) {
  if (_fitGen !== gen) { _fit = {}; _fitGen = gen; }
  const key = r.id + '|' + Math.round(budget / 10);
  return _fit[key] ||= fitCombo(buildDef(r), r.defaults, budget);
}
function comboItems(def, combo) {
  return Object.entries(combo || {}).filter(([id, q]) => def.opt[id] && q > 0).map(([id, q]) => ({ ...def.opt[id].o, q }));
}
function comboSummary(def, combo) {
  const items = comboItems(def, combo);
  return items.map((x) => x.name.replace(/ \(cooked\)$/, '') + (x.unit === 'g' || x.unit === 'ml' ? ' ' + qtyLabel(x.amt * x.q, x.unit, 1) : x.q > 1 ? ` ×${x.q}` : '')).join(' · ') || 'Nothing added yet';
}
function eff(r) {
  if (r.build) {
    const def = buildDef(r); if (!def) return { ...r, kcal: 0, p: 0, c: 0, f: 0, ing: [], excluded: true };
    const t = comboTot(def, fitCombo(def, r.defaults, comboTot(def, r.defaults).kcal));
    return { ...r, isBuild: true, kcal: Math.round(t.kcal), p: Math.round(t.p), c: Math.round(t.c), f: Math.round(t.f), ing: [], excluded: !!S.blocked[r.id] };
  }
  let kcal = r.kcal, p = r.p || 0, c = r.c || 0, f = r.f || 0, out = false;
  const ing = (r.ing || []).map(([q, u, nm, cat]) => {
    const key = r.id + '|' + nm; let choice = S.subs[key]; let auto = false;
    if (choice == null && S.dislikes[nm]) { if (SUBS[nm]) { choice = SUBS[nm][0][0]; auto = true; } else out = true; }
    const alt = choice && choice !== 'orig' && SUBS[nm] ? SUBS[nm].find((a) => a[0] === choice) : null;
    if (alt) { kcal += alt[1]; p += alt[2]; c += alt[3]; f += alt[4]; return { q, u, nm: alt[0], cat, orig: nm, swapped: true, auto }; }
    return { q, u, nm, cat, orig: nm, swapped: false };
  });
  return { ...r, kcal: Math.max(40, kcal), p: Math.max(0, p), c: Math.max(0, c), f: Math.max(0, f), ing, excluded: out || !!S.blocked[r.id] };
}
function effMap() {
  if (_em && _emGen === gen) return _em;
  _em = {}; for (const r of baseRecipes()) _em[r.id] = eff(r);
  _emGen = gen; return _em;
}
const R = (id) => effMap()[id];
const usable = (s) => Object.values(effMap()).filter((r) => fits(r, s) && !r.excluded);

/* ---------------- history and variety ---------------- */
let _hist = null, _histGen = -1;
function history() {   // recipe id → sorted list of day keys it was eaten
  if (_hist && _histGen === gen) return _hist;
  _hist = {};
  for (const [k, d] of Object.entries(S.days)) for (const s of SLOTS) if (d.eaten?.[s] && d.plan?.[s] && !d.rep?.[s]) (_hist[d.plan[s]] ||= []).push(k);
  for (const a of Object.values(_hist)) a.sort();
  _histGen = gen; return _hist;
}
/** How recently and how often a recipe was eaten, seen from day `k` (ignoring that day's own `slot`) */
function stats(id, k, slot) {
  let list = history()[id] || [];
  if (slot && peek(k)?.eaten?.[slot] && peek(k)?.plan?.[slot] === id) { let gone = false; list = list.filter((x) => { if (!gone && x === k) { gone = true; return false; } return true; }); }
  const before = list.filter((x) => x <= k);
  const last = before.length ? diffDays(k, before[before.length - 1]) : null;
  const n14 = before.filter((x) => diffDays(k, x) < 14).length;
  return { last, n14 };
}
function nudge(id, k, slot) {
  const { last, n14 } = stats(id, k, slot);
  if (n14 >= 3) return { tone: 'warn', text: `Had ${n14}× in 2 weeks · try something else?`, long: `You’ve had this ${n14} times in the last two weeks.` };
  if (last === 0) return { tone: 'warn', text: 'Already had today', long: 'You’ve already had this today.' };
  if (last === 1) return { tone: 'warn', text: 'Had yesterday', long: 'You had this yesterday.' };
  if (last == null) return { tone: 'new', text: 'New for you', long: 'You haven’t had this one yet.' };
  if (last >= 21) return { tone: 'back', text: `Not had in ${Math.floor(last / 7)} weeks`, long: `You haven’t had this for ${Math.floor(last / 7)} weeks. Good time to bring it back.` };
  return null;
}
function lastHad(id) {
  const { last, n14 } = stats(id, todayKey());
  if (last == null) return { t: 'Never had', cls: 'new' };
  if (n14 >= 3) return { t: `Had ${n14}× in 2 weeks`, cls: 'warn' };
  if (last === 0) return { t: 'Had today', cls: '' };
  if (last === 1) return { t: 'Last had yesterday', cls: '' };
  return { t: `Last had ${last} days ago`, cls: last >= 21 ? 'back' : '' };
}
/** How often a recipe is already planned within 3 days either side of `k` (not counting k/slot) */
function plannedNear(id, k, slot) {
  let n = 0;
  for (let i = -3; i <= 3; i++) {
    const kk = addDays(k, i); const d = peek(kk); if (!d) continue;
    for (const s of SLOTS) if (!(i === 0 && s === slot) && d.plan?.[s] === id && !d.rep?.[s]) n++;
  }
  return n;
}
function score(r, s, k) {
  const raw = r.isBuild ? 1 : baseBudget(s, k) / r.kcal;
  let v = raw < 0.55 || raw > 2.4 ? -4 : -Math.abs(Math.log(raw)) * 1.2;
  const { last, n14 } = stats(r.id, k, s);
  if (last != null && last <= 2) v -= 5;
  if (n14 >= 3) v -= 3; else if (n14 === 2) v -= 1;
  if (last == null || last >= 21) v += 0.8;
  v -= plannedNear(r.id, k, s) * (r.batch ? 0.6 : 2.5);
  if (S.favs[r.id]) v += 0.7;
  if (r.isBuild) v -= 0.6;   // a little less often than full recipes
  return v;
}
function pick(s, k, avoid = []) {
  const pool = usable(s).filter((r) => !avoid.includes(r.id));
  if (!pool.length) return usable(s)[0]?.id || null;
  let best = null, bv = -Infinity;
  for (const r of pool) { const v = score(r, s, k) + Math.random() * 1.3; if (v > bv) { bv = v; best = r.id; } }
  return best;
}
/** Make sure today and the next 6 days have a recipe for every meal being planned */
function ensurePlans() {
  let changed = false;
  for (let i = 0; i < 7; i++) {
    const k = addDays(todayKey(), i); const d = day(k);
    for (const s of SLOTS) {
      if (!S.on[s] || d.rep[s] || d.eaten[s]) continue;
      const cur = d.plan[s] && R(d.plan[s]);
      if (!cur || cur.excluded || !fits(cur, s)) { d.plan[s] = pick(s, k); delete d.mult[s]; delete d.multUser[s]; delete d.combo[s]; delete d.comboUser[s]; changed = true; gen++; }
    }
  }
  return changed;
}

/* ---------------- calories ---------------- */
function regK(k) { const d = peek(k); return S.regulars.filter((g) => !d?.skip?.[g.id]).reduce((a, g) => a + g.kcal, 0); }
function extrasK(k) { return (peek(k)?.extras || []).reduce((a, x) => a + x.kcal, 0); }
function splitOf(s) { return Number(S.split[s]) || SPLIT[s]; }
function baseBudget(s, k) { const tot = SLOTS.reduce((a, x) => a + splitOf(x), 0) || 100; return Math.round((S.target - regK(k)) * splitOf(s) / tot); }
function autoMult(r, budget) { return clamp(Math.round((budget / r.kcal) * 10) / 10, 0.5, 2.5); }
let _bc = {}, _bcGen = -1;
/** What each still-to-eat meal on day k can have: the target, minus everyday items, extras and
 *  anything already eaten or logged, shared out by the usual split. */
function budgets(k) {
  if (_bcGen !== gen) { _bc = {}; _bcGen = gen; }
  if (_bc[k]) return _bc[k];
  const d = peek(k) || { plan: {}, mult: {}, eaten: {}, rep: {} };
  const tot = SLOTS.reduce((a, x) => a + splitOf(x), 0) || 100;
  let used = regK(k) + extrasK(k); let off = 0; const open = [];
  for (const s of SLOTS) {
    if (!S.on[s]) { off += splitOf(s); continue; }
    if (d.rep?.[s]) used += d.rep[s].kcal;
    else if (d.eaten?.[s] && d.plan?.[s] && R(d.plan[s])) { const r = R(d.plan[s]); used += r.isBuild ? comboTot(buildDef(r), d.combo?.[s] || fitFor(r, baseBudget(s, k))).kcal : r.kcal * (d.mult?.[s] ?? autoMult(r, baseBudget(s, k))); }
    else open.push(s);
  }
  const avail = S.target * (tot - off) / tot - used;
  const wsum = open.reduce((a, s) => a + splitOf(s), 0) || 1;
  const B = { open };
  for (const s of SLOTS) B[s] = open.includes(s) ? Math.max(0, Math.round(avail * splitOf(s) / wsum)) : baseBudget(s, k);
  _bc[k] = B; return B;
}
function multFor(k, s) {
  const d = peek(k); const r = R(d?.plan?.[s]); if (!r || r.isBuild) return 1;
  return d.mult?.[s] ?? autoMult(r, budgets(k)[s]);
}
function mealInfo(k, s) {
  const d = peek(k); if (!d) return null;
  if (d.rep[s]) return { rep: d.rep[s], kcal: d.rep[s].kcal, p: 0, done: true };
  const r = R(d.plan[s]); if (!r) return null;
  if (r.isBuild) {
    const def = buildDef(r); const combo = d.combo?.[s] || fitFor(r, budgets(k)[s]); const t = comboTot(def, combo);
    return { r, m: 1, combo, def, build: true, user: !!d.comboUser?.[s], kcal: Math.round(t.kcal), p: Math.round(t.p), c: Math.round(t.c), f: Math.round(t.f), done: !!d.eaten[s] };
  }
  const m = multFor(k, s);
  return { r, m, kcal: Math.round(r.kcal * m), p: Math.round(r.p * m), c: Math.round(r.c * m), f: Math.round(r.f * m), done: !!d.eaten[s] };
}
function dayTotals(k) {
  const isPastOrToday = k <= todayKey();
  let planned = regK(k) + extrasK(k), eaten = extrasK(k) + (isPastOrToday ? regK(k) : 0), pPlan = 0, pEat = 0, open = 0;
  for (const s of SLOTS) {
    if (!S.on[s]) continue;
    const mi = mealInfo(k, s); if (!mi) continue;
    planned += mi.kcal; pPlan += mi.p;
    if (mi.done) { eaten += mi.kcal; pEat += mi.p; } else open++;
  }
  return { planned, eaten, pPlan, pEat, open };
}
function qtyLabel(q, unit, m) {
  let v = q * m;
  if (unit === 'g' || unit === 'ml') { v = Math.max(5, Math.round(v / 5) * 5); return v >= 1000 ? `${(v / 1000).toFixed(v % 1000 ? 2 : 0).replace(/\.?0+$/, '')}${unit === 'g' ? 'kg' : 'l'}` : v + unit; }
  if (unit === 'kg' || unit === 'l') return `${Math.round(v * 100) / 100}${unit}`;
  v = Math.round(v * 4) / 4;
  const whole = Math.floor(v), frac = v - whole;
  const fs = frac === 0.25 ? '¼' : frac === 0.5 ? '½' : frac === 0.75 ? '¾' : '';
  const s = `${whole || ''}${fs}` || '¼';
  return unit ? `${s} ${unit}` : s;
}
const multLabel = (m) => `${Math.round(m * 100) / 100}×`;

/* ---------------- actions ---------------- */
let toastTimer = null;
function toast(msg, ms = 2600) {
  $toast.textContent = msg; $toast.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $toast.classList.remove('show'), ms);
}
function checkComplete(k) {
  if (k !== todayKey()) return;
  const t = dayTotals(k);
  if (t.open === 0 && Math.abs(t.eaten - S.target) <= S.target * 0.1) toast('Day complete. Every meal done and you’re on target.', 3200);
}
function openMealsText(k, except) {
  return budgets(k).open.filter((s) => s !== except).map((s) => SLOT[s].toLowerCase());
}
const A = {
  tab(el) { if (el.dataset.tab === 'prep' && !S.help.did.shop) { did('shop'); save(true); } ui.tab = el.dataset.tab; ls.set('pp.tab', ui.tab); ui.sheet = null; render(); scrollTo(0, 0); },
  day(el) { ui.off = Number(el.dataset.off); render(); },
  goDay(el) { ui.off = Number(el.dataset.off); ui.tab = 'today'; ls.set('pp.tab', 'today'); render(); scrollTo(0, 0); },
  eat(el) {
    const { k, s } = el.dataset; const d = day(k); const m = multFor(k, s);
    d.eaten[s] = !d.eaten[s];
    const before = mealInfo(k, s);
    if (d.eaten[s]) { d.mult[s] = m; if (before?.build) d.combo[s] = before.combo; } else { if (!d.multUser[s]) delete d.mult[s]; if (!d.comboUser[s]) delete d.combo[s]; }
    gen++; const mi = mealInfo(k, s);
    if (ui.sheet?.type === 'recipe' || ui.sheet?.type === 'build') ui.sheet = null;
    save();
    if (d.eaten[s]) { toast(`${SLOT[s]} logged · ${fmt(mi.kcal)} kcal`); checkComplete(k); }
  },
  open(el) {
    const r = R(el.dataset.rid);
    if (r?.isBuild) { const k = el.dataset.k || null; ui.sheet = { type: 'build', rid: r.id, k, s: el.dataset.s || null, addOff: ui.off, combo: k ? null : fitFor(r, baseBudget(r.s, todayKey())) }; return render(); }
    ui.sheet = { type: 'recipe', rid: el.dataset.rid, k: el.dataset.k || null, s: el.dataset.s || null, m: 1, addOff: ui.off }; render();
  },
  change(el) { ui.sheet = { type: 'change', k: el.dataset.k, s: el.dataset.s, custom: 500, more: 6 }; render(); },
  closeSaving() { ui.sheet.saving = false; render(); },
  closeSheet() { if (ui.sheet?.type === 'tour') return A.tourDone(); ui.sheet = null; render(); },
  portion(el) {
    const sh = ui.sheet; const step = Number(el.dataset.step);
    if (sh.k && sh.s) { const d = day(sh.k); d.mult[sh.s] = clamp(Math.round((multFor(sh.k, sh.s) + step) * 4) / 4, 0.25, 4); d.multUser[sh.s] = true; save(); }
    else { sh.m = clamp(Math.round((sh.m + step) * 4) / 4, 0.25, 4); render(); }
  },
  portionAuto() { const sh = ui.sheet; const d = day(sh.k); delete d.mult[sh.s]; delete d.multUser[sh.s]; save(); },
  logOff(el) {
    const { k, s } = ui.sheet; const name = el.dataset.name; const kcal = Number(el.dataset.kcal);
    did('change'); const d = day(k); d.rep[s] = { name, kcal }; delete d.eaten[s]; delete d.mult[s]; delete d.multUser[s];
    ui.sheet = null; save();
    const others = openMealsText(k);
    toast(others.length ? `${cap(listNames(others))} resized to keep you on ${fmt(S.target)}` : `${name} logged`);
    checkComplete(k);
  },
  logCustom() {
    const name = ($sheet.querySelector('#offName')?.value || '').trim() || 'Something else';
    const kcal = Number($sheet.querySelector('#offKcal')?.value);
    if (!(kcal >= 0)) return toast('Pop in roughly how many calories');
    A.logOff({ dataset: { name, kcal } });
  },
  undoRep(el) { const { k, s } = el.dataset; delete day(k).rep[s]; save(); },
  pickRecipe(el) {
    did('change'); const { k, s } = ui.sheet; const d = day(k);
    d.plan[s] = el.dataset.rid; delete d.mult[s]; delete d.multUser[s]; delete d.eaten[s]; delete d.rep[s]; delete d.combo[s]; delete d.comboUser[s];
    gen++; const r = R(el.dataset.rid);
    if (r.isBuild) { ui.sheet = { type: 'build', rid: r.id, k, s }; save(); toast('Pre-filled to fit. Change anything you like'); return; }
    ui.sheet = null; save(); toast(`Swapped in ${r.name}`);
  },
  moreOptions() { ui.sheet.more += 6; render(); },
  bPick(el) {
    const sh = ui.sheet; const { def, combo } = builderState(sh); const c = { ...combo }; const x = def.opt[el.dataset.o]; if (!x) return;
    const { o, g } = x; const q = c[o.id] || 0;
    if (g.pick === 'one') {
      if (q) { if (g.min) return toast(`Pick a different ${g.name.toLowerCase()} to swap it`); delete c[o.id]; }
      else { const was = groupSteps(g, c); for (const y of g.opts) delete c[y.id]; c[o.id] = Math.min(o.max, Math.max(1, was, g.min || 0)); }
    } else if (q) delete c[o.id]; else c[o.id] = 1;
    if (c[o.id]) keepIt(sh, o.id);
    setCombo(sh, c);
  },
  bQty(el) {
    const sh = ui.sheet; const { def, combo } = builderState(sh); const c = { ...combo }; const x = def.opt[el.dataset.o]; if (!x) return;
    const { o, g } = x; const step = Number(el.dataset.step); const q = (c[o.id] || 0) + step;
    if (q > o.max) return toast(`That’s the most for ${o.name.toLowerCase()}`);
    if (step < 0 && g.min && groupSteps(g, c) - 1 < g.min) return toast(`Needs at least ${g.min} of ${g.name.toLowerCase()}`);
    if (q <= 0) delete c[o.id]; else c[o.id] = q;
    if (step > 0) keepIt(sh, o.id);
    setCombo(sh, c);
  },
  bTop() {
    const sh = ui.sheet; const { def, combo, target } = builderState(sh);
    const before = comboTot(def, combo).kcal; const c = fitCombo(def, combo, target, sh.keep || []); const after = comboTot(def, c).kcal;
    setCombo(sh, c);
    toast(Math.round(after) === Math.round(before) ? 'Already about right for this meal' : `${after > before ? 'Topped up' : 'Trimmed'} to ${fmt(after)} kcal`);
  },
  bScratch() { setCombo(ui.sheet, {}); toast('Cleared. Tap anything to add it'); },
  bReset() {
    const sh = ui.sheet;
    if (sh.k && sh.s) { const d = day(sh.k); delete d.combo[sh.s]; delete d.comboUser[sh.s]; save(); }
    else { sh.combo = fitFor(R(sh.rid), builderState(sh).target); sh.edited = false; render(); }
    toast('Back to the suggested combo');
  },
  bSaveOpen() { ui.sheet.saving = true; render(); $sheet.querySelector('#usualName')?.focus(); },
  bSave() {
    const sh = ui.sheet; const { r, def, combo } = builderState(sh);
    const name = ($sheet.querySelector('#usualName')?.value || '').trim();
    if (!name) return toast('Give it a name, like “My usual granola”');
    if (!Object.keys(combo).length) return toast('Add something first');
    const slot = sh.s || r.s; const id = 'u-' + rid();
    S.custom[id] = { id, s: slot, slots: [slot], name, build: def.id, defaults: { ...combo }, mins: def.mins, mine: true };
    if (sh.k && sh.s) { const d = day(sh.k); d.plan[sh.s] = id; d.combo[sh.s] = { ...combo }; d.comboUser[sh.s] = true; }
    sh.rid = id; sh.saving = false; save(); toast(`Saved. Find it in Recipes under Yours`);
  },
  bOwnOpen(el) { ui.sheet.addG = el.dataset.g; render(); $sheet.querySelector('#ownName')?.focus(); },
  bOwn() {
    const sh = ui.sheet; const { def, combo } = builderState(sh); const fd = sh.food;
    const id = 'my-' + rid(); let item;
    if (fd) {
      const amt = Number($sheet.querySelector('#ownAmt')?.value) || fd.portion;
      if (!(amt > 0)) return toast('How much would you have?');
      const k = (x) => Math.round((x * amt / 100) * 10) / 10;
      item = { id, g: sh.addG, name: fd.name, amt, unit: fd.unit, kcal: Math.round(fd.kcal * amt / 100), p: k(fd.p), c: k(fd.c), f: k(fd.f), cat: fd.cat, max: 4 };
    } else {
      const name = ($sheet.querySelector('#ownName')?.value || '').trim(); const kcal = Number($sheet.querySelector('#ownKcal')?.value);
      const p = Number($sheet.querySelector('#ownP')?.value) || 0;
      if (!name) return toast('What’s it called?');
      if (!(kcal >= 0) || $sheet.querySelector('#ownKcal')?.value === '') return toast('Pick a food from the list, or pop in roughly how many calories');
      item = { id, g: sh.addG, name, amt: 1, unit: 'portion', kcal, p, c: 0, f: 0, cat: 'c', max: 4 };
    }
    const name = item.name; sh.food = null; sh.manual = false; keepIt(sh, id);
    (S.addins[def.id] ||= []).push(item);
    gen++; sh.addG = null;
    const c = { ...combo }; const grp = buildDef(R(sh.rid)).groups.find((x) => x.opts.some((y) => y.id === id));
    if (grp?.pick === 'one') for (const y of grp.opts) delete c[y.id];
    c[id] = 1; setCombo(sh, c); toast(`${name} added. It’ll be there next time too`);
  },
  bDelOwn(el) {
    const sh = ui.sheet; const { def, combo } = builderState(sh); const id = el.dataset.o;
    S.addins[def.id] = (S.addins[def.id] || []).filter((x) => x.id !== id);
    const c = { ...combo }; delete c[id]; gen++; setCombo(sh, c);
  },
  bCancelOwn() { ui.sheet.addG = null; ui.sheet.food = null; ui.sheet.manual = false; render(); },
  bOwnOpen2(el) { const sh = ui.sheet; sh.addG = el.dataset.g; sh.food = null; sh.manual = false; render(); $sheet.querySelector('#ownName')?.focus(); },
  fPick(el) {
    const sh = ui.sheet; const list = el.dataset.src === 'web' ? (webCache[sh.webQ] || []) : FOODS.map(foodObj);
    const fd = el.dataset.src === 'web' ? list[Number(el.dataset.i)] : foodObj(FOODS[Number(el.dataset.i)]);
    if (!fd) return;
    sh.food = { ...fd }; const inp = $sheet.querySelector('#ownName'); if (inp) { inp.value = fd.name; inp.blur(); }
    paintOwn();
  },
  fAmt(el) { const a = $sheet.querySelector('#ownAmt'); if (a) { a.value = el.dataset.amt; paintOwnNumbers(); } },
  fClear() { const sh = ui.sheet; sh.food = null; const inp = $sheet.querySelector('#ownName'); if (inp) { inp.value = ''; inp.focus(); } paintOwn(); },
  fManual() { const sh = ui.sheet; sh.manual = true; sh.food = null; paintOwn(); $sheet.querySelector('#ownKcal')?.focus(); },
  async fWeb() {
    const sh = ui.sheet; const q = ($sheet.querySelector('#ownName')?.value || '').trim();
    if (q.length < 2) return toast('Type a bit more first');
    sh.webQ = q; sh.webState = 'loading'; paintOwn();
    const res = webCache[q] || await searchOnline(q);
    if (ui.sheet !== sh) return;
    if (res) webCache[q] = res;
    sh.webState = res ? (res.length ? 'done' : 'none') : 'error'; paintOwn();
  },
  bSlot(el) { ui.sheet.slot = el.dataset.s; render(); },
  fav(el) { const id = el.dataset.rid; S.favs[id] = !S.favs[id]; if (!S.favs[id]) delete S.favs[id]; save(); },
  block(el) {
    const id = el.dataset.rid; S.blocked[id] = true; ui.sheet = null;
    ensurePlans(); save();
    toast(`Got it. We won’t suggest ${R(id).name.toLowerCase()} again`);
  },
  unblock(el) { delete S.blocked[el.dataset.rid]; save(); },
  ingOpen(el) { ui.sheet = { ...ui.sheet, type: 'ing', back: { ...ui.sheet }, ing: el.dataset.ing }; render(); },
  ingBack() { ui.sheet = ui.sheet.back; render(); },
  ingPick(el) {
    did('taste'); const sh = ui.sheet; const key = sh.rid + '|' + sh.ing; S.subs[key] = el.dataset.alt;
    ui.sheet = sh.back; save();
    if (el.dataset.alt !== 'orig') toast(`Using ${el.dataset.alt} instead`);
  },
  dislike(el) {
    did('taste'); const nm = el.dataset.ing; S.dislikes[nm] = !S.dislikes[nm]; if (!S.dislikes[nm]) delete S.dislikes[nm];
    for (const k of Object.keys(S.subs)) if (k.endsWith('|' + nm)) delete S.subs[k];
    gen++; ensurePlans(); save();
    if (S.dislikes[nm]) toast(SUBS[nm] ? `Noted. ${cap(SUBS[nm][0][0])} will be used instead` : 'Noted. Recipes that need it won’t be suggested');
  },
  openDislikes() { ui.sheet = { type: 'dislikes' }; render(); },
  addToPlan(el) {
    const sh = ui.sheet; const r = R(sh.rid); const k = addDays(todayKey(), sh.addOff || 0); const d = day(k);
    const slot = sh.slot && fits(r, sh.slot) ? sh.slot : r.s;
    if (!S.on[slot]) S.on[slot] = true;
    d.plan[slot] = r.id; delete d.mult[slot]; delete d.multUser[slot]; delete d.eaten[slot]; delete d.rep[slot]; delete d.combo[slot]; delete d.comboUser[slot];
    if (r.isBuild && sh.edited) { d.combo[slot] = sh.combo; d.comboUser[slot] = true; }
    ui.sheet = null; ui.tab = 'today'; ui.off = sh.addOff || 0; save(); scrollTo(0, 0);
    toast(`Added to ${sh.addOff ? dow(k, 'long') + '’s' : 'today’s'} ${SLOT[slot].toLowerCase()}`);
  },
  addOff(el) { ui.sheet.addOff = Number(el.dataset.off); render(); },
  extra(el) { ui.sheet = { type: 'extra', mode: el.dataset.mode || 'extra', k: addDays(todayKey(), ui.off) }; render(); },
  addExtra(el) {
    const sh = ui.sheet; const name = el.dataset.name; const kcal = Number(el.dataset.kcal);
    if (sh.mode === 'regular') { S.regulars.push({ id: rid(), name, kcal }); ui.sheet = null; save(); toast(`${name} added to every day`); return; }
    day(sh.k).extras.push({ id: rid(), name, kcal }); ui.sheet = null; save();
    const others = openMealsText(sh.k); toast(others.length ? `${name} logged · ${listNames(others)} resized` : `${name} logged`);
  },
  addExtraCustom() {
    const name = ($sheet.querySelector('#exName')?.value || '').trim();
    const kcal = Number($sheet.querySelector('#exKcal')?.value);
    if (!name) return toast('Give it a name');
    if (!(kcal >= 0)) return toast('Pop in roughly how many calories');
    A.addExtra({ dataset: { name, kcal } });
  },
  delExtra(el) { const d = day(el.dataset.k); d.extras = d.extras.filter((x) => x.id !== el.dataset.id); save(); },
  skipReg(el) { const d = day(el.dataset.k); d.skip[el.dataset.id] = !d.skip[el.dataset.id]; if (!d.skip[el.dataset.id]) delete d.skip[el.dataset.id]; save(); },
  delReg(el) { S.regulars = S.regulars.filter((g) => g.id !== el.dataset.id); save(); },
  target(el) { setTarget(S.target + Number(el.dataset.step)); },
  preset(el) { setTarget(Number(el.dataset.t)); },
  meal(el) {
    const s = el.dataset.s; const on = { ...S.on, [s]: !S.on[s] };
    if (!on.b && !on.l && !on.d) return toast('Plan at least one meal');
    S.on = on; gen++; ensurePlans(); save();
  },
  filter(el) { ui.filter = el.dataset.f; render(); },
  range(el) { ui.range = Number(el.dataset.n); ls.set('pp.range', ui.range); render(); },
  shop(el) { const key = el.dataset.key; S.shop[key] = !S.shop[key]; if (!S.shop[key]) delete S.shop[key]; save(); },
  clearShop() { S.shop = {}; save(); },
  async shareShop() {
    const text = shoppingText();
    try {
      if (navigator.share) await navigator.share({ title: 'Prep Pal shopping list', text });
      else { await navigator.clipboard.writeText(text); toast('Shopping list copied'); }
    } catch { /* cancelled */ }
  },
  newRecipe() { ui.sheet = { type: 'newRecipe', s: 'd' }; render(); },
  newSlot(el) { readNewRecipe(); ui.sheet.s = el.dataset.s; render(); },
  saveRecipe() {
    const f = readNewRecipe();
    if (!f.name) return toast('Give the recipe a name');
    if (!(f.kcal > 0)) return toast('Add the calories for one portion');
    const id = 'u-' + rid();
    const ing = f.ingText.split('\n').map((x) => x.trim()).filter(Boolean).map(parseIng);
    const steps = f.stepText.split('\n').map((x) => x.replace(/^\d+[.)]\s*/, '').trim()).filter(Boolean);
    S.custom[id] = { id, s: ui.sheet.s, name: f.name, kcal: f.kcal, p: f.p || 0, c: f.c || 0, f: f.f || 0, mins: f.mins || 20, batch: f.batch, ing, steps, mine: true };
    ui.sheet = { type: 'recipe', rid: id, k: null, s: null, m: 1, addOff: 0 };
    save(); toast('Recipe added');
  },
  delRecipe(el) {
    const id = el.dataset.rid; delete S.custom[id]; delete S.favs[id];
    for (const d of Object.values(S.days)) for (const s of SLOTS) if (d.plan?.[s] === id && !d.eaten?.[s]) delete d.plan[s];
    ui.sheet = null; gen++; ensurePlans(); save(); toast('Recipe deleted');
  },
  setupNext() {
    if (ui.setupStep === 1) { ui.setupStep = 2; render(); return; }
    S.setup = true; ui.setupStep = 1; gen++; ensurePlans();
    if (!S.help.tour) ui.sheet = { type: 'tour', i: 0 };
    save();
  },
  setupBack() { ui.setupStep = 1; render(); },
  tour() { ui.sheet = { type: 'tour', i: 0 }; render(); },
  tourStep(el) { ui.sheet.i = Number(el.dataset.i); render(); },
  tourDone() { S.help.tour = true; ui.sheet = null; ui.tab = 'today'; ui.off = 0; save(); scrollTo(0, 0); },
  help() { ui.sheet = { type: 'help' }; render(); },
  install() { ui.sheet = { type: 'install' }; render(); },
  installed() { did('install'); ui.sheet = null; save(); },
  hideGuide() { S.help.hide = true; save(); toast('Guide hidden. Find it again under Me → Help and tips'); },
  showGuide() { S.help.hide = false; ui.sheet = null; ui.tab = 'today'; ui.off = 0; save(); scrollTo(0, 0); },
  guideGo(el) {
    const g = el.dataset.g; const k = todayKey();
    if (g === 'eat' || g === 'change') { ui.tab = 'today'; ui.off = 0; render(); document.querySelector('.meal')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); toast(g === 'eat' ? 'Tap “Mark eaten” on a meal once you’ve had it' : 'Tap “Change” on a meal to log something else or swap it'); return; }
    if (g === 'regular') { ui.sheet = { type: 'extra', mode: 'regular', k }; return render(); }
    if (g === 'taste') { ui.sheet = { type: 'dislikes' }; return render(); }
    if (g === 'shop') { did('shop'); ui.tab = 'prep'; ls.set('pp.tab', 'prep'); save(); scrollTo(0, 0); return; }
    if (g === 'install') return A.install();
  },
  splitInfo() { ui.sheet = { type: 'split' }; render(); },
  export() {
    const blob = new Blob([JSON.stringify(S, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `prep-pal-backup-${todayKey()}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  },
  import() { document.getElementById('importFile').click(); },
  reset() { ui.sheet = { type: 'confirmReset' }; render(); },
  doReset() { const keep = { setup: false }; S = normalize(keep); ui.sheet = null; ui.tab = 'today'; save(); },
  signOut() { store.signOut?.(); },
  google: () => authDo(() => store.google()),
  authMode(el) { authScreen = { mode: el.dataset.mode, error: '' }; render(); },
  emailAuth() {
    const e = document.getElementById('authEmail').value.trim(); const p = document.getElementById('authPass').value;
    if (!e || !p) { authScreen.error = 'Enter your email and a password.'; return render(); }
    authDo(() => authScreen.mode === 'create' ? store.signUp(e, p) : store.signIn(e, p));
  },
  async resetPass() {
    const e = document.getElementById('authEmail').value.trim();
    if (!e) { authScreen.error = 'Type your email first, then tap this again.'; return render(); }
    try { await store.reset(e); authScreen.error = ''; toast('Password reset email sent'); } catch (err) { authScreen.error = authMsg(err); render(); }
  },
};
function did(what) { if (!S.help.did[what]) { S.help.did[what] = true; gen++; } }
const isInstalled = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function guideSteps() {
  const any = (fn) => Object.values(S.days).some(fn);
  return [
    { g: 'target', t: 'Set your daily calories', sub: 'Done. Change it any time under Me.', done: true },
    { g: 'eat', t: 'Tick off a meal', sub: 'Tap “Mark eaten” once you’ve had it', done: any((d) => SLOTS.some((s) => d.eaten?.[s])) },
    { g: 'regular', t: 'Add something you have every day', sub: 'Like a morning latte. It’s logged for you', done: S.regulars.length > 0 },
    { g: 'change', t: 'Change a meal', sub: 'Log what you really had, or pick another recipe', done: !!S.help.did.change || any((d) => SLOTS.some((s) => d.rep?.[s])) },
    { g: 'taste', t: 'Tell it what you don’t like', sub: 'It swaps those foods out for you', done: !!S.help.did.taste || Object.keys(S.dislikes).length > 0 || Object.keys(S.blocked).length > 0 },
    { g: 'shop', t: 'Look at your shopping list', sub: 'In Prep, for the next few days', done: !!S.help.did.shop },
    { g: 'install', t: 'Add it to your home screen', sub: 'So it opens like an app, even with no signal', done: !!S.help.did.install || isInstalled() },
  ];
}
function guideCard() {
  if (S.help.hide) return '';
  const steps = guideSteps(); const n = steps.filter((x) => x.done).length;
  if (n === steps.length) return `<div class="guide done"><div class="row"><b>You’re all set</b><button class="link" data-a="hideGuide">Hide</button></div><p class="muted">You’ve tried everything. Help and tips are always under Me.</p></div>`;
  const next = steps.find((x) => !x.done);
  return `<section class="guide">
    <div class="row"><span class="cap blue">GETTING STARTED · ${n} OF ${steps.length}</span><button class="link" data-a="hideGuide">Hide</button></div>
    <div class="gbar"><i style="width:${Math.round(n / steps.length * 100)}%"></i></div>
    <div class="glist">${steps.map((x) => `<button class="gstep${x.done ? ' done' : ''}${x === next ? ' next' : ''}" ${x.done ? 'disabled' : `data-a="guideGo" data-g="${x.g}"`}><span class="gdot">${x.done ? I.check : ''}</span><span class="grow"><b>${esc(x.t)}</b>${x === next ? `<small>${esc(x.sub)}</small>` : ''}</span>${x.done ? '' : I.chev}</button>`).join('')}</div>
  </section>`;
}
function builderState(sh) {
  const r = R(sh.rid); const def = buildDef(r);
  if (sh.k && sh.s) { const mi = mealInfo(sh.k, sh.s); return { r, def, combo: mi?.combo || {}, target: budgets(sh.k)[sh.s], planned: true, mi }; }
  const slot = sh.slot && fits(r, sh.slot) ? sh.slot : r.s;
  return { r, def, combo: sh.combo || {}, target: baseBudget(slot, todayKey()), planned: false, slot };
}
function setCombo(sh, c) {
  if (sh.k && sh.s) { const d = day(sh.k); d.combo[sh.s] = c; d.comboUser[sh.s] = true; did('change'); save(); }
  else { sh.combo = c; sh.edited = true; render(); }
}
function keepIt(sh, id) { sh.keep ||= []; if (!sh.keep.includes(id)) sh.keep.push(id); }

/* ---------------- food search for "Add your own" ---------------- */
const foodObj = (f, i) => ({ name: f[0], kcal: f[1], p: f[2], c: f[3], f: f[4], portion: f[5], unit: f[6], label: f[7], tags: f[8].split(' '), alias: f[9] || '',
  cat: /meat|fish/.test(f[8]) ? 'm' : /dairy|cheese/.test(f[8]) ? 'd' : /fruit|veg/.test(f[8]) ? 'v' : /bread/.test(f[8]) ? 'b' : 'c' });
function searchFoods(q, gid) {
  const tags = GROUP_TAGS[gid] || [];
  const words = q.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const out = [];
  FOODS.forEach((f, i) => {
    const name = f[0].toLowerCase(); const hay = name + ' ' + (f[9] || '').toLowerCase();
    let sc = 0;
    if (!words.length) { if (!tags.some((t) => f[8].split(' ').includes(t))) return; sc = 1; }
    else {
      if (!words.every((w) => hay.includes(w))) return;
      sc = name.startsWith(words.join(' ')) ? 4 : hay.split(/[\s,()]+/).some((w) => w.startsWith(words[0])) ? 2.5 : 1;
    }
    if (tags.some((t) => f[8].split(' ').includes(t))) sc += 0.6;
    out.push({ i, sc });
  });
  return out.sort((a, b) => b.sc - a.sc).slice(0, words.length ? 8 : 10).map((x) => x.i);
}
const webCache = {};
async function searchOnline(q) {
  const enc = encodeURIComponent(q); const fields = 'product_name,brands,nutriments,serving_quantity,serving_size';
  const urls = [
    `https://search.openfoodfacts.org/search?q=${enc}&page_size=15&langs=en&fields=${fields}`,
    `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${enc}&search_simple=1&action=process&json=1&page_size=15&fields=${fields}`,
  ];
  for (const u of urls) {
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 9000);
      const r = await fetch(u, { signal: ctl.signal }); clearTimeout(t);
      if (!r.ok) continue;
      const j = await r.json();
      const seen = new Set();
      const list = (j.hits || j.products || []).map(webFood).filter((x) => { if (!x) return false; const k = x.name.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 8);
      return list;
    } catch { /* try the next one */ }
  }
  return null;
}
function webFood(p) {
  const pick = (v) => typeof v === 'string' ? v : Array.isArray(v) ? v[0] : v && typeof v === 'object' ? (v.en || v.main || Object.values(v)[0]) : '';
  const name = String(pick(p.product_name) || '').trim(); if (!name) return null;
  const n = p.nutriments || {};
  const kcal = Number(n['energy-kcal_100g'] ?? (n.energy_100g ? n.energy_100g / 4.184 : NaN));
  if (!(kcal > 0)) return null;
  const brand = String(pick(p.brands) || '').split(',')[0].trim();
  const sq = Number(p.serving_quantity);
  return { name: brand && !name.toLowerCase().includes(brand.toLowerCase()) ? `${name} (${brand})` : name, kcal: Math.round(kcal), p: +(n.proteins_100g || 0), c: +(n.carbohydrates_100g || 0), f: +(n.fat_100g || 0),
    portion: sq > 0 && sq < 1000 ? Math.round(sq) : 30, unit: 'g', label: p.serving_size ? String(p.serving_size) : (sq > 0 ? `${Math.round(sq)}g serving` : 'a typical portion'), cat: 'c', web: true };
}
function suggHTML(sh) {
  const q = ($sheet.querySelector('#ownName')?.value || '').trim();
  if (sh.food || sh.manual) return '';
  const local = searchFoods(q, sh.addG).map((i) => { const f = foodObj(FOODS[i]); return `<button class="sugg" data-a="fPick" data-i="${i}"><b>${esc(f.name)}</b><small>${esc(f.label)} · ${Math.round(f.kcal * f.portion / 100)} kcal</small></button>`; }).join('');
  let web = '';
  if (sh.webQ && sh.webQ === q) {
    if (sh.webState === 'loading') web = '<p class="hint pad">Searching the online food database…</p>';
    else if (sh.webState === 'error') web = '<p class="hint pad">Couldn’t reach the online food database. Check your signal, or type the calories in yourself.</p>';
    else if (sh.webState === 'none') web = '<p class="hint pad">Nothing found online either. Try another word, or type the calories in yourself.</p>';
    else web = `<div class="sugg-h">FROM THE ONLINE FOOD DATABASE</div>` + (webCache[q] || []).map((f, i) => `<button class="sugg" data-a="fPick" data-src="web" data-i="${i}"><b>${esc(f.name)}</b><small>${esc(f.label)} · ${Math.round(f.kcal * f.portion / 100)} kcal</small></button>`).join('');
  }
  return `${q ? '' : '<div class="sugg-h">POPULAR FOR THIS</div>'}${local || (q ? '<p class="hint pad">Not in the built-in list.</p>' : '')}${web}
    <div class="sugg-foot">${q.length >= 2 && !(sh.webQ === q && sh.webState) ? `<button class="link" data-a="fWeb">Search online for “${esc(q)}”</button>` : ''}<button class="link" data-a="fManual">Type the calories myself</button></div>`;
}
function pickHTML(sh) {
  const fd = sh.food;
  if (sh.manual) return `<div class="row gap"><input id="ownKcal" type="number" inputmode="numeric" placeholder="kcal"><input id="ownP" type="number" inputmode="numeric" placeholder="protein g"></div><small class="muted">Calories and protein for the amount you’d usually add.</small>`;
  if (!fd) return '';
  const st = builderState(sh); const { def, combo, target } = st;
  const left = Math.round(target - comboTot(def, combo).kcal);
  // if the meal's already full: how much room "Top me up" could make by trimming what you didn't pick yourself
  const floor = comboTot(def, fitCombo(def, combo, 0, sh.keep || [])).kcal;
  const room = Math.round(target - floor);
  const amtFor = (k) => fd.kcal > 0 ? Math.floor((k / fd.kcal) * 100 / 5) * 5 : 0;
  const fitNow = amtFor(left), fitRoom = Math.min(amtFor(room), fd.portion * 4);
  const fitAmt = left > 0 ? fitNow : fitRoom;
  const u = fd.unit;
  const mealName = SLOT[st.planned ? sh.s : st.slot].toLowerCase();
  return `<div class="picked">
    <div class="row"><b>${esc(fd.name)}</b><button class="link" data-a="fClear">Change</button></div>
    <small class="muted">A typical portion is ${esc(fd.label)} (${fd.portion}${u}), ${Math.round(fd.kcal * fd.portion / 100)} kcal. ${fd.kcal} kcal per 100${u}.${fd.web ? ' From the online food database.' : ''}</small>
    <div class="fit ${fitAmt <= 0 ? 'warn' : (left > 30 ? fitNow : fitRoom) < fd.portion ? 'tight' : ''}">${left > 30
      ? (fitNow >= fd.portion
        ? `You’ve ${left} kcal left in this ${mealName}, so a usual portion (${fd.portion}${u}) fits easily. The most you could have without going over is about <b>${fitNow}${u}</b>.`
        : `You’ve ${left} kcal left in this ${mealName}, so you can have about <b>${fitNow}${u}</b>, a bit less than a usual portion.`)
      : fitRoom >= fd.portion
        ? `Your ${mealName} is already full, but a usual portion (${fd.portion}${u}) fits. Add it, then tap <b>Top me up</b> and it’ll trim the other bits to make room. The most that could fit is about <b>${fitRoom}${u}</b>.`
        : fitRoom > 0
          ? `Your ${mealName} is already full. Even with the other bits trimmed there’s only room for about <b>${fitRoom}${u}</b>, a bit less than usual.`
        : `There isn’t room for this in your ${mealName} without going over, even with the other bits trimmed.`}</div>
    <div class="row gap amt"><label class="grow"><span>How much?</span><span class="amtin"><input id="ownAmt" type="number" inputmode="decimal" value="${fitAmt > 0 && fitAmt < fd.portion ? fitAmt : fd.portion}"><em>${u}</em></span></label><span class="amtk" id="ownAmtK"></span></div>
    <div class="chips">
      <button class="pchip" data-a="fAmt" data-amt="${fd.portion}">Usual: ${fd.portion}${u}</button>
      ${fitAmt > 0 && fitAmt !== fd.portion ? `<button class="pchip" data-a="fAmt" data-amt="${fitAmt}">What fits: ${fitAmt}${u}</button>` : ''}
    </div>
  </div>`;
}
function paintOwn() {
  const sh = ui.sheet; if (!sh) return;
  const s1 = $sheet.querySelector('#ownSugg'); const s2 = $sheet.querySelector('#ownPick');
  if (s1) s1.innerHTML = suggHTML(sh);
  if (s2) s2.innerHTML = pickHTML(sh);
  paintOwnNumbers();
}
function paintOwnNumbers() {
  const sh = ui.sheet; const fd = sh?.food; const out = $sheet.querySelector('#ownAmtK'); if (!fd || !out) return;
  const amt = Number($sheet.querySelector('#ownAmt')?.value) || 0;
  out.textContent = `= ${Math.round(fd.kcal * amt / 100)} kcal · ${Math.round(fd.p * amt / 10) / 10}g protein`;
}
function setTarget(t) {
  S.target = clamp(Math.round(t / 10) * 10, 1000, 6000);
  for (let i = 0; i < 7; i++) { const d = peek(addDays(todayKey(), i)); if (d) for (const s of SLOTS) if (!d.eaten[s] && !d.multUser[s]) delete d.mult[s]; }
  save();
}
function readNewRecipe() {
  const v = (id) => $sheet.querySelector('#' + id)?.value ?? '';
  const n = (id) => Number(v(id)) || 0;
  const f = { name: v('nrName').trim(), kcal: n('nrKcal'), p: n('nrP'), c: n('nrC'), f: n('nrF'), mins: n('nrMins'), batch: !!$sheet.querySelector('#nrBatch')?.checked, ingText: v('nrIng'), stepText: v('nrSteps') };
  ui.sheet.form = f; return f;
}
function parseIng(line) {
  const m = line.match(/^\s*(\d+(?:[.,]\d+)?|½|¼|¾)\s*(g|kg|ml|l|tsp|tbsp)?\b\s*(.+)$/i);
  if (!m) return [1, '', line, 'c'];
  const q = { '½': 0.5, '¼': 0.25, '¾': 0.75 }[m[1]] ?? Number(m[1].replace(',', '.'));
  const name = m[3].replace(/^of\s+/i, '').trim();
  const lc = name.toLowerCase();
  const cat = /chicken|beef|pork|lamb|turkey|mince|steak|bacon|sausage|ham|salmon|cod|fish|prawn|tuna/.test(lc) ? 'm'
    : /milk|yogurt|yoghurt|cheese|cheddar|feta|egg|butter|cream/.test(lc) ? 'd'
      : /bread|wrap|tortilla|pitta|bagel|roll|bun|muffin/.test(lc) ? 'b'
        : /onion|pepper|carrot|potato|tomato|spinach|broccoli|lettuce|cucumber|courgette|berries|banana|apple|lemon|lime|avocado|garlic|mushroom|beans? \(green\)|green beans|pak choi/.test(lc) ? 'v' : 'c';
  return [q, (m[2] || '').toLowerCase(), name, cat];
}

/* ---------------- shopping ---------------- */
function shoppingFor(n) {
  const agg = {}; const batch = {};
  for (let i = 0; i < n; i++) {
    const k = addDays(todayKey(), i); const d = peek(k); if (!d) continue;
    for (const s of SLOTS) {
      if (!S.on[s] || d.eaten[s] || d.rep[s]) continue;
      const mi = mealInfo(k, s); if (!mi?.r) continue;
      if (mi.r.batch) { const b = (batch[mi.r.id] ||= { r: mi.r, n: 0, days: [] }); b.n++; b.days.push(i === 0 ? 'Today' : dow(k)); }
      if (mi.build) { for (const x of comboItems(mi.def, mi.combo)) { if (!x.kcal || ['spray', 'pinch', 'portion'].includes(x.unit)) continue; const nm = x.name.replace(/ \(cooked\)$/, '').toLowerCase(); const key = nm + '|' + x.unit; const a = (agg[key] ||= { key, nm, u: x.unit, cat: x.cat || 'c', q: 0 }); a.q += x.amt * x.q; } continue; }
      for (const ig of mi.r.ing) { const key = ig.nm + '|' + ig.u; const a = (agg[key] ||= { key, nm: ig.nm, u: ig.u, cat: ig.cat || 'c', q: 0 }); a.q += ig.q * mi.m; }
    }
  }
  return { items: Object.values(agg), batch: Object.values(batch).filter((b) => b.n >= 2) };
}
function shoppingText() {
  const { items } = shoppingFor(ui.range);
  return AISLES.map(([c, name]) => {
    const list = items.filter((a) => a.cat === c && !S.shop[a.key]).sort((a, b) => a.nm.localeCompare(b.nm));
    return list.length ? `${name}\n` + list.map((a) => `- ${cap(a.nm)} (${qtyLabel(a.q, a.u, 1)})`).join('\n') : '';
  }).filter(Boolean).join('\n\n');
}

/* ---------------- icons ---------------- */
const I = {
  logo: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-4-6.93"/><path d="M8.5 12l2.5 2.5L20 5.5"/></svg>',
  today: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4M9 15l2 2 4-4"/></svg>',
  prep: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="4.5" width="14" height="16.5" rx="2.5"/><path d="M9 3h6v3H9zM8.5 11h7M8.5 15h5"/></svg>',
  book: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5C6.5 4.5 9.5 4.5 12 6c2.5-1.5 5.5-1.5 8-.5v13c-2.5-1-5.5-1-8 .5-2.5-1.5-5.5-1.5-8-.5z"/><path d="M12 6v13"/></svg>',
  me: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c1.2-3.6 4-5.5 7.5-5.5s6.3 1.9 7.5 5.5"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  circle: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/></svg>',
  swap: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h13l-3.5-3.5"/><path d="M20 16H7l3.5 3.5"/></svg>',
  flame: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2.5 1.5-4 2.5-5 0 2 1 3 2 3 0-3-1.5-5.5.5-8z"/></svg>',
  clock: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  minus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg>',
  x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  star: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/></svg>',
  search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4-4"/></svg>',
  repeat: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 0 1 13.7-5.6L20 8.5"/><path d="M20 4v4.5h-4.5"/><path d="M20 12a8 8 0 0 1-13.7 5.6L4 15.5"/><path d="M4 20v-4.5h4.5"/></svg>',
  sliders: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg>',
  shield: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M8.5 12l2.5 2.5 4.5-5"/></svg>',
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  thumb: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 14V4M7 14l3.5 6c1.5 0 2.5-1 2.5-2.5V15h5.2a2 2 0 0 0 2-2.3l-1.2-6.5A2 2 0 0 0 17 4.5H7"/></svg>',
  chev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
  help: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01"/></svg>',
  share: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4M8 8l4-4 4 4"/><path d="M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/></svg>',
};
const chip = (n) => n ? `<span class="nudge ${n.tone}">${esc(n.text)}</span>` : '';

/* ---------------- views ---------------- */
function header() {
  const label = { local: 'On this phone', synced: 'Synced', saving: 'Saving…', offline: 'Offline · saved here', error: 'Not syncing' }[sync] || '';
  return `<header class="top">
    <div class="brand"><span class="logo">${I.logo}</span><b>PREP PAL</b></div>
    <div class="row"><span class="sync ${sync}">${esc(label)}</span><button class="iconbtn helpbtn" data-a="help" aria-label="Help">${I.help}</button></div>
  </header>`;
}

function viewToday() {
  const k = addDays(todayKey(), ui.off); const d = day(k); const isToday = ui.off === 0;
  const t = dayTotals(k); const B = budgets(k);
  const C = 2 * Math.PI * 54;
  const eF = clamp(t.eaten / S.target, 0, 1), pF = clamp(t.planned / S.target, 0, 1);
  const left = S.target - t.eaten;
  const chips = Array.from({ length: 7 }, (_, i) => {
    const kk = addDays(todayKey(), i);
    return `<button class="daychip${i === ui.off ? ' on' : ''}" data-a="day" data-off="${i}" aria-label="${esc(longDate(kk))}"><span>${esc(dow(kk).toUpperCase())}</span><b>${dnum(kk)}</b></button>`;
  }).join('');
  const title = isToday ? 'Today' : ui.off === 1 ? 'Tomorrow' : esc(dow(k, 'long') + ' ' + dnum(k));
  const anyRep = SLOTS.some((s) => S.on[s] && d.rep[s]);
  const openNames = B.open.map((s) => SLOT[s].toLowerCase());
  const rebalanced = B.open.length && (extrasK(k) > 0 || anyRep);
  const complete = t.open === 0 && SLOTS.some((s) => S.on[s]) && Math.abs(t.eaten - S.target) <= S.target * 0.1;

  const meals = SLOTS.filter((s) => S.on[s]).map((s) => {
    const mi = mealInfo(k, s);
    if (!mi) return `<div class="meal"><div class="slot">${SLOT[s].toUpperCase()}</div><p class="muted">No recipes fit your preferences for this meal. Add one of your own in Recipes.</p></div>`;
    if (mi.rep) return `<div class="meal done">
      <div class="row"><span class="slot">${SLOT[s].toUpperCase()}</span><span class="pill grey">Off plan</span></div>
      <div class="name">${esc(mi.rep.name)}</div>
      <div class="meta">${fmt(mi.kcal)} kcal logged · the rest of the day has been resized</div>
      <button class="btn outline small" data-a="undoRep" data-k="${k}" data-s="${s}">Undo, back to the plan</button>
    </div>`;
    const n = nudge(mi.r.id, k, s);
    if (mi.build) return `<div class="meal${mi.done ? ' done' : ''}">
      <button class="meal-main" data-a="open" data-rid="${mi.r.id}" data-k="${k}" data-s="${s}">
        <div class="row"><span class="slot">${SLOT[s].toUpperCase()}</span><span class="pill build">Build your own</span></div>
        <div class="name">${esc(mi.r.name)}</div>
        <div class="combo">${esc(comboSummary(mi.def, mi.combo))}</div>
        <div class="meta"><span>${I.flame}${fmt(mi.kcal)} kcal</span><span>${mi.p}g protein</span><span>${I.clock}${mi.r.mins} min</span></div>
        ${mi.done ? '' : chip(n)}
      </button>
      <div class="actions">
        <button class="btn ${mi.done ? 'primary' : 'tonal'} grow" data-a="eat" data-k="${k}" data-s="${s}">${mi.done ? I.check + 'Eaten' : I.circle + 'Mark eaten'}</button>
        ${mi.done ? '' : `<button class="btn outline" data-a="open" data-rid="${mi.r.id}" data-k="${k}" data-s="${s}">${I.sliders}Build</button><button class="btn outline icon" data-a="change" data-k="${k}" data-s="${s}" aria-label="Change">${I.swap}</button>`}
      </div>
    </div>`;
    return `<div class="meal${mi.done ? ' done' : ''}">
      <button class="meal-main" data-a="open" data-rid="${mi.r.id}" data-k="${k}" data-s="${s}">
        <div class="row"><span class="slot">${SLOT[s].toUpperCase()}</span>${mi.m !== 1 ? `<span class="pill">${multLabel(mi.m)} portion</span>` : ''}</div>
        <div class="name">${esc(mi.r.name)}</div>
        <div class="meta"><span>${I.flame}${fmt(mi.kcal)} kcal</span><span>${mi.p}g protein</span><span>${I.clock}${mi.r.mins} min</span></div>
        ${mi.done ? '' : chip(n)}
      </button>
      <div class="actions">
        <button class="btn ${mi.done ? 'primary' : 'tonal'} grow" data-a="eat" data-k="${k}" data-s="${s}">${mi.done ? I.check + 'Eaten' : I.circle + (isToday ? 'Mark eaten' : 'Mark eaten')}</button>
        ${mi.done ? '' : `<button class="btn outline" data-a="change" data-k="${k}" data-s="${s}">${I.swap}Change</button>`}
      </div>
    </div>`;
  }).join('');
  const free = SLOTS.filter((s) => !S.on[s]).map((s) => `<div class="free"><div><div class="slot muted">${SLOT[s].toUpperCase()}</div><div>Not planned · ${fmt(baseBudget(s, k))} kcal yours to use</div></div><button class="btn soft small" data-a="extra" data-mode="extra">Log it</button></div>`).join('');

  const regs = S.regulars.map((g) => {
    const skipped = !!d.skip[g.id];
    return `<div class="li${skipped ? ' skipped' : ''}"><span class="ico">${I.repeat}</span><div class="grow"><b>${esc(g.name)}</b><small>${skipped ? (isToday ? 'Skipped today' : 'Skipped this day') : isToday ? 'Every day · logged for you' : 'Every day'}</small></div><span class="kc">${g.kcal} kcal</span><button class="btn soft tiny" data-a="skipReg" data-k="${k}" data-id="${g.id}">${skipped ? 'Undo' : isToday ? 'Not today' : 'Skip'}</button></div>`;
  }).join('');
  const extras = d.extras.map((x) => `<div class="li"><div class="grow"><b>${esc(x.name)}</b></div><span class="kc">${x.kcal} kcal</span><button class="iconbtn" data-a="delExtra" data-k="${k}" data-id="${x.id}" aria-label="Remove ${esc(x.name)}">${I.x}</button></div>`).join('');

  return `<div class="view">
    <div class="titlebar"><h1>${title}</h1>${isToday ? `<span class="muted">${esc(longDate(k))}</span>` : ''}</div>
    <div class="days" role="tablist">${chips}</div>
    <section class="hero">
      <div class="ring">
        <svg viewBox="0 0 124 124" aria-hidden="true"><circle cx="62" cy="62" r="54" class="track"/><circle cx="62" cy="62" r="54" class="plan" style="stroke-dasharray:${(pF * C).toFixed(1)} ${C.toFixed(1)}"/><circle cx="62" cy="62" r="54" class="eat${t.eaten > S.target * 1.1 ? ' over' : ''}" style="stroke-dasharray:${(eF * C).toFixed(1)} ${C.toFixed(1)}"/></svg>
        <div class="ring-in"><b>${fmt(t.eaten)}</b><small>of ${fmt(S.target)} kcal</small></div>
      </div>
      <div class="hero-side">
        <div><span class="cap">${left >= 0 ? (isToday ? 'LEFT TODAY' : 'LEFT THIS DAY') : 'OVER'}</span><b class="big">${fmt(Math.abs(left))} kcal</b></div>
        <div class="pbar"><div class="row"><span>Protein</span><span>${t.pEat} of ${t.pPlan}g</span></div><i><em style="width:${t.pPlan ? Math.round(t.pEat / t.pPlan * 100) : 0}%"></em></i></div>
        <small>Plan comes to ${fmt(t.planned)} kcal</small>
      </div>
    </section>
    ${isToday ? guideCard() : ''}
    ${complete ? `<div class="banner good">${I.shield}<div><b>Day complete</b><span>Every meal done and you’re on target.</span></div></div>` : ''}
    ${rebalanced ? `<div class="banner info">${I.sliders}<span>${esc(cap(listNames(openNames)))} ${openNames.length === 1 ? 'has' : 'have'} been resized around what you’ve had, so you still land on ${fmt(S.target)}.</span></div>` : ''}
    <section>
      <div class="sec"><h2>THE PLAN</h2><span>${fmt(t.planned)} kcal planned</span></div>
      ${meals}${free}
    </section>
    <section>
      <div class="sec"><h2>EXTRAS</h2></div>
      <div class="card list">${regs}${extras}
        <button class="addrow" data-a="extra" data-mode="extra">${I.plus}Log a snack or drink</button>
      </div>
      ${!S.regulars.length && isToday ? '<p class="hint">Have the same thing every day, like a morning latte? Add it under Me → Every day and it’s logged for you.</p>' : ''}
    </section>
  </div>`;
}

function viewPrep() {
  const { items, batch } = shoppingFor(ui.range);
  let total = 0, got = 0;
  const groups = AISLES.map(([c, name]) => {
    const list = items.filter((a) => a.cat === c).sort((a, b) => a.nm.localeCompare(b.nm));
    if (!list.length) return '';
    return `<div class="card list"><div class="aisle">${name}</div>${list.map((a) => {
      const on = !!S.shop[a.key]; total++; if (on) got++;
      return `<button class="tick${on ? ' on' : ''}" data-a="shop" data-key="${esc(a.key)}"><span class="box">${I.check}</span><span class="grow">${esc(cap(a.nm))}</span><span class="kc">${esc(qtyLabel(a.q, a.u, 1))}</span></button>`;
    }).join('')}</div>`;
  }).join('');
  const week = Array.from({ length: 7 }, (_, i) => {
    const k = addDays(todayKey(), i); const t = dayTotals(k);
    const names = SLOTS.filter((s) => S.on[s]).map((s) => { const mi = mealInfo(k, s); return mi?.rep ? mi.rep.name : mi?.r ? mi.r.name.split(' with ')[0].split(',')[0] : '–'; });
    return `<button class="weekrow" data-a="goDay" data-off="${i}"><div class="wd"><small>${esc(dow(k).toUpperCase())}</small><b>${dnum(k)}</b></div><div class="grow ell">${esc(names.join(' · '))}</div><span class="kc">${fmt(t.planned)}</span></button>`;
  }).join('');
  return `<div class="view">
    <div class="titlebar"><h1>Prep</h1><span class="muted">Cook ahead, shop once.</span></div>
    <div class="seg">${[[3, 'Next 3 days'], [7, 'Full week']].map(([n, l]) => `<button class="${ui.range === n ? 'on' : ''}" data-a="range" data-n="${n}">${l}</button>`).join('')}</div>
    ${batch.length ? `<section class="hero col"><span class="cap">BATCH COOK</span>${batch.map((b) => `<button class="batchrow" data-a="open" data-rid="${b.r.id}"><div class="grow"><b>${esc(b.r.name)}</b><small>${esc(b.days.join(', '))}</small></div><span class="count">${plural(b.n, 'portion')}</span></button>`).join('')}<small>Cook these in one go and box them up.</small></section>` : ''}
    <section>
      <div class="sec"><h2>SHOPPING LIST</h2><span>${got} of ${total} got</span></div>
      ${groups || '<p class="hint">Nothing to buy: everything in this range is already eaten or logged.</p>'}
      ${total ? `<div class="row gap"><button class="btn outline grow" data-a="shareShop">${I.share}Share list</button>${got ? '<button class="btn soft" data-a="clearShop">Clear ticks</button>' : ''}</div>` : ''}
    </section>
    <section>
      <div class="sec"><h2>THE WEEK</h2><span>kcal</span></div>
      <div class="card list">${week}</div>
    </section>
  </div>`;
}

function libraryList() {
  const q = ui.q.trim().toLowerCase();
  const all = Object.values(effMap());
  const hidden = all.filter((r) => r.excluded).length;
  const list = all.filter((r) => !r.excluded)
    .filter((r) => ui.filter === 'all' || (ui.filter === 'fav' ? S.favs[r.id] : ui.filter === 'mine' ? r.mine : ui.filter === 'build' ? r.isBuild : fits(r, ui.filter)))
    .filter((r) => !q || r.name.toLowerCase().includes(q) || r.ing.some((i) => i.nm.toLowerCase().includes(q)))
    .sort((a, b) => SLOTS.indexOf(a.s) - SLOTS.indexOf(b.s) || a.name.localeCompare(b.name));
  const cards = list.map((r) => {
    const lh = lastHad(r.id);
    return `<div class="rcard"><button class="rmain" data-a="open" data-rid="${r.id}">
      <span class="slot">${(r.slots || [r.s]).map((x) => SLOT[x].toUpperCase()).join(' · ')}${r.isBuild ? ' · BUILD YOUR OWN' : ''}${r.mine ? ' · YOURS' : ''}</span><b>${esc(r.name)}</b>
      <small>${r.isBuild ? `Pick what goes in · sized to fit · ${r.mins} min` : `${fmt(r.kcal)} kcal · ${r.p}g protein · ${r.mins} min${r.batch ? ' · Batch' : ''}`}</small>
      <small class="last ${lh.cls}">${esc(lh.t)}</small></button>
      <button class="star${S.favs[r.id] ? ' on' : ''}" data-a="fav" data-rid="${r.id}" aria-label="${S.favs[r.id] ? 'Remove from saved' : 'Save'}">${I.star}</button></div>`;
  }).join('');
  return (cards || '<p class="hint">Nothing matches. Try another word, or add your own recipe.</p>')
    + (hidden ? `<p class="hint">${plural(hidden, 'recipe')} hidden by your food preferences. Change them under Me.</p>` : '');
}
function viewRecipes() {
  const n = Object.values(effMap()).filter((r) => !r.excluded).length;
  return `<div class="view">
    <div class="titlebar"><h1>Recipes</h1><span class="muted">${n} that suit you</span></div>
    <label class="search">${I.search}<span class="sr">Search recipes</span><input id="q" type="search" placeholder="Search chicken, oats, curry…" value="${esc(ui.q)}" autocomplete="off"></label>
    <div class="filters">${[['all', 'All'], ['build', 'Build your own'], ['b', 'Breakfast'], ['l', 'Lunch'], ['d', 'Dinner'], ['fav', 'Saved'], ['mine', 'Yours']].map(([f, l]) => `<button class="${ui.filter === f ? 'on' : ''}" data-a="filter" data-f="${f}">${l}</button>`).join('')}</div>
    <div id="lib" class="stack">${libraryList()}</div>
    <button class="fab" data-a="newRecipe">${I.plus}Add a recipe</button>
  </div>`;
}

function viewMe() {
  const days7 = Array.from({ length: 7 }, (_, i) => addDays(todayKey(), i - 6));
  const vals = days7.map((k) => dayTotals(k).eaten);
  const maxV = Math.max(S.target * 1.2, ...vals);
  const onT = vals.slice(0, 6).filter((v) => Math.abs(v - S.target) <= S.target * 0.1).length;
  const tracked = vals.slice(0, 6).filter((v) => v > 0).length;
  const bars = days7.map((k, i) => {
    const v = vals[i]; const ok = v && Math.abs(v - S.target) <= S.target * 0.1;
    return `<div class="bar"><i class="${i === 6 ? 'now' : ok ? 'ok' : v ? 'off' : 'none'}" style="height:${Math.max(4, Math.round(v / maxV * 110))}px" title="${fmt(v)} kcal"></i><small>${i === 6 ? 'TODAY' : esc(dow(k).toUpperCase())}</small></div>`;
  }).join('');
  const dislikes = Object.keys(S.dislikes).filter((x) => S.dislikes[x]);
  const blocked = Object.keys(S.blocked).filter((x) => S.blocked[x] && R(x));
  return `<div class="view">
    <div class="titlebar"><h1>Me</h1></div>
    <section class="card pad">
      <span class="cap blue">DAILY CALORIES</span>
      <div class="stepper big"><button class="sq" data-a="target" data-step="-50" aria-label="50 fewer">${I.minus}</button><div><b>${fmt(S.target)}</b><small>kcal a day</small></div><button class="sq" data-a="target" data-step="50" aria-label="50 more">${I.plus}</button></div>
      <hr><span class="cap blue">MEALS TO PLAN</span>
      ${SLOTS.map((s) => `<button class="toggle${S.on[s] ? ' on' : ''}" data-a="meal" data-s="${s}" aria-pressed="${S.on[s]}"><span class="box">${I.check}</span><span class="grow">${SLOT[s]}</span><span class="kc">${fmt(baseBudget(s, todayKey()))} kcal</span></button>`).join('')}
      <button class="link" data-a="splitInfo">Change how the day is split</button>
    </section>
    <section class="card pad">
      <span class="cap blue">EVERY DAY</span>
      <p class="muted">Things you have daily. They’re logged for you each morning and your meals are sized around them.</p>
      ${S.regulars.map((g) => `<div class="li tint"><span class="grow"><b>${esc(g.name)}</b></span><span class="kc">${g.kcal} kcal</span><button class="iconbtn" data-a="delReg" data-id="${g.id}" aria-label="Remove ${esc(g.name)}">${I.x}</button></div>`).join('')}
      <button class="btn dashed" data-a="extra" data-mode="regular">${I.plus}Add an everyday item</button>
    </section>
    <section class="card pad">
      <span class="cap blue">FOOD PREFERENCES</span>
      <p class="muted">Foods you don’t like are swapped out of recipes where there’s a good alternative. Otherwise those recipes aren’t suggested. You can also tap any ingredient in a recipe to swap it.</p>
      <div class="chips">${dislikes.map((nm) => `<button class="xchip" data-a="dislike" data-ing="${esc(nm)}" aria-label="Remove ${esc(nm)}">${esc(niceIng(nm))}${I.x}</button>`).join('')}<button class="chip-add" data-a="openDislikes">+ Add a food</button></div>
      ${blocked.length ? `<hr><small class="muted b">Recipes you’ve said aren’t for you</small>${blocked.map((id) => `<div class="li"><span class="grow">${esc(R(id).name)}</span><button class="btn soft tiny" data-a="unblock" data-rid="${id}">Show again</button></div>`).join('')}` : ''}
    </section>
    <section class="card pad">
      <div class="row"><span class="cap blue">LAST 7 DAYS</span><small class="muted b">${tracked ? `${onT} of ${tracked} days on target` : 'Tick off meals to see this fill up'}</small></div>
      <div class="chart"><div class="target" style="bottom:${Math.round(S.target / maxV * 110) + 22}px"></div>${bars}</div>
      <small class="muted">Dashed line is your target. Navy bars landed within 10% of it.</small>
    </section>
    <section class="card list">
      ${user ? `<div class="li"><div class="grow"><b>Signed in</b><small>${esc(user.email || '')} · syncs across your devices</small></div><button class="btn soft tiny" data-a="signOut">Sign out</button></div>` : `<div class="li"><div class="grow"><b>Saved on this phone</b><small>Set up Firebase (see SETUP.md) to sync between devices</small></div></div>`}
      <button class="li" data-a="help"><span class="ico">${I.help}</span><span class="grow"><b>Help and tips</b><small>How Prep Pal works, and the quick tour</small></span>${I.chev}</button>
      <button class="li" data-a="export"><span class="grow"><b>Back up my data</b><small>Download a file you can restore from</small></span></button>
      <button class="li" data-a="import"><span class="grow"><b>Restore from a backup</b></span></button>
      <button class="li danger" data-a="reset"><span class="grow"><b>Start again</b><small>Clears your plans, history and settings</small></span></button>
      <p class="hint pad">Calories are per-portion estimates. Check packet labels when it matters.</p>
    </section>
    <input type="file" id="importFile" accept="application/json,.json" hidden>
  </div>`;
}
const niceIng = (n) => cap(n.replace(/^(5% |0% |reduced-fat |light |tin of |cooked |lean )/, ''));

/* ---------------- sheets ---------------- */
function sheetRecipe(sh) {
  const r = R(sh.rid); if (!r) return '';
  const planned = !!(sh.k && sh.s);
  const m = planned ? multFor(sh.k, sh.s) : sh.m;
  const d = planned ? peek(sh.k) : null; const eaten = planned && d?.eaten?.[sh.s];
  const n = planned ? nudge(r.id, sh.k, sh.s) : null;
  const B = planned ? budgets(sh.k)[sh.s] : null;
  const chips = [`${fmt(r.kcal * m)} kcal`, `${Math.round(r.p * m)}g protein`, `${Math.round(r.c * m)}g carbs`, `${Math.round(r.f * m)}g fat`, `${r.mins} min`].concat(r.batch ? ['Batch-cook friendly'] : []);
  const where = planned ? ` · ${sh.k === todayKey() ? 'TODAY' : esc(dow(sh.k, 'long').toUpperCase())}` : '';
  const addDaysChips = Array.from({ length: 7 }, (_, i) => { const kk = addDays(todayKey(), i); return `<button class="daychip sm${(sh.addOff || 0) === i ? ' on' : ''}" data-a="addOff" data-off="${i}"><span>${esc(dow(kk).toUpperCase())}</span><b>${dnum(kk)}</b></button>`; }).join('');
  return `<div class="sh-head"><span class="slot">${SLOT[r.s].toUpperCase()}${where}</span><h2>${esc(r.name)}</h2></div>
    <div class="chips">${chips.map((c) => `<span class="tag">${esc(c)}</span>`).join('')}</div>
    ${n && !eaten ? `<div class="banner ${n.tone}"><span class="grow">${esc(n.long)}</span>${n.tone === 'warn' ? `<button class="btn white tiny" data-a="change" data-k="${sh.k}" data-s="${sh.s}">Change</button>` : ''}</div>` : ''}
    <div class="card portion"><div class="grow"><b>Portion</b><small>${planned ? (d?.multUser?.[sh.s] ? `Set by you · <button class="link inline" data-a="portionAuto">fit to my day</button>` : `Sized to fit ${fmt(B)} kcal`) : `1× is ${fmt(r.kcal)} kcal`}</small></div>
      <div class="stepper"><button class="sq sm" data-a="portion" data-step="-0.25" aria-label="Smaller portion">${I.minus}</button><b>${multLabel(m)}</b><button class="sq sm" data-a="portion" data-step="0.25" aria-label="Bigger portion">${I.plus}</button></div></div>
    <div class="sec"><h2>INGREDIENTS</h2></div>
    <p class="hint tight">Tap an ingredient to swap it for something else.</p>
    <div class="card list">${r.ing.map((ig) => `<button class="ingrow${ig.swapped ? ' swapped' : ''}" data-a="ingOpen" data-ing="${esc(ig.orig)}"><span class="q">${esc(qtyLabel(ig.q, ig.u, m))}</span><span class="grow">${esc(cap(ig.nm))}${ig.swapped ? `<small>Instead of ${esc(ig.orig)}${ig.auto ? ' · you don’t like it' : ''}</small>` : ''}</span>${SUBS[ig.orig] ? I.swap : ''}</button>`).join('') || '<p class="hint pad">No ingredients listed.</p>'}</div>
    ${r.steps?.length ? `<div class="sec"><h2>METHOD</h2></div><ol class="steps">${r.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>` : ''}
    <div class="row between wrap">
      <a class="link" href="https://www.bbcgoodfood.com/search?q=${encodeURIComponent(r.name)}" target="_blank" rel="noopener">Find similar on BBC Good Food</a>
      ${r.mine ? `<button class="btn soft tiny danger" data-a="delRecipe" data-rid="${r.id}">Delete recipe</button>` : `<button class="btn soft tiny warn" data-a="block" data-rid="${r.id}">${I.thumb}Not for me</button>`}
    </div>
    ${planned ? '' : `<div class="sec"><h2>ADD TO A DAY</h2></div><div class="days">${addDaysChips}</div>`}
    <div class="sh-actions">
      ${planned
        ? `<button class="btn primary grow" data-a="eat" data-k="${sh.k}" data-s="${sh.s}">${eaten ? 'Eaten · tap to undo' : 'Mark as eaten'}</button>`
        : `<button class="btn primary grow" data-a="addToPlan">Use for ${(sh.addOff || 0) === 0 ? 'today' : esc(dow(addDays(todayKey(), sh.addOff), 'long'))}’s ${SLOT[r.s].toLowerCase()}</button>`}
      <button class="sq round${S.favs[r.id] ? ' faved' : ''}" data-a="fav" data-rid="${r.id}" aria-label="${S.favs[r.id] ? 'Remove from saved' : 'Save recipe'}">${I.star}</button>
    </div>`;
}
function sheetChange(sh) {
  const { k, s } = sh; const B = budgets(k)[s]; const cur = peek(k)?.plan?.[s];
  const others = openMealsText(k, s);
  const opts = usable(s).filter((r) => r.id !== cur && !r.isBuild).map((r) => ({ r, v: score(r, s, k) })).sort((a, b) => b.v - a.v);
  const builds = usable(s).filter((r) => r.isBuild && r.id !== cur);
  return `<div class="sh-head"><h2>Change ${SLOT[s].toLowerCase()}</h2></div>
    <span class="cap blue">HAD SOMETHING ELSE?</span>
    <div class="grid2">${(OFF_PLAN[s] || []).map(([name, kcal]) => `<button class="tile" data-a="logOff" data-name="${esc(name)}" data-kcal="${kcal}"><b>${esc(name)}</b><small>${fmt(kcal)} kcal</small></button>`).join('')}</div>
    <div class="card form-row"><input id="offName" placeholder="What did you have?" maxlength="40"><input id="offKcal" type="number" inputmode="numeric" placeholder="kcal" min="0" max="5000"><button class="btn primary small" data-a="logCustom">Log</button></div>
    <p class="hint tight">${others.length ? `Logging it resizes ${listNames(others)} so the day still adds up.` : 'Logging it updates what’s left for the day.'}</p>
    <hr>
    ${builds.length ? `<span class="cap blue">BUILD YOUR OWN</span>
    <p class="hint tight">Pick a base. It comes pre-filled to fit ${fmt(B)} kcal, then you swap and add what you like.</p>
    <div class="grid2">${builds.map((r) => `<button class="tile" data-a="pickRecipe" data-rid="${r.id}"><b>${esc(r.name)}</b><small>${r.mine ? 'Your usual' : 'Build your own'}</small></button>`).join('')}</div>
    <hr>` : ''}
    <span class="cap blue">OR SWAP THE RECIPE</span>
    <p class="hint tight">Each one is sized to fit ${fmt(B)} kcal. Fresh ideas first.</p>
    <div class="stack">${opts.slice(0, sh.more).map(({ r }) => {
      const m = autoMult(r, B); const n = nudge(r.id, k, s);
      return `<button class="opt" data-a="pickRecipe" data-rid="${r.id}"><div class="row"><b>${esc(r.name)}</b><span class="kc">${fmt(r.kcal * m)} kcal</span></div><small>${Math.round(r.p * m)}g protein · ${r.mins} min${m !== 1 ? ` · ${multLabel(m)} portion` : ''}</small>${chip(n)}</button>`;
    }).join('')}</div>
    ${opts.length > sh.more ? '<button class="btn outline" data-a="moreOptions">Show more</button>' : ''}`;
}
function sheetBuild(sh) {
  const st = builderState(sh); const { r, def, combo, target, planned } = st; if (!def) return '';
  const t = comboTot(def, combo); const pct = target ? clamp(t.kcal / target, 0, 1.25) : 0;
  const diff = Math.round(t.kcal - target);
  const status = !Object.keys(combo).length ? 'Start picking below' : Math.abs(diff) <= 50 ? 'Spot on' : diff < 0 ? `${fmt(-diff)} kcal to go` : `${fmt(diff)} kcal over`;
  const d = planned ? peek(sh.k) : null;
  const where = planned ? ` · ${sh.k === todayKey() ? 'TODAY' : esc(dow(sh.k, 'long').toUpperCase())}` : '';
  const slot = planned ? sh.s : st.slot;
  const groups = def.groups.map((g) => {
    const rows = g.opts.map((o) => {
      const q = combo[o.id] || 0; const on = q > 0;
      const amount = q ? qtyLabel(o.amt * q, o.unit === 'portion' ? '' : o.unit, 1) : qtyLabel(o.amt, o.unit === 'portion' ? '' : o.unit, 1);
      return `<div class="bopt${on ? ' on' : ''}">
        <button class="bmain" data-a="bPick" data-o="${esc(o.id)}" aria-pressed="${on}"><span class="${g.pick === 'one' ? 'rdot' : 'box'}">${g.pick === 'one' ? '' : I.check}</span><span class="grow"><b>${esc(o.name)}</b><small>${esc(amount)}${o.unit === 'portion' ? (q > 1 ? ' portions' : ' portion') : ''} · ${fmt(o.kcal * (q || 1))} kcal${o.p ? ` · ${Math.round(o.p * (q || 1))}g protein` : ''}</small></span></button>
        ${on ? `<div class="stepper"><button class="sq xs" data-a="bQty" data-o="${esc(o.id)}" data-step="-1" aria-label="Less ${esc(o.name)}">${I.minus}</button><b>${q}</b><button class="sq xs" data-a="bQty" data-o="${esc(o.id)}" data-step="1" aria-label="More ${esc(o.name)}">${I.plus}</button></div>` : ''}
        ${o.mine ? `<button class="iconbtn" data-a="bDelOwn" data-o="${esc(o.id)}" aria-label="Remove ${esc(o.name)} from the list">${I.x}</button>` : ''}
      </div>`;
    }).join('');
    const form = sh.addG === g.id ? `<div class="ownform"><label class="search sm">${I.search}<span class="sr">Search foods</span><input id="ownName" placeholder="Start typing, e.g. Nutella" maxlength="60" autocomplete="off" value="${esc(sh.food?.name || '')}"></label>
        <div id="ownSugg" class="suggs">${suggHTML(sh)}</div><div id="ownPick">${pickHTML(sh)}</div>
        <div class="row gap"><button class="btn soft small" data-a="bCancelOwn">Cancel</button><button class="btn primary small grow" data-a="bOwn">Add to ${esc(g.name.toLowerCase())}</button></div></div>`
      : `<button class="addrow sm" data-a="bOwnOpen2" data-g="${esc(g.id)}">${I.plus}Add your own</button>`;
    return `<div class="bgroup"><div class="sec"><h2>${esc(g.name.toUpperCase())}</h2><span>${g.pick === 'one' ? 'Pick one' : 'Add any'}</span></div><div class="card list">${rows}${form}</div></div>`;
  }).join('');
  const slotChips = !planned && (r.slots || []).length > 1 ? `<div class="seg">${r.slots.map((x) => `<button class="${slot === x ? 'on' : ''}" data-a="bSlot" data-s="${x}">${SLOT[x]}</button>`).join('')}</div>` : '';
  const addDaysChips = Array.from({ length: 7 }, (_, i) => { const kk = addDays(todayKey(), i); return `<button class="daychip sm${(sh.addOff || 0) === i ? ' on' : ''}" data-a="addOff" data-off="${i}"><span>${esc(dow(kk).toUpperCase())}</span><b>${dnum(kk)}</b></button>`; }).join('');
  return `<div class="sh-head"><span class="slot">${SLOT[slot].toUpperCase()}${where} · BUILD YOUR OWN</span><h2>${esc(r.name)}</h2>
      <p class="muted">${planned && !d?.comboUser?.[sh.s] ? 'Pre-filled to fit your day. ' : ''}Tap to add or swap, use − and + for more or less.</p></div>
    <div class="row gap wrap">
      <button class="btn soft small" data-a="bScratch">Start from scratch</button>
      ${(planned ? d?.comboUser?.[sh.s] : sh.edited) ? '<button class="btn soft small" data-a="bReset">Back to suggested</button>' : ''}
    </div>
    ${slotChips}
    ${groups}
    <div class="row between wrap">
      ${sh.saving ? `<div class="ownform grow"><input id="usualName" placeholder="Name it, e.g. My usual granola" maxlength="40" value="${esc(r.mine ? '' : 'My ' + r.name.toLowerCase())}"><div class="row gap"><button class="btn soft small" data-a="closeSaving">Cancel</button><button class="btn primary small grow" data-a="bSave">Save as my usual</button></div></div>` : `<button class="btn outline small" data-a="bSaveOpen">${I.star}Save as my usual</button>`}
      ${r.mine ? `<button class="btn soft tiny danger" data-a="delRecipe" data-rid="${r.id}">Delete</button>` : `<button class="btn soft tiny warn" data-a="block" data-rid="${r.id}">${I.thumb}Not for me</button>`}
    </div>
    ${planned ? '' : `<div class="sec"><h2>ADD TO A DAY</h2></div><div class="days">${addDaysChips}</div>`}
    <div class="sh-actions col">
      <div class="bbar"><div class="row"><b>${fmt(t.kcal)} <span>of ${fmt(target)} kcal</span></b><span class="${Math.abs(diff) <= 50 && Object.keys(combo).length ? 'ok' : ''}">${status}</span></div>
        <i><em class="${diff > 50 ? 'over' : ''}" style="width:${Math.round(Math.min(pct, 1) * 100)}%"></em></i><small>${Math.round(t.p)}g protein · ${Math.round(t.c)}g carbs · ${Math.round(t.f)}g fat</small></div>
      <div class="row gap">
        <button class="btn outline" data-a="bTop">${I.sliders}Top me up</button>
        ${planned ? `<button class="btn primary grow" data-a="closeSheet">Done</button>` : `<button class="btn primary grow" data-a="addToPlan">Add to ${(sh.addOff || 0) === 0 ? 'today' : esc(dow(addDays(todayKey(), sh.addOff), 'long'))}</button>`}
      </div>
    </div>`;
}
function sheetIng(sh) {
  const r = R(sh.rid); const nm = sh.ing; const alts = SUBS[nm] || [];
  const cur = r.ing.find((i) => i.orig === nm); const curName = cur?.swapped ? cur.nm : 'orig';
  const dis = !!S.dislikes[nm];
  const opt = (id, name, note, dk) => `<button class="radio${curName === id ? ' on' : ''}" data-a="ingPick" data-alt="${esc(id)}"><span class="dot"></span><span class="grow"><b>${esc(cap(name))}</b>${note ? `<small>${esc(note)}</small>` : ''}</span><span class="kc">${dk == null ? '' : dk === 0 ? 'Same kcal' : `${dk > 0 ? '+' : '−'}${Math.abs(dk)} kcal`}</span></button>`;
  return `<button class="back" data-a="ingBack">${I.back}${esc(r.name.split(',')[0].split(' with ')[0])}</button>
    <div class="sh-head"><h2>Swap ${esc(nm)}</h2><p class="muted">Calories and macros update for this recipe.</p></div>
    <div class="stack">${opt('orig', nm, 'The original', null)}${alts.map((a) => opt(a[0], a[0], [a[5], a[2] ? `${a[2] > 0 ? '+' : ''}${a[2]}g protein` : ''].filter(Boolean).join(' · '), a[1])).join('')}</div>
    ${alts.length ? '' : '<p class="hint">No good swap for this one. You can still mark it as a food you don’t like and recipes that need it won’t be suggested.</p>'}
    <button class="toggle warnish${dis ? ' on' : ''}" data-a="dislike" data-ing="${esc(nm)}" aria-pressed="${dis}"><span class="box">${I.check}</span><span class="grow"><b>I don’t like ${esc(nm)}</b><small>${alts.length ? `We’ll use ${esc(alts[0][0])} instead, in every recipe` : 'We’ll skip recipes that need it'}</small></span></button>`;
}
function sheetDislikes() {
  const names = new Set();
  for (const r of baseRecipes()) for (const [, , nm] of r.ing || []) names.add(nm);
  const skip = /oil|honey|soy|salsa|sauce|paste|pepper \(|black pepper|stock|flour|breadcrumbs|whey|seeds/;
  const list = [...names].filter((n) => !skip.test(n)).sort((a, b) => niceIng(a).localeCompare(niceIng(b)));
  return `<div class="sh-head"><h2>Foods you don’t like</h2><p class="muted">Tap to toggle. We swap them out where we can, or skip recipes that need them.</p></div>
    <div class="chips">${list.map((nm) => `<button class="pchip${S.dislikes[nm] ? ' on' : ''}" data-a="dislike" data-ing="${esc(nm)}" aria-pressed="${!!S.dislikes[nm]}">${esc(niceIng(nm))}</button>`).join('')}</div>
    <div class="sh-actions"><button class="btn primary grow" data-a="closeSheet">Done</button></div>`;
}
function sheetExtra(sh) {
  const reg = sh.mode === 'regular';
  const presets = reg ? [['Morning latte', 160], ['Oat flat white', 120], ['Protein shake', 150], ['Banana', 105], ['Brew, milk and sugar', 45], ['Greek yogurt pot', 130]] : SNACKS;
  return `<div class="sh-head"><h2>${reg ? 'Add an everyday item' : 'Log a snack or drink'}</h2><p class="muted">${reg ? 'It’s logged for you every day, and your meals are sized around it.' : 'Tap one to add it. Meals you haven’t eaten yet resize to fit.'}</p></div>
    <div class="grid2">${presets.map(([name, kcal]) => `<button class="tile" data-a="addExtra" data-name="${esc(name)}" data-kcal="${kcal}"><b>${esc(name)}</b><small>${kcal} kcal</small></button>`).join('')}</div>
    <span class="cap blue">SOMETHING ELSE</span>
    <div class="card form-row"><input id="exName" placeholder="${reg ? 'e.g. Morning latte' : 'What was it?'}" maxlength="40"><input id="exKcal" type="number" inputmode="numeric" placeholder="kcal" min="0" max="3000"><button class="btn primary small" data-a="addExtraCustom">Add</button></div>`;
}
function sheetNewRecipe(sh) {
  const f = sh.form || {};
  return `<div class="sh-head"><h2>Add a recipe</h2><p class="muted">One portion. Prep Pal sizes it to fit your day.</p></div>
    <label class="field"><span>Name</span><input id="nrName" value="${esc(f.name || '')}" maxlength="60" placeholder="e.g. Mum’s chicken stew"></label>
    <span class="cap blue">WHICH MEAL</span>
    <div class="seg">${SLOTS.map((s) => `<button class="${sh.s === s ? 'on' : ''}" data-a="newSlot" data-s="${s}">${SLOT[s]}</button>`).join('')}</div>
    <div class="grid2">
      <label class="field"><span>Calories</span><input id="nrKcal" type="number" inputmode="numeric" value="${f.kcal || ''}" placeholder="kcal"></label>
      <label class="field"><span>Protein (g)</span><input id="nrP" type="number" inputmode="numeric" value="${f.p || ''}"></label>
      <label class="field"><span>Carbs (g)</span><input id="nrC" type="number" inputmode="numeric" value="${f.c || ''}"></label>
      <label class="field"><span>Fat (g)</span><input id="nrF" type="number" inputmode="numeric" value="${f.f || ''}"></label>
      <label class="field"><span>Minutes</span><input id="nrMins" type="number" inputmode="numeric" value="${f.mins || ''}" placeholder="20"></label>
      <label class="check"><input id="nrBatch" type="checkbox"${f.batch ? ' checked' : ''}> Good for batch cooking</label>
    </div>
    <label class="field"><span>Ingredients, one per line</span><textarea id="nrIng" rows="5" placeholder="200 g chicken breast&#10;1 onion&#10;2 tbsp curry paste">${esc(f.ingText || '')}</textarea></label>
    <label class="field"><span>Method, one step per line</span><textarea id="nrSteps" rows="4">${esc(f.stepText || '')}</textarea></label>
    <div class="sh-actions"><button class="btn primary grow" data-a="saveRecipe">Save recipe</button></div>`;
}
function sheetSplit() {
  return `<div class="sh-head"><h2>How the day is split</h2><p class="muted">The share of your calories each meal gets, before anything off-plan moves things around.</p></div>
    ${SLOTS.map((s) => `<label class="field inline"><span>${SLOT[s]}</span><input data-split="${s}" type="number" inputmode="numeric" min="5" max="90" value="${splitOf(s)}"><em>%</em></label>`).join('')}
    <p class="hint">${SLOTS.reduce((a, s) => a + splitOf(s), 0) !== 100 ? 'These don’t add up to 100, so they’re used as proportions.' : 'Adds up to 100%.'}</p>
    <div class="sh-actions"><button class="btn primary grow" data-a="closeSheet">Done</button></div>`;
}
function sheetConfirmReset() {
  return `<div class="sh-head"><h2>Start again?</h2><p class="muted">This clears your plans, history, recipes and settings${user ? ' on every device' : ''}. Back up first if you might want them.</p></div>
    <div class="sh-actions"><button class="btn outline grow" data-a="closeSheet">Cancel</button><button class="btn danger grow" data-a="doReset">Clear everything</button></div>`;
}
const TOUR = [
  { icon: 'today', h: 'Your day, sorted', p: 'Tell Prep Pal your daily calories and it plans breakfast, lunch and dinner for the week. Each portion is sized so the day adds up to your target.', pic: 'ring' },
  { icon: 'check', h: 'Tick meals off', p: 'When you’ve eaten a meal, tap Mark eaten. The ring fills up and shows what’s left for the day. Tap a meal to see the recipe and ingredients.', pic: 'meal' },
  { icon: 'swap', h: 'Had something else? No problem', p: 'Tap Change on a meal to log what you really had, like a café breakfast or a takeaway. The rest of the day resizes so you still land on target. You can also pick a different recipe there, or build your own bowl, wrap or stir-fry.', pic: 'change' },
  { icon: 'repeat', h: 'Your everyday regulars', p: 'Have a latte every morning? Add it under Me → Every day. It’s logged for you each day and your meals are sized around it. Snacks and drinks go under Extras on Today.', pic: 'regular' },
  { icon: 'thumb', h: 'Make it yours', p: 'In any recipe, tap an ingredient to swap it, like chicken for turkey. Tell it foods you don’t like and they’re swapped out everywhere. “Not for me” hides a recipe for good.', pic: 'taste' },
  { icon: 'prep', h: 'Prep and shop', p: 'The Prep tab has a shopping list for the next 3 days or the whole week, what’s worth batch cooking, and the week at a glance. Tick things off as you shop.', pic: 'shop' },
];
function tourPic(kind) {
  if (kind === 'ring') return `<div class="tp ring-pic"><svg viewBox="0 0 124 124"><circle cx="62" cy="62" r="54" class="track"/><circle cx="62" cy="62" r="54" class="plan" style="stroke-dasharray:300 340"/><circle cx="62" cy="62" r="54" class="eat" style="stroke-dasharray:130 340"/></svg><div class="ring-in"><b>960</b><small>of 2,500 kcal</small></div></div>`;
  if (kind === 'meal') return `<div class="tp"><div class="mini"><span class="slot">BREAKFAST</span><b>Protein porridge with banana</b><small>575 kcal · 42g protein</small><span class="fakebtn primary">${I.check}Eaten</span></div></div>`;
  if (kind === 'change') return `<div class="tp"><div class="mini"><span class="slot">HAD SOMETHING ELSE?</span><div class="minigrid"><span>Café breakfast<small>750 kcal</small></span><span>Bacon roll<small>450 kcal</small></span></div><small class="ok">Lunch and dinner resized</small></div></div>`;
  if (kind === 'regular') return `<div class="tp"><div class="mini"><span class="slot">EVERY DAY</span><div class="minirow">${I.repeat}<b>Morning latte</b><small>160 kcal</small></div></div></div>`;
  if (kind === 'taste') return `<div class="tp"><div class="mini"><span class="slot">SWAP CHICKEN BREAST</span><div class="minirow sel"><i></i><b>Turkey breast</b><small>−10 kcal</small></div><div class="minirow"><i></i><b>King prawns</b><small>−60 kcal</small></div></div></div>`;
  return `<div class="tp"><div class="mini"><span class="slot">SHOPPING LIST</span><div class="minirow"><i class="bx on">${I.check}</i><b>Chicken breast</b><small>450g</small></div><div class="minirow"><i class="bx"></i><b>Basmati rice</b><small>225g</small></div></div></div>`;
}
function sheetTour(sh) {
  const i = sh.i || 0; const st = TOUR[i]; const last = i === TOUR.length - 1;
  return `<div class="tour">
    ${tourPic(st.pic)}
    <div class="dots">${TOUR.map((_, j) => `<button class="${j === i ? 'on' : ''}" data-a="tourStep" data-i="${j}" aria-label="Step ${j + 1}"></button>`).join('')}</div>
    <span class="cap blue">QUICK TOUR · ${i + 1} OF ${TOUR.length}</span>
    <h2>${esc(st.h)}</h2>
    <p>${esc(st.p)}</p>
  </div>
  <div class="sh-actions">
    ${i > 0 ? `<button class="btn outline" data-a="tourStep" data-i="${i - 1}">Back</button>` : `<button class="btn outline" data-a="tourDone">Skip</button>`}
    ${last ? '<button class="btn primary grow" data-a="tourDone">Let’s go</button>' : `<button class="btn primary grow" data-a="tourStep" data-i="${i + 1}">Next</button>`}
  </div>`;
}
const FAQ = [
  ['How does it work out my portions?', 'Your daily calories are shared between your meals: a quarter for breakfast, about a third for lunch and the rest for dinner (you can change this under Me). Each recipe is then scaled up or down to fit, so “1.5× portion” means one and a half times the recipe. The ingredients scale with it.'],
  ['What if I eat something that isn’t on the plan?', 'Tap Change on that meal and pick what you had, or type it in with roughly how many calories. For snacks and drinks, use “Log a snack or drink” under Extras. Any meals you haven’t eaten yet shrink or grow so the day still adds up.'],
  ['I have the same thing every day. Do I log it each time?', 'No. Add it under Me → Every day and it’s logged for you each morning. If you skip it one day, tap “Not today” next to it on the Today screen.'],
  ['I don’t like something in a recipe', 'Open the recipe and tap the ingredient to choose a swap. If you never want it, tick “I don’t like…” and it’s swapped out of every recipe, or recipes that need it stop being suggested. You can see and undo all of this under Me → Food preferences.'],
  ['I don’t want a recipe to come up again', 'Open it and tap “Not for me”. It’s taken out of your plans straight away. You can bring it back under Me → Food preferences.'],
  ['Why does it say “Had 3× in 2 weeks”?', 'Prep Pal keeps an eye on variety. Recipes you’ve had a lot recently are flagged, and new ones or ones you haven’t had for a while are suggested first. Tap Change if you fancy something different.'],
  ['Can I plan ahead or change another day?', 'Yes. Tap a day along the top of Today to see and change that day’s meals. The Prep tab shows the whole week, and the shopping list covers the next 3 days or the full week.'],
  ['What are the “Build your own” meals?', 'They’re meals like a granola bowl, a breakfast burrito or a stir-fry, where you choose what goes in. Each one comes pre-filled to fit your calories. Tap things to swap them, use − and + for more or less, or tap “Start from scratch”. “Top me up” fills any gap, favouring protein. To add something that isn’t listed, tap “Add your own” and start typing, like “Nutella”. It suggests foods as you type, shows a usual portion and tells you how much fits in that meal. If it’s not in the built-in list, tap “Search online”. You can also save a combo you like as “my usual”. To try one, tap Change on a meal, or look under Recipes → Build your own.'],
  ['Can I add my own recipes?', 'Yes. Go to Recipes and tap “Add a recipe”. Put in the calories for one portion and Prep Pal sizes it to fit your day like any other.'],
  ['Does it work with no signal?', 'Yes, once it’s been added to your home screen and opened once. Anything you do offline is saved on the phone and syncs when you’re back online.'],
  ['Can other people see my data?', 'No. When you sign in, your plan is stored privately in your own account. Nobody else can see it.'],
  ['Are the calories exact?', 'They’re good estimates per portion. If a number really matters, check the packet labels.'],
];
function sheetHelp() {
  return `<div class="sh-head"><h2>Help and tips</h2><p class="muted">Quick answers to the things people ask most.</p></div>
    <div class="row gap"><button class="btn primary grow" data-a="tour">Replay the quick tour</button></div>
    ${S.help.hide ? '<button class="btn outline" data-a="showGuide">Show the Getting started list again</button>' : ''}
    ${isInstalled() ? '' : `<button class="btn outline" data-a="install">${I.plus}How to add it to your home screen</button>`}
    <div class="faq">${FAQ.map(([q, a]) => `<details><summary>${esc(q)}${I.chev}</summary><p>${esc(a)}</p></details>`).join('')}</div>`;
}
function sheetInstall() {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const steps = ios
    ? ['Open this page in Chrome (it won’t work from inside another app, like WhatsApp).', 'Tap the Share icon next to the address bar.', 'Tap “Add to Home Screen”, then “Add”.', 'Open Prep Pal from the new icon on your home screen.']
    : ['Open this page in Chrome.', 'Tap the ⋮ menu in the top right corner.', 'Tap “Install app” or “Add to Home screen”, then confirm.', 'Open Prep Pal from the new icon on your home screen.'];
  return `<div class="sh-head"><h2>Add it to your home screen</h2><p class="muted">It then opens like a normal app, full screen, and works with no signal.</p></div>
    <ol class="steps">${steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>
    <p class="hint">${ios ? 'On an Android phone? Tap Chrome’s ⋮ menu → Install app instead.' : 'On an iPhone? In Chrome, tap the Share icon next to the address bar → Add to Home Screen instead.'}</p>
    <div class="sh-actions"><button class="btn outline grow" data-a="closeSheet">Later</button><button class="btn primary grow" data-a="installed">I’ve done it</button></div>`;
}
function renderSheet() {
  const sh = ui.sheet;
  if (!sh) { if ($sheet.innerHTML) { $sheet.innerHTML = ''; document.body.classList.remove('locked'); } return; }
  const prev = $sheet.querySelector('.sheet-body'); const top = prev && prev.dataset.type === sh.type + (sh.rid || '') ? prev.scrollTop : 0;
  const html = { recipe: sheetRecipe, change: sheetChange, ing: sheetIng, dislikes: sheetDislikes, extra: sheetExtra, newRecipe: sheetNewRecipe, split: sheetSplit, confirmReset: sheetConfirmReset, build: sheetBuild, tour: sheetTour, help: sheetHelp, install: sheetInstall }[sh.type]?.(sh) || '';
  $sheet.innerHTML = `<div class="scrim" data-a="closeSheet"></div><div class="sheet-body" role="dialog" aria-modal="true" data-type="${esc(sh.type + (sh.rid || ''))}"><div class="sh-top"><div class="grab" aria-hidden="true"></div><button class="sh-x" data-a="closeSheet" aria-label="Close">${I.x}</button></div>${html}</div>`;
  $sheet.querySelector('.sheet-body').scrollTop = top;
  paintOwnNumbers();
  document.body.classList.add('locked');
}

/* ---------------- setup + sign in ---------------- */
function viewSetup() {
  const s1 = ui.setupStep === 1;
  return `<div class="setup">
    <div class="brand light"><span class="logo">${I.logo}</span><b>PREP PAL</b></div>
    <div class="steps2"><i class="on"></i><i class="${s1 ? '' : 'on'}"></i></div>
    ${s1 ? `<div class="grow col gap">
      <div><span class="cap aqua">STEP 1 OF 2</span><h1>What’s your daily calorie target?</h1></div>
      <div class="stepper dark"><button class="sq" data-a="target" data-step="-50" aria-label="50 fewer">${I.minus}</button><div><b>${fmt(S.target)}</b><small>kcal a day</small></div><button class="sq" data-a="target" data-step="50" aria-label="50 more">${I.plus}</button></div>
      <div class="presets">${[2000, 2500, 3000, 3500].map((t) => `<button class="${S.target === t ? 'on' : ''}" data-a="preset" data-t="${t}">${fmt(t)}</button>`).join('')}</div>
      <p class="soft">Use the figure from your coach, nutrition plan or fitness app. You can change it any time.</p>
    </div>` : `<div class="grow col gap">
      <div><span class="cap aqua">STEP 2 OF 2</span><h1>Which meals should we plan?</h1></div>
      ${SLOTS.map((s) => `<button class="toggle dark${S.on[s] ? ' on' : ''}" data-a="meal" data-s="${s}" aria-pressed="${S.on[s]}"><span class="box">${I.check}</span><span class="grow">${SLOT[s]}</span><span class="kc">${fmt(baseBudget(s, todayKey()))} kcal</span></button>`).join('')}
      <p class="soft">Just dinner? Untick the others. Their share of the day is left free for you to log. Have a latte every morning? Add it under Me → Every day.</p>
    </div>`}
    <div class="row gap">${s1 ? '' : '<button class="btn ghostlight" data-a="setupBack">Back</button>'}<button class="btn aqua grow" data-a="setupNext">${s1 ? 'Next' : 'Build my plan'}</button></div>
  </div>`;
}
function authMsg(e) {
  const c = e?.code || '';
  return ({
    'auth/invalid-credential': 'That email and password don’t match.', 'auth/wrong-password': 'That password isn’t right.', 'auth/user-not-found': 'No account with that email. Tap “Create an account”.',
    'auth/email-already-in-use': 'There’s already an account with that email. Sign in instead.', 'auth/weak-password': 'Use at least 6 characters.', 'auth/invalid-email': 'That email doesn’t look right.',
    'auth/popup-closed-by-user': 'Sign-in was closed before it finished.', 'auth/popup-blocked': 'The sign-in window was blocked. Try again, or use email and password.',
    'auth/unauthorized-domain': 'This web address isn’t allowed yet. In Firebase, add it under Authentication → Settings → Authorised domains.',
    'auth/network-request-failed': 'No signal. Try again when you’re connected.',
  })[c] || (e?.message || 'Something went wrong. Try again.');
}
async function authDo(fn) {
  authScreen = { ...authScreen, busy: true, error: '' }; render();
  try { await fn(); } catch (e) { authScreen = { ...authScreen, busy: false, error: authMsg(e) }; render(); }
}
function viewAuth() {
  const a = authScreen || { mode: 'signin' };
  return `<div class="setup auth">
    <div class="brand light"><span class="logo">${I.logo}</span><b>PREP PAL</b></div>
    <div class="grow col gap">
      <h1>Eat to your target, without the maths.</h1>
      <p class="soft">Sign in so your plan and history follow you between devices.</p>
      <button class="btn aqua" data-a="google"${a.busy ? ' disabled' : ''}>Continue with Google</button>
      ${/iphone|ipad|ipod/i.test(navigator.userAgent) && isInstalled() ? `<div class="iosnote">${I.help}<span>On iPhone, you’ll need to type your Google email this once, as apps on the home screen can’t see your browser’s sign-ins. Tap the <b>key icon</b> above the keyboard to fill it in. You’ll stay signed in after that.</span></div>` : ''}
      <div class="or"><span>or use email</span></div>
      <input id="authEmail" type="email" autocomplete="email" placeholder="Email">
      <input id="authPass" type="password" autocomplete="${a.mode === 'create' ? 'new-password' : 'current-password'}" placeholder="Password">
      ${a.error ? `<p class="err">${esc(a.error)}</p>` : ''}
      <button class="btn ghostlight" data-a="emailAuth"${a.busy ? ' disabled' : ''}>${a.mode === 'create' ? 'Create account' : 'Sign in'}</button>
      <div class="row between"><button class="link light" data-a="authMode" data-mode="${a.mode === 'create' ? 'signin' : 'create'}">${a.mode === 'create' ? 'I already have an account' : 'Create an account'}</button>${a.mode === 'create' ? '' : '<button class="link light" data-a="resetPass">Forgot password</button>'}</div>
    </div>
  </div>`;
}

/* ---------------- render ---------------- */
function render() {
  if (!S && authScreen) { $app.innerHTML = viewAuth(); $tabbar.hidden = true; renderSheet(); return; }
  if (!S) return;
  if (!S.setup) { $app.innerHTML = viewSetup(); $tabbar.hidden = true; ui.sheet = null; renderSheet(); return; }
  if (ensurePlans()) store.saveLocal(S);   // plans filled in on open aren't a change worth syncing
  const v = { today: viewToday, prep: viewPrep, recipes: viewRecipes, me: viewMe }[ui.tab] || viewToday;
  $app.innerHTML = header() + v();
  $tabbar.hidden = false;
  for (const b of $tabbar.querySelectorAll('button')) b.classList.toggle('on', b.dataset.tab === ui.tab);
  renderSheet();
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-a]'); if (!el || el.disabled) return;
  const fn = A[el.dataset.a]; if (!fn) return;
  e.preventDefault();
  fn(el);
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'ownName' && ui.sheet) { ui.sheet.food = null; const s1 = $sheet.querySelector('#ownSugg'); if (s1) s1.innerHTML = suggHTML(ui.sheet); const s2 = $sheet.querySelector('#ownPick'); if (s2 && !ui.sheet.manual) s2.innerHTML = ''; return; }
  if (e.target.id === 'ownAmt') { paintOwnNumbers(); return; }
  if (e.target.id === 'q') { ui.q = e.target.value; const lib = document.getElementById('lib'); if (lib) lib.innerHTML = libraryList(); }
});
document.addEventListener('change', (e) => {
  const sp = e.target.dataset?.split;
  if (sp) { S.split[sp] = clamp(Number(e.target.value) || SPLIT[sp], 5, 90); for (let i = 0; i < 7; i++) { const d = peek(addDays(todayKey(), i)); if (d) for (const s of SLOTS) if (!d.eaten[s] && !d.multUser[s]) delete d.mult[s]; } save(); }
  if (e.target.id === 'importFile' && e.target.files?.[0]) {
    e.target.files[0].text().then((t) => {
      try { const data = JSON.parse(t); if (!data || typeof data !== 'object' || !data.days) throw new Error(); S = normalize(data); save(); toast('Backup restored'); }
      catch { toast('That file isn’t a Prep Pal backup'); }
    });
  }
});
// Drag a panel down to close it: from the handle, or anywhere once it's scrolled to the top
let drag = null;
function closeAnimated(b) {
  b.style.transition = 'transform .2s ease-in'; b.style.transform = 'translateY(110%)';
  setTimeout(() => A.closeSheet(), 180);
}
$sheet.addEventListener('touchstart', (e) => {
  const b = e.target.closest('.sheet-body'); if (!b || e.touches.length !== 1) return;
  const onTop = !!e.target.closest('.sh-top');
  if (!onTop && (b.scrollTop > 0 || e.target.closest('input, textarea, select'))) return;
  drag = { b, y: e.touches[0].clientY, dy: 0, onTop, active: false };
}, { passive: true });
$sheet.addEventListener('touchmove', (e) => {
  if (!drag) return;
  const dy = e.touches[0].clientY - drag.y;
  if (!drag.active) {
    if (dy < -4 || (!drag.onTop && drag.b.scrollTop > 0)) { drag = null; return; }   // scrolling up: leave it be
    if (dy < 6) return;
    drag.active = true; drag.b.style.transition = 'none';
  }
  e.preventDefault();
  drag.dy = Math.max(0, dy);
  drag.b.style.transform = `translateY(${drag.dy}px)`;
}, { passive: false });
const endDrag = () => {
  if (!drag) return; const { b, dy, active } = drag; drag = null;
  if (!active) return;
  if (dy > Math.min(140, b.offsetHeight * 0.25)) closeAnimated(b);
  else { b.style.transition = 'transform .2s'; b.style.transform = ''; }
};
$sheet.addEventListener('touchend', endDrag);
$sheet.addEventListener('touchcancel', endDrag);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && ui.sheet) { ui.sheet = null; render(); } });
// A new day starts while the app is open (or it's reopened the next morning)
let lastDay = todayKey();
document.addEventListener('visibilitychange', () => { if (!document.hidden && todayKey() !== lastDay) { lastDay = todayKey(); ui.off = 0; gen++; render(); } });

/* ---------------- storage ---------------- */
function localStore() {
  const KEY = 'pp.state.local';
  return {
    kind: 'local',
    load() { try { return JSON.parse(ls.get(KEY)); } catch { return null; } },
    save(s) { ls.set(KEY, JSON.stringify(s)); },
    saveLocal(s) { ls.set(KEY, JSON.stringify(s)); },
  };
}
async function firebaseStore() {
  const base = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}`;
  const [fbApp, fs, fa] = await Promise.all([import(`${base}/firebase-app.js`), import(`${base}/firebase-firestore.js`), import(`${base}/firebase-auth.js`)]);
  const app = fbApp.initializeApp(firebaseConfig);
  const db = fs.initializeFirestore(app, { localCache: fs.persistentLocalCache({ tabManager: fs.persistentSingleTabManager({ forceOwnership: true }) }) });
  const auth = fa.getAuth(app);
  let ref = null, unsub = null, timer = null, uid = null;
  let ready = false, pending = false;   // nothing is sent until we've heard from the server once
  const cacheKey = () => `pp.state.${uid}`;
  const push = (s) => {
    if (!ref) return;
    if (!ready) { pending = true; return; }
    sync = navigator.onLine ? 'saving' : 'offline'; paintSync();
    fs.setDoc(ref, { data: JSON.stringify(s), updatedAt: s.updatedAt || 0 }).then(() => { sync = 'synced'; paintSync(); }).catch((e) => { console.error(e); sync = 'error'; paintSync(); });
  };
  return {
    kind: 'firebase',
    onAuth: (fn) => fa.onAuthStateChanged(auth, fn),
    google: () => { const p = new fa.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' }); return fa.signInWithPopup(auth, p); },
    signIn: (e, p) => fa.signInWithEmailAndPassword(auth, e, p),
    signUp: (e, p) => fa.createUserWithEmailAndPassword(auth, e, p),
    reset: (e) => fa.sendPasswordResetEmail(auth, e),
    signOut: () => fa.signOut(auth),
    open(u, onRemote) {
      uid = u.uid; ref = fs.doc(db, 'prepPal', uid); ready = false; pending = false;
      unsub?.();
      unsub = fs.onSnapshot(ref, { includeMetadataChanges: true }, (snap) => {
        const fromServer = !snap.metadata.fromCache;
        const remote = snap.exists() ? snap.data() : null;
        const newer = remote && (remote.updatedAt || 0) > (S?.updatedAt || 0);
        if (newer && !snap.metadata.hasPendingWrites) { try { onRemote(JSON.parse(remote.data)); } catch (e) { console.error(e); } }
        if (fromServer && !ready) {
          ready = true;
          if (!newer && S && (pending || !remote || (S.updatedAt || 0) > (remote.updatedAt || 0))) push(S);
          else { sync = 'synced'; paintSync(); }
        } else if (fromServer && !snap.metadata.hasPendingWrites) { sync = 'synced'; paintSync(); }
        else if (!fromServer && !navigator.onLine) { sync = 'offline'; paintSync(); }
      }, (e) => { console.error(e); sync = 'error'; paintSync(); });
    },
    close() { unsub?.(); unsub = null; ref = null; uid = null; ready = false; },
    saveLocal(s) { if (uid) ls.set(cacheKey(), JSON.stringify(s)); },
    load() { try { return JSON.parse(ls.get(cacheKey())); } catch { return null; } },
    save(s) { if (!uid) return; ls.set(cacheKey(), JSON.stringify(s)); clearTimeout(timer); timer = setTimeout(() => push(s), 700); },
  };
}
function paintSync() {
  const el = document.querySelector('.sync'); if (!el) return;
  el.className = 'sync ' + sync;
  el.textContent = { local: 'On this phone', synced: 'Synced', saving: 'Saving…', offline: 'Offline · saved here', error: 'Not syncing' }[sync] || '';
}

/* ---------------- updates ----------------
 * When a new version is published, the service worker downloads it in the background
 * and a banner appears with an Update button. It checks again each time the app is reopened. */
function showUpdateBanner() {
  if (document.getElementById('update-banner')) return;
  const el = document.createElement('div');
  el.id = 'update-banner'; el.setAttribute('role', 'status');
  el.innerHTML = '<span><b>Update ready</b>A new version of Prep Pal has downloaded.</span><button type="button">Update app</button>';
  el.querySelector('button').addEventListener('click', () => location.reload());
  document.body.appendChild(el);
}
function registerUpdates() {
  if (!('serviceWorker' in navigator) || !(location.protocol === 'https:' || location.hostname === 'localhost')) return;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) showUpdateBanner(); });
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && navigator.onLine) reg.update().catch(() => {}); });
  }).catch(() => {});
}

async function start() {
  registerUpdates();
  const forceLocal = new URLSearchParams(location.search).has('local');
  if (!firebaseConfig || forceLocal) {
    store = localStore(); sync = 'local';
    S = normalize(store.load()); gen++; render(); return;
  }
  try { store = await firebaseStore(); }
  catch (e) {
    console.error(e);
    $app.innerHTML = '<div class="setup"><div class="grow col gap"><h1>Can’t connect</h1><p class="soft">Prep Pal needs signal the very first time it opens. Try again when you’re connected.</p><button class="btn aqua" onclick="location.reload()">Try again</button></div></div>';
    return;
  }
  store.onAuth((u) => {
    if (!u) { store.close(); user = null; S = null; authScreen = authScreen || { mode: 'signin' }; ui.sheet = null; render(); return; }
    user = { uid: u.uid, email: u.email || '', name: u.displayName || '' }; authScreen = null;
    sync = navigator.onLine ? 'saving' : 'offline';
    store.open(u, (remote) => { S = normalize(remote); gen++; store.saveLocal(S); render(); });
    // This account's copy on this phone; or, the first time, whatever was set up here before signing in
    let cached = store.load();
    if (!cached) { try { cached = JSON.parse(ls.get('pp.state.local')); } catch { cached = null; } }
    S = normalize(cached); gen++;
    render();
  });
}
addEventListener('online', () => { if (sync === 'offline') { sync = 'saving'; paintSync(); } });
addEventListener('offline', () => { if (store?.kind === 'firebase') { sync = 'offline'; paintSync(); } });

start();
