/* Меню на неделю — PWA. Все данные хранятся на устройстве (localStorage). */
'use strict';

/* ============ Данные и состояние ============ */
const KEY = 'menuapp.v1';
const UNITS = ['г', 'кг', 'мл', 'л', 'шт', 'ст.л.', 'ч.л.'];
const CATS = ['Мясо и рыба', 'Молочное и яйца', 'Овощи и зелень', 'Фрукты и ягоды', 'Бакалея', 'Специи', 'Прочее'];
const MEALS = [['b', 'Завтрак', 'завтрак'], ['l', 'Обед', 'обед'], ['d', 'Ужин', 'ужин'], ['s', 'Перекус', 'перекус']];
const DAYS = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье'];
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

let S = null;

function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function norm(s) { return String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim(); }

function defaultState() {
  return {
    v: 1, dbVer: (typeof DB_VER !== 'undefined' ? DB_VER : 1),
    products: DEFAULT_PRODUCTS.map(a => ({ id: uid(), name: a[0], kcal: a[1], p: a[2], f: a[3], c: a[4], cat: a[5], pc: a[6] || 0 })),
    recipes: [], menu: {}, fridge: [],
    shop: { checked: {}, extra: [] },
    settings: { kcal: 2000 }
  };
}
function load() {
  try { S = JSON.parse(localStorage.getItem(KEY)); } catch (e) { S = null; }
  if (!S || !S.products) S = defaultState();
  const want = typeof DB_VER !== 'undefined' ? DB_VER : 1;
  if ((S.dbVer || 1) < want) { // база продуктов выросла: добавляем недостающее, ваши правки не трогаем
    const have = new Set(S.products.map(p => norm(p.name)));
    for (const a of DEFAULT_PRODUCTS) if (!have.has(norm(a[0]))) S.products.push({ id: uid(), name: a[0], kcal: a[1], p: a[2], f: a[3], c: a[4], cat: a[5], pc: a[6] || 0 });
    S.dbVer = want;
  }
  S.recipes = S.recipes || []; S.menu = S.menu || {}; S.fridge = S.fridge || [];
  S.shop = S.shop || { checked: {}, extra: [] }; S.settings = S.settings || { kcal: 2000 };
  S.tagged = S.tagged || {};
  if (!S.tagVer) { // разовый пересчёт тегов у уже сохранённых рецептов
    for (const r of S.recipes) {
      const sec = (r.tags || []).filter(t => SECTIONS.includes(t));
      const onlyBreakfast = sec.length === 1 && sec[0] === 'завтрак';
      if (onlyBreakfast) r.tags = r.tags.filter(t => t !== 'завтрак');
      autoTags(r, onlyBreakfast ? 'завтрак' : '');
      S.tagged[r.id] = 1;
    }
    S.tagVer = 1;
  }
}
function save() {
  tagNewRecipes();
  try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast('Не удалось сохранить: память заполнена'); }
}

/* ============ Продукты и единицы ============ */
function findProduct(name) {
  const n = norm(name);
  if (!n) return null;
  let best = null, bd = 1e9;
  for (const p of S.products) {
    const pn = norm(p.name);
    if (pn === n) return p;
    if (n.length >= 3 && (pn.includes(n) || n.includes(pn)) && pn.length >= 3) {
      const d = Math.abs(pn.length - n.length);
      if (d < bd) { bd = d; best = p; }
    }
  }
  return best;
}
function normUnit(u) {
  const m = { 'г': 'г', 'гр': 'г', 'g': 'г', 'грамм': 'г', 'кг': 'кг', 'kg': 'кг', 'мл': 'мл', 'ml': 'мл', 'л': 'л', 'l': 'л', 'шт': 'шт', 'шт.': 'шт', 'pcs': 'шт',
    'ст.л.': 'ст.л.', 'ст.л': 'ст.л.', 'ст. л.': 'ст.л.', 'tbsp': 'ст.л.', 'ч.л.': 'ч.л.', 'ч.л': 'ч.л.', 'ч. л.': 'ч.л.', 'tsp': 'ч.л.' };
  return m[norm(u)] || 'г';
}
function parseAmount(v) {
  if (v === '' || v == null) return 0;
  const n = parseFloat(String(v).replace(',', '.'));
  return isFinite(n) && n > 0 ? n : 0;
}
// Количество ингредиента в граммах (мл считаем как г). Для «шт» нужен вес штуки в базе.
function grams(name, amount, unit) {
  const a = Number(amount);
  if (!(a > 0)) return null;
  switch (unit) {
    case 'г': case 'мл': return a;
    case 'кг': case 'л': return a * 1000;
    case 'ст.л.': return a * 15;
    case 'ч.л.': return a * 5;
    case 'шт': { const p = findProduct(name); return p && p.pc ? a * p.pc : null; }
  }
  return null;
}
function addK(t, k) { t.k += k.k; t.p += k.p; t.f += k.f; t.c += k.c; }
function recipeKbju(r) {
  const total = { k: 0, p: 0, f: 0, c: 0 }, missing = [];
  for (const ing of r.ingredients || []) {
    if (!(ing.amount > 0)) continue;
    const p = findProduct(ing.name), g = grams(ing.name, ing.amount, ing.unit);
    if (!p || g == null) { missing.push(ing.name); continue; }
    const q = g / 100;
    addK(total, { k: p.kcal * q, p: p.p * q, f: p.f * q, c: p.c * q });
  }
  const s = Math.max(1, Number(r.servings) || 1);
  return { total, per: { k: total.k / s, p: total.p / s, f: total.f / s, c: total.c / s }, missing };
}

/* ============ Агрегация (список покупок / холодильник) ============ */
// items: [{name, amount, unit, factor}] -> Map(key -> {name, cat, g, pc, units:Set, noAmount})
function aggregate(items) {
  const map = new Map();
  for (const it of items) {
    const p = findProduct(it.name);
    const key = norm(p ? p.name : it.name);
    let e = map.get(key);
    if (!e) { e = { key, name: p ? p.name : it.name, cat: p ? p.cat : 'Прочее', pc: p ? p.pc : 0, g: 0, cnt: 0, units: new Set(), noAmount: false }; map.set(key, e); }
    const f = it.factor == null ? 1 : it.factor;
    if (!(it.amount > 0)) { e.noAmount = true; continue; }
    const g = grams(it.name, it.amount, it.unit);
    if (g != null) { e.g += g * f; e.units.add(it.unit); }
    else if (it.unit === 'шт') { e.cnt += it.amount * f; e.units.add('шт'); }
    else e.noAmount = true;
  }
  return map;
}
function fmtNum(n) { const r = Math.round(n * 10) / 10; return String(r).replace('.', ','); }
function fmtQty(e) {
  const parts = [];
  const u = [...e.units];
  if (e.g > 0) {
    if (u.length && u.every(x => x === 'шт') && e.pc) parts.push(Math.ceil(e.g / e.pc - 1e-6) + ' шт');
    else if (u.length && u.every(x => x === 'мл' || x === 'л')) parts.push(e.g >= 1000 ? fmtNum(e.g / 1000) + ' л' : Math.round(e.g) + ' мл');
    else parts.push(e.g >= 1000 ? fmtNum(e.g / 1000) + ' кг' : Math.round(e.g >= 50 ? Math.round(e.g / 5) * 5 : e.g) + ' г');
  }
  if (e.cnt > 0) parts.push(fmtNum(Math.ceil(e.cnt - 1e-6)) + ' шт');
  if (!parts.length && e.noAmount) return 'по вкусу';
  return parts.join(' + ');
}
function fridgeMap() { return aggregate(S.fridge.map(f => ({ name: f.name, amount: f.amount, unit: f.unit }))); }
const STAPLE_CAT = 'Специи';
// Базовые продукты, которые обычно есть дома: специи, соль, вода, растительное масло
function isStaple(e) { return e.cat === STAPLE_CAT || e.key === 'вода' || e.key === 'соль' || /^масло (подсолнечное|оливковое)/.test(e.key); }

/* ============ Даты и меню ============ */
function dateKey(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
function mondayOf(d) { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); const w = (x.getDay() + 6) % 7; return addDays(x, -w); }
function fmtDay(d) { return d.getDate() + ' ' + MONTHS[d.getMonth()]; }
function recipeById(id) { return S.recipes.find(r => r.id === id); }
function dayPlan(key, create) {
  if (!S.menu[key] && create) S.menu[key] = { b: [], l: [], d: [], s: [] };
  return S.menu[key];
}
function weekEntries(ws) {
  const out = [];
  for (let i = 0; i < 7; i++) {
    const plan = S.menu[dateKey(addDays(ws, i))];
    if (!plan) continue;
    for (const m of MEALS) for (const it of plan[m[0]] || []) { const r = recipeById(it.rid); if (r) out.push({ r, serv: it.serv || 1 }); }
  }
  return out;
}
function dayKbju(key) {
  const t = { k: 0, p: 0, f: 0, c: 0 }, plan = S.menu[key];
  if (!plan) return t;
  for (const m of MEALS) for (const it of plan[m[0]] || []) {
    const r = recipeById(it.rid); if (!r) continue;
    const k = recipeKbju(r).per, s = it.serv || 1;
    addK(t, { k: k.k * s, p: k.p * s, f: k.f * s, c: k.c * s });
  }
  return t;
}
function shoppingList(ws, subtractFridge) {
  const items = [];
  for (const { r, serv } of weekEntries(ws)) {
    const f = serv / Math.max(1, r.servings || 1);
    for (const ing of r.ingredients || []) items.push({ name: ing.name, amount: ing.amount, unit: ing.unit, factor: f });
  }
  const need = aggregate(items);
  if (subtractFridge) {
    const have = fridgeMap();
    for (const [k, e] of need) {
      const h = have.get(k); if (!h) continue;
      if (!(h.g > 0) && !(h.cnt > 0)) { need.delete(k); continue; } // «есть», количество не указано
      if (e.g > 0 || e.cnt > 0) {
        e.g = Math.max(0, e.g - h.g);
        e.cnt = Math.max(0, e.cnt - h.cnt);
        if (e.g <= 0.5 && e.cnt <= 0) need.delete(k);
      } else if (e.noAmount) need.delete(k);
    }
  }
  return [...need.values()].sort((a, b) => CATS.indexOf(a.cat) - CATS.indexOf(b.cat) || a.name.localeCompare(b.name, 'ru'));
}

/* ============ Холодильник ============ */
function addToFridge(name, amount, unit) {
  const key = norm((findProduct(name) || { name }).name);
  const ex = S.fridge.find(f => norm((findProduct(f.name) || { name: f.name }).name) === key);
  const g1 = grams(name, amount, unit);
  if (ex) {
    const g0 = grams(ex.name, ex.amount, ex.unit);
    if (g0 != null && g1 != null) { ex.amount = Math.round((g0 + g1) * 10) / 10; ex.unit = 'г'; return; }
    if (ex.unit === unit) { ex.amount = Math.round((ex.amount + amount) * 10) / 10; return; }
  }
  S.fridge.push({ id: uid(), name, amount, unit });
}
function consumeFromFridge(recipe, factor) {
  for (const ing of recipe.ingredients || []) {
    if (!(ing.amount > 0)) continue;
    const key = norm((findProduct(ing.name) || { name: ing.name }).name);
    const f = S.fridge.find(x => norm((findProduct(x.name) || { name: x.name }).name) === key);
    if (!f) continue;
    const need = grams(ing.name, ing.amount, ing.unit), have = grams(f.name, f.amount, f.unit);
    if (need != null && have != null) {
      const left = have - need * factor;
      if (left <= 0.5) S.fridge.splice(S.fridge.indexOf(f), 1);
      else {
        const p = findProduct(f.name);
        if (f.unit === 'шт' && p && p.pc) f.amount = Math.round(left / p.pc * 10) / 10;
        else { f.amount = Math.round(left * 10) / 10; f.unit = f.unit === 'мл' || f.unit === 'л' ? 'мл' : 'г'; }
      }
    } else if (ing.unit === 'шт' && f.unit === 'шт') {
      const left = f.amount - ing.amount * factor;
      if (left <= 0) S.fridge.splice(S.fridge.indexOf(f), 1); else f.amount = Math.round(left * 10) / 10;
    }
  }
}
/* ============ Сезонность ============ */
const SEASON_NAMES = { spring: 'весна', summer: 'лето', autumn: 'осень', winter: 'зима' };
const SEASONAL = {
  spring: ['редис', 'спаржа', 'щавель', 'шпинат', 'черемша', 'лук зелен', 'укроп', 'петрушка', 'салат', 'кинза', 'базилик', 'порей', 'картофел', 'морков', 'свекл',
    'капуста белокоч', 'белокочанная капуста', 'клубник', 'алыч', 'яблок', 'груш', 'апельсин', 'мандарин', 'лимон', 'грейпфрут', 'киви'],
  summer: ['огурец', 'огурц', 'помидор', 'томат', 'кабачк', 'капуста цветная', 'цветная капуста', 'стручков', 'горош', 'баклажан', 'перец болгар', 'морков', 'свекл', 'картофел', 'тыкв', 'репа', 'репы',
    'кукуруз', 'укроп', 'петрушка', 'салат', 'кинза', 'базилик', 'лук зелен', 'гриб', 'клубник', 'черешн', 'вишн', 'смородин', 'крыжовник', 'черник', 'малин', 'яблок', 'груш', 'слива', 'арбуз', 'дыня', 'дыни', 'персик', 'абрикос', 'нектарин'],
  autumn: ['тыкв', 'кабачк', 'баклажан', 'перец болгар', 'капуст', 'картофел', 'морков', 'свекл', 'репа', 'репы', 'редьк', 'брюкв', 'порей', 'чеснок', 'хрен', 'гриб',
    'яблок', 'груш', 'слива', 'айва', 'айвы', 'виноград', 'клюкв', 'брусник', 'облепих', 'ежевик', 'хурм', 'инжир', 'гранат', 'фейхоа'],
  winter: ['картофел', 'морков', 'свекл', 'репа', 'репы', 'редьк', 'брюссельск', 'капуста белокоч', 'белокочанная капуста', 'порей', 'яблок', 'груш', 'клюкв',
    'мандарин', 'апельсин', 'лимон', 'грейпфрут', 'хурм', 'гранат', 'киви', 'банан', 'авокадо']
};
const NOT_FRESH = /консерв|сух|замороз|паста|собственном|сушен|молот|варен/;
const YEAR_ROUND = /лук репчат|имбир|чеснок/;
function seasonOfDate(d) { const m = (d || new Date()).getMonth() + 1; return m >= 3 && m <= 5 ? 'spring' : m >= 6 && m <= 8 ? 'summer' : m >= 9 && m <= 11 ? 'autumn' : 'winter'; }
function isSeasonal(name, season) {
  const n = norm(name);
  if (NOT_FRESH.test(n)) return false;
  return SEASONAL[season].some(k => n.includes(k));
}
// Доля сезонных продуктов среди овощей/фруктов/зелени рецепта
function recipeSeason(r, season) {
  const all = new Set(), items = new Set();
  for (const ing of r.ingredients || []) {
    const p = findProduct(ing.name), nm = norm(p ? p.name : ing.name);
    const sea = isSeasonal(nm, season);
    const produce = p ? (p.cat === 'Овощи и зелень' || p.cat === 'Фрукты и ягоды') : (sea || Object.keys(SEASONAL).some(s => isSeasonal(nm, s)));
    if (!produce) continue;
    if (YEAR_ROUND.test(nm) && !sea) continue;
    all.add(nm); if (sea) items.add(p ? p.name : ing.name);
  }
  return { score: all.size ? items.size / all.size : 0, items: [...items] };
}

/* ============ Отметки: любимое / приготовлено ============ */
function toggleFav(id) { const r = recipeById(id); if (!r) return false; r.fav = !r.fav; save(); return r.fav; }
function markCooked(id, d) { const r = recipeById(id); if (!r) return; r.cooked = (r.cooked || 0) + 1; r.lastCooked = dateKey(d || new Date()); save(); }
function resetCooked(id) { const r = recipeById(id); if (!r) return; r.cooked = 0; delete r.lastCooked; save(); }

/* ============ Подбор блюд: холодильник + (по желанию) сезон ============ */
function fridgeScore(r, have) {
  const need = [...aggregate((r.ingredients || []).map(i => ({ name: i.name, amount: i.amount, unit: i.unit }))).values()].filter(e => !isStaple(e));
  if (!need.length) return null;
  let sum = 0; const missing = [];
  for (const e of need) {
    const h = have.get(e.key);
    let c = 0;
    if (h) {
      if (!(h.g > 0) && !(h.cnt > 0)) c = 1; // в холодильнике «есть», количество не указано
      else if (e.g > 0) c = h.g > 0 ? Math.min(1, h.g / e.g) : 0.6;
      else if (e.cnt > 0) c = h.cnt > 0 ? Math.min(1, h.cnt / e.cnt) : 0.6;
      else c = 1;
    }
    sum += c;
    if (c < 0.99) missing.push({ name: e.name, qty: fmtQty({ ...e, g: Math.max(0, e.g - (h ? h.g : 0)), cnt: Math.max(0, e.cnt - (h ? h.cnt : 0)) }), partial: c > 0 });
  }
  return { score: sum / need.length, missing };
}
// opts: { season: bool, filter: ''|'fav'|'new', date }
function rankSuggestions(opts) {
  opts = opts || {};
  const have = fridgeMap(), hasFridge = S.fridge.length > 0, season = opts.season ? seasonOfDate(opts.date) : null, out = [];
  for (const r of S.recipes) {
    if (opts.filter === 'fav' && !r.fav) continue;
    if (opts.filter === 'new' && r.cooked > 0) continue;
    const f = hasFridge ? fridgeScore(r, have) : null, se = season ? recipeSeason(r, season) : null;
    const fs = f ? f.score : 0;
    if (hasFridge && fs <= 0) continue;
    if (!hasFridge && !(se && se.score > 0)) continue;
    const total = (hasFridge ? (se ? 0.7 * fs + 0.3 * se.score : fs) : se.score) + (r.fav ? 0.03 : 0);
    out.push({ r, score: fs, total, missing: f ? f.missing : [], season: se, kb: recipeKbju(r).per });
  }
  out.sort((a, b) => b.total - a.total || a.missing.length - b.missing.length || a.kb.k - b.kb.k);
  return out;
}
function rankByFridge() { return rankSuggestions({}); }

/* ============ Авторазделы и автотеги ============ */
const SECTIONS = MEALS.map(m => m[2]);
const QUICK_MIN = 30;
const RE_SOUP = /суп(?!ер)|борщ|(^| )щи( |$)|солянк|рассольник|(^| )уха( |$)|окрошк/;
const RE_BREAKFAST = /(^| )каш[аиу]|овсян|гранол|мюсли|сырник|омлет|яичниц|ска?р[эе]мбл|шакшук|блин|оладь|панкейк|вафл|тост|глазунь|пашот|бенедикт|творожн\S* запеканк|запеканк\S* .*творо/;
const RE_SNACK = /смузи|сэндвич|сендвич|бутерброд|брускетт|тост|хумус|паштет|намазк|печенье|маффин|кекс|батончик|десерт|коктейл|парфе|чипс/;
const RE_SALAD = /салат|(^| )боул/;
const RE_MAIN = /плов|паста|спагетти|ризотто|котлет|тефтел|гуляш|рагу|жаркое|стейк|курин|курица|индейк|говядин|свинин|рыб|лосос|треск|кревет/;

function minutesOf(time) {
  const s = norm(time).replace(',', '.');
  const h = /(\d+(?:\.\d+)?)\s*ч/.exec(s), m = /(\d+)\s*мин/.exec(s);
  if (h || m) return (h ? h[1] * 60 : 0) + (m ? +m[1] : 0);
  return parseFloat(s) || 0;
}
function guessSections(r) {
  const n = norm(r.name);
  if (RE_SOUP.test(n)) return ['обед'];
  const out = [];
  if (RE_BREAKFAST.test(n)) out.push('завтрак');
  if (RE_SNACK.test(n)) out.push('перекус');
  if (out.length) return out;
  if (RE_SALAD.test(n) || RE_MAIN.test(n)) return ['обед', 'ужин'];
  return [];
}
// Разделы добавляются, только если не задано ни одного: ручной выбор важнее
function autoTags(r, fallback) {
  const tags = new Set(r.tags || []);
  if (!SECTIONS.some(s => tags.has(s))) {
    let found = guessSections(r);
    if (!found.length && fallback) found = [fallback];
    if (!found.length) {
      const meat = (r.ingredients || []).some(i => (findProduct(i.name) || {}).cat === 'Мясо и рыба');
      found = meat || recipeKbju(r).per.k >= 250 ? ['обед', 'ужин'] : ['перекус'];
    }
    found.forEach(s => tags.add(s));
  }
  const min = minutesOf(r.time);
  if (min > 0 && min <= QUICK_MIN) tags.add('быстро');
  if (/(^| )каш[аиу]|овсянк/.test(norm(r.name))) tags.add('каши');
  r.tags = [...tags];
  return r;
}
// Каждый новый рецепт обрабатывается один раз, дальше ваши правки не перезаписываются
function tagNewRecipes() {
  S.tagged = S.tagged || {};
  for (const r of S.recipes || []) {
    if (S.tagged[r.id]) continue;
    autoTags(r);
    S.tagged[r.id] = 1;
  }
}

/* ============ Импорт рецептов в «книжном» формате ============ */
// Формат: { recipes: [{ title, time_min, nutrition:{kcal,protein,fat,carbs}, ingredients:[{name, amount:"3 шт. (180 г)"}], steps:[], tips, variations }] }
const NAME_MAP = [
  [/^яйц/, 'Яйцо куриное'], [/шампиньон/, 'Грибы шампиньоны'], [/^лук$/, 'Лук репчатый'], [/лук зелен|зелен\S* лук/, 'Лук зелёный'],
  [/оливков/, 'Масло оливковое'], [/подсолнечн/, 'Масло подсолнечное'], [/сливочн\S* масл|масло сливочн/, 'Сливочное масло'],
  [/цельнозерн\S* хлеб|хлеб\S* цельнозерн/, 'Хлеб цельнозерновой'], [/козий сыр|козьего/, 'Козий сыр'], [/крем-?сыр|сливочный сыр/, 'Крем-сыр'],
  [/брынз/, 'Брынза'], [/пармезан/, 'Пармезан'], [/(^|\s)сыр/, 'Сыр твёрдый'], [/греческ\S* йогурт/, 'Йогурт греческий'],
  [/лимонн\S* сок|сок лимон/, 'Лимонный сок'], [/черри/, 'Помидоры черри'], [/микс\S* салат|салатн\S* микс/, 'Микс салата'],
  [/слабосол\S* лосос|лосос\S* слабосол/, 'Лосось слабосолёный'], [/бальзамик|бальзамическ/, 'Бальзамический уксус'],
  [/соус чили|чили\S* соус/, 'Соус чили сладкий'], [/пассат|томатный соус/, 'Томатный соус (пассата)'], [/индейк/, 'Индейка филе'],
  [/свекл/, 'Свёкла'], [/ветчин/, 'Ветчина'], [/^(черный )?перец( черный)?( молотый)?$|перец черный/, 'Перец чёрный молотый'],
  [/^молоко/, 'Молоко 2.5%'], [/паприк/, 'Паприка'], [/чеснок сушен|сушеный чеснок/, 'Чеснок сушёный'], [/кумин|зира/, 'Кумин'],
  [/чили\S* хлоп|хлоп\S* чили/, 'Чили хлопья'], [/^соль/, 'Соль']
];
function cleanIngName(s) {
  s = String(s).replace(/\([^)]*\)/g, ' ').replace(/(\d),(\d)/g, '$1.$2').split(/\s+или\s+|\s+\/\s+/)[0].replace(/^\s*свежи[йе]\s+/i, '').replace(/\s+/g, ' ').trim();
  const n = norm(s);
  for (const [re, name] of NAME_MAP) if (re.test(n)) return name;
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function num(s) { s = String(s).replace(',', '.'); if (/^\d+\/\d+$/.test(s)) { const [a, b] = s.split('/'); return a / b; } return parseFloat(s); }
const NUMRE = '(\\d+(?:[.,]\\d+)?(?:/\\d+)?)';
// "3 шт. (180 г)" -> {amount:180, unit:'г'}; яйца остаются в штуках; "по вкусу" -> null
function parseBookAmount(str, name) {
  const s = String(str || '').toLowerCase().replace(/ё/g, 'е');
  if (!s.trim() || /по вкусу/.test(s)) return null;
  let m;
  if (/^яйц/.test(norm(name)) && (m = new RegExp(NUMRE + '\\s*шт').exec(s))) return { amount: num(m[1]), unit: 'шт' };
  if ((m = new RegExp(NUMRE + '(?:\\s*[–-]\\s*' + NUMRE + ')?\\s*(кг|гр|г|мл|л)(?![а-я])').exec(s))) {
    let a = m[2] ? (num(m[1]) + num(m[2])) / 2 : num(m[1]);
    const u = m[3];
    if (u === 'кг') return { amount: a * 1000, unit: 'г' };
    if (u === 'л') return { amount: a * 1000, unit: 'мл' };
    return { amount: a, unit: u === 'мл' ? 'мл' : 'г' };
  }
  if ((m = new RegExp(NUMRE + '\\s*ст\\.?\\s*л').exec(s))) return { amount: num(m[1]), unit: 'ст.л.' };
  if ((m = new RegExp(NUMRE + '\\s*ч\\.?\\s*л').exec(s))) return { amount: num(m[1]), unit: 'ч.л.' };
  if ((m = new RegExp(NUMRE + '\\s*шт').exec(s))) return { amount: num(m[1]), unit: 'шт' };
  if ((m = new RegExp(NUMRE + '\\s*зубчик').exec(s))) return { amount: num(m[1]) * 4, unit: 'г' };
  if ((m = new RegExp(NUMRE + '\\s*ломтик').exec(s))) return { amount: num(m[1]) * 30, unit: 'г' };
  return null;
}
function convertBookRecipe(b) {
  const ings = [];
  for (const i of b.ingredients || []) {
    const raw = String(i.name || '').trim(), amt = String(i.amount || '');
    if (!raw) continue;
    if (/^специи/i.test(raw)) { // «соль 2 г, перец чёрный 0,5 г, ...» -> отдельные ингредиенты
      for (const part of amt.split(/,\s+/)) {
        const m = /^(.+?)\s+(\d+(?:[.,]\d+)?)\s*(г|мл)/i.exec(part.trim());
        if (m) ings.push({ name: cleanIngName(m[1]), amount: num(m[2]), unit: m[3].toLowerCase() });
        else if (part.trim()) ings.push({ name: cleanIngName(part.trim()) });
      }
      continue;
    }
    const a = parseBookAmount(amt, raw);
    const names = !a && raw.includes(',') ? raw.split(/\s*,\s*/) : [raw]; // «Соль, перец — по вкусу»
    for (const nm of names) ings.push(a ? { name: cleanIngName(nm), amount: a.amount, unit: a.unit } : { name: cleanIngName(nm) });
  }
  const tags = Array.isArray(b.tags) ? b.tags.slice() : [];
  if (ings.some(x => /^яйц/.test(norm(x.name)))) tags.push('яйца');
  const k = b.nutrition || {};
  const rec = {
    name: b.title || b.name, servings: b.servings || 1, time: b.time_min ? b.time_min + ' мин' : (b.time || ''), tags: [...new Set(tags)],
    steps: b.steps || [], note: [b.tips, b.variations ? 'Вариации: ' + b.variations : ''].filter(Boolean).join('\n'), ingredients: ings
  };
  if (Array.isArray(b.photos) && b.photos.length) rec.photos = b.photos; // в приложении data-URL заменяются на id (ui.js)
  if (+k.kcal > 0) rec.book = { k: +k.kcal, p: +k.protein || 0, f: +k.fat || 0, c: +k.carbs || 0 };
  return rec;
}

/* ============ Импорт / экспорт ============ */
function cleanRecipe0(x) {
  if (!x || !x.name) return null;
  return {
    id: uid(), name: String(x.name).trim(),
    servings: Math.max(1, parseInt(x.servings) || 1),
    time: x.time ? String(x.time) : '',
    tags: (Array.isArray(x.tags) ? x.tags : String(x.tags || '').split(',')).map(t => norm(t)).filter(Boolean),
    steps: Array.isArray(x.steps) ? x.steps.join('\n') : String(x.steps || ''),
    note: x.note ? String(x.note) : '',
    ingredients: (x.ingredients || []).filter(i => i && i.name).map(i => ({ name: String(i.name).trim(), amount: parseAmount(i.amount), unit: normUnit(i.unit || 'г') }))
  };
}
// Фото в импортируемом рецепте: массив data:image/... (в приложении они заменяются на id в IndexedDB)
function cleanRecipe(x) {
  const r = cleanRecipe0(x);
  if (r && Array.isArray(x.photos)) { const p = x.photos.filter(s => typeof s === 'string' && s); if (p.length) r.photos = p; }
  if (r && x.book && +x.book.k > 0) r.book = { k: +x.book.k, p: +x.book.p || 0, f: +x.book.f || 0, c: +x.book.c || 0 };
  if (r && x.fav) r.fav = true;
  if (r && +x.cooked > 0) { r.cooked = Math.floor(+x.cooked); if (x.lastCooked) r.lastCooked = String(x.lastCooked); }
  return r;
}
function importData(obj) {
  if (!obj || typeof obj !== 'object') throw new Error('Неверный файл');
  if (Array.isArray(obj.recipes) && obj.recipes.some(r => r && r.title && !r.name)) obj = { ...obj, recipes: obj.recipes.map(r => (r && r.title && !r.name ? convertBookRecipe(r) : r)) };
  let np = 0, nr = 0, ur = 0;
  if (obj.full && obj.products) {
    S = obj; load(); save(); return { full: true };
  }
  for (const p of obj.products || []) {
    if (!p || !p.name) continue;
    const n = norm(p.name);
    const row = { name: String(p.name).trim(), kcal: +p.kcal || 0, p: +p.p || 0, f: +p.f || 0, c: +p.c || 0, cat: CATS.includes(p.cat) ? p.cat : 'Прочее', pc: +p.pc || 0 };
    const ex = S.products.find(q => norm(q.name) === n);
    if (ex) Object.assign(ex, row); else { S.products.push({ id: uid(), ...row }); np++; }
  }
  for (const x of obj.recipes || []) {
    if (x && x.name && !x.ingredients && Array.isArray(x.photos) && x.photos.length) { // только фото к уже загруженному рецепту
      const ph = S.recipes.find(q => norm(q.name) === norm(x.name));
      if (ph) { ph.photos = x.photos; ur++; }
      continue;
    }
    const r = cleanRecipe(x); if (!r) continue;
    const ex = S.recipes.find(q => norm(q.name) === norm(r.name));
    if (ex) { r.id = ex.id; r.tags = ex.tags; Object.assign(ex, r); ur++; } // ваши правки тегов сохраняются
    else { S.recipes.push(r); nr++; }
  }
  save();
  return { np, nr, ur };
}
function exportData() { return JSON.stringify({ app: 'menuapp', full: true, ...S }, null, 1); }

/* ============ Тестовый экспорт для Node ============ */
if (typeof module !== 'undefined') {
  module.exports = { setState: s => { S = s; }, getState: () => S, defaultState, norm, findProduct, grams, recipeKbju, aggregate, fmtQty, shoppingList, rankByFridge,
    addToFridge, consumeFromFridge, importData, convertBookRecipe, parseBookAmount, cleanIngName, rankSuggestions, seasonOfDate, isSeasonal, recipeSeason, toggleFav, markCooked, resetCooked, recipeById, cleanRecipe, mondayOf, dateKey, addDays, dayKbju, dayPlan, load, autoTags };
}
