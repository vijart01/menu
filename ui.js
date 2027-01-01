/* Интерфейс. Использует функции и состояние из app.js */
'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let tab = 'menu', weekStart = (() => { const n = new Date(), m = mondayOf(n); return n.getDay() === 0 ? addDays(m, 7) : m; })(), recQ = '', recTag = '', prodQ = '', useFridge = true, installEvt = null;
let formPhotos = [], recFlt = '';
let detailId = null, detailServ = 1, pickCtx = null, pendingRecipe = null, modalPushed = false;

/* ---------- фото (хранятся в IndexedDB, в рецепте только id) ---------- */
const photoCache = new Map();
let _db = null;
function idb() {
  if (_db) return _db;
  _db = new Promise((res, rej) => {
    if (typeof indexedDB === 'undefined') return rej(new Error('no idb'));
    const q = indexedDB.open('menuapp-photos', 1);
    q.onupgradeneeded = () => q.result.createObjectStore('p');
    q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
  });
  return _db;
}
function idbOp(mode, fn) { return idb().then(db => new Promise((res, rej) => { const tx = db.transaction('p', mode); fn(tx.objectStore('p')); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); })); }
function putPhoto(id, data) { photoCache.set(id, data); return idbOp('readwrite', s => s.put(data, id)); }
function delPhoto(id) { photoCache.delete(id); return idbOp('readwrite', s => s.delete(id)).catch(() => {}); }
function loadPhotos() {
  return idb().then(db => new Promise(res => {
    const tx = db.transaction('p'), c = tx.objectStore('p').openCursor();
    c.onsuccess = () => { const cur = c.result; if (cur) { photoCache.set(cur.key, cur.value); cur.continue(); } };
    tx.oncomplete = () => res(); tx.onerror = () => res();
  })).catch(() => {});
}
function gcPhotos() { const used = new Set(S.recipes.flatMap(r => r.photos || [])); for (const id of [...photoCache.keys()]) if (!used.has(id)) delPhoto(id); }
function clearPhotos() { for (const id of [...photoCache.keys()]) delPhoto(id); }
function readPhoto(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1000 / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', 0.75));
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('bad image')); };
    img.src = url;
  });
}
async function addPhotos(files) {
  let n = 0;
  for (const f of files) {
    try {
      const d = await readPhoto(f), id = uid();
      try { await putPhoto(id, d); } catch (e) { toast('Фото может не сохраниться после закрытия приложения'); }
      formPhotos.push(id); n++;
    } catch (e) { toast('Не удалось обработать фото'); }
  }
  if (n) drawFormPhotos();
}
function drawFormPhotos() {
  const b = $('#f_photos'); if (!b) return;
  b.innerHTML = formPhotos.length ? `<div class="pgrid">${formPhotos.map(id => `<div class="pth"><img src="${photoCache.get(id) || ''}" alt=""><button type="button" data-a="rmPhoto" data-id="${id}">✕</button></div>`).join('')}</div>` : '<div class="mu" style="margin-bottom:6px">Фото пока нет</div>';
}
function thumb(r) { const d = (r.photos || []).map(id => photoCache.get(id)).find(Boolean); return d ? `<img class="th" src="${d}" alt="">` : ''; }
function gallery(r) { const ds = (r.photos || []).map(id => photoCache.get(id)).filter(Boolean); return ds.length ? `<div class="gal">${ds.map(d => `<img src="${d}" alt="">`).join('')}</div>` : ''; }

function badges(r) { return (r.fav ? '♥ ' : '') + (r.cooked > 0 ? '✔ ' : ''); }
function times(n) { const a = n % 10, b = n % 100; return n + (a >= 2 && a <= 4 && (b < 10 || b >= 20) ? ' раза' : ' раз'); }
function flagOk(r) { return !recFlt || (recFlt === 'fav' ? r.fav : recFlt === 'cooked' ? r.cooked > 0 : !(r.cooked > 0)); }

/* ---------- мелкие помощники ---------- */
function toast(t) { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toast._t); toast._t = setTimeout(() => { el.hidden = true; }, 2200); }
function modal(html) {
  $('#sheet').innerHTML = html; $('#modal').hidden = false; $('#sheet').scrollTop = 0;
  if (!modalPushed) { history.pushState({ m: 1 }, ''); modalPushed = true; }
}
function closeModal() {
  $('#modal').hidden = true; $('#sheet').innerHTML = '';
  if (modalPushed) { modalPushed = false; history.back(); }
}
function chips(k) {
  return `<div class="kbju"><i class="k">${Math.round(k.k)} ккал</i><i>Б ${fmtNum(k.p)}</i><i>Ж ${fmtNum(k.f)}</i><i>У ${fmtNum(k.c)}</i></div>`;
}
function unitOptions(sel) { return UNITS.map(u => `<option${u === sel ? ' selected' : ''}>${u}</option>`).join(''); }
function refreshDatalist() {
  let dl = $('#plist');
  if (!dl) { dl = document.createElement('datalist'); dl.id = 'plist'; document.body.appendChild(dl); }
  dl.innerHTML = S.products.map(p => `<option value="${esc(p.name)}">`).join('');
}
function weekNav() {
  const e = addDays(weekStart, 6);
  return `<div class="row" style="margin-bottom:6px"><button class="btn sec sm" data-a="wk" data-d="-7">‹</button><div class="sp b" style="text-align:center">${fmtDay(weekStart)} – ${fmtDay(e)}</div><button class="btn sec sm" data-a="wk" data-d="7">›</button></div>`;
}

/* ---------- отрисовка ---------- */
function render() {
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab || (tab === 'products' && b.dataset.tab === 'more')));
  const titles = { menu: 'Меню на неделю', shop: 'Список покупок', recipes: 'Рецепты', fridge: 'Холодильник', more: 'Ещё', products: 'Продукты и КБЖУ' };
  $('#title').textContent = titles[tab];
  $('#topActions').innerHTML = tab === 'recipes' ? '<button class="ib" data-a="newRecipe">＋ Рецепт</button>' : tab === 'products' ? '<button class="ib" data-a="newProduct">＋ Продукт</button>' : '';
  $('#view').innerHTML = ({ menu: viewMenu, shop: viewShop, recipes: viewRecipes, fridge: viewFridge, more: viewMore, products: viewProducts })[tab]();
  if (tab === 'recipes') fillRecipeList();
  if (tab === 'products') fillProducts();
}

/* ----- Меню ----- */
function viewMenu() {
  let h = weekNav() + `<div class="hl"><button class="btn sec" data-a="autofill">🎲 Заполнить пустое</button><button class="btn red" data-a="clearweek">Очистить неделю</button></div>`;
  const target = (S.settings && S.settings.kcal) || 0, today = dateKey(new Date());
  if (!S.recipes.length) h += `<div class="card mu">Сначала добавьте рецепты: вкладка «Рецепты» → «＋ Рецепт» или «Ещё» → «Импорт».</div>`;
  for (let i = 0; i < 7; i++) {
    const d = addDays(weekStart, i), k = dateKey(d), plan = S.menu[k] || { b: [], l: [], d: [], s: [] }, kb = dayKbju(k);
    const over = target && kb.k > target * 1.1;
    h += `<div class="day"><h3><span>${DAYS[i]}, ${fmtDay(d)}${k === today ? ' · сегодня' : ''}</span><span class="mu"${over ? ' style="color:var(--or)"' : ''}>${kb.k ? `${Math.round(kb.k)} ккал · Б${Math.round(kb.p)} Ж${Math.round(kb.f)} У${Math.round(kb.c)}` : ''}</span></h3><div class="card">`;
    for (const m of MEALS) {
      h += `<div class="slot"><div class="lbl">${m[1]}</div><div class="sp">`;
      (plan[m[0]] || []).forEach((it, idx) => {
        const r = recipeById(it.rid); if (!r) return;
        const per = recipeKbju(r).per, s = it.serv || 1;
        h += `<div class="row" style="padding:3px 0"><div class="sp"><a class="b" data-a="openR" data-id="${r.id}">${badges(r)}${esc(r.name)}</a><div class="mu">${Math.round(per.k * s)} ккал</div></div>
          <button class="btn sec sm" data-a="serv" data-k="${k}" data-m="${m[0]}" data-i="${idx}" data-d="-1">−</button><span class="b">${fmtNum(s)}</span>
          <button class="btn sec sm" data-a="serv" data-k="${k}" data-m="${m[0]}" data-i="${idx}" data-d="1">+</button>
          <button class="btn red sm" data-a="rmItem" data-k="${k}" data-m="${m[0]}" data-i="${idx}">✕</button></div>`;
      });
      h += `<a class="add" data-a="addSlot" data-k="${k}" data-m="${m[0]}">＋ добавить</a></div></div>`;
    }
    h += `</div></div>`;
  }
  return h;
}
function pickRecipe(k, m) {
  pickCtx = { k, m };
  const mn = MEALS.find(x => x[0] === m)[1];
  modal(`<h2>${mn} · ${fmtDay(new Date(k + 'T12:00:00'))}</h2><input id="pickq" placeholder="Поиск рецепта" autocomplete="off"><div id="plst" style="margin-top:10px"></div><button class="btn sec full" data-a="closeModal">Отмена</button>`);
  fillPick('');
}
function fillPick(q) {
  const m = pickCtx.m, tag = MEALS.find(x => x[0] === m)[2], n = norm(q);
  const list = S.recipes.filter(r => !n || norm(r.name).includes(n)).sort((a, b) => ((b.tags || []).includes(tag) ? 1 : 0) - ((a.tags || []).includes(tag) ? 1 : 0) || a.name.localeCompare(b.name, 'ru'));
  $('#plst').innerHTML = list.length ? list.map(r => `<div class="card" data-a="pickDo" data-id="${r.id}"><div class="b">${badges(r)}${esc(r.name)}</div>${chips(recipeKbju(r).per)}</div>`).join('') : '<div class="empty">Ничего не найдено</div>';
}

/* ----- Покупки ----- */
function shopText() {
  const list = shoppingList(weekStart, useFridge); let t = 'Список покупок (' + fmtDay(weekStart) + ' – ' + fmtDay(addDays(weekStart, 6)) + ')\n', cat = '';
  for (const e of list) { if (e.cat !== cat) { cat = e.cat; t += '\n' + cat + ':\n'; } t += '• ' + e.name + ' — ' + fmtQty(e) + '\n'; }
  const ex = S.shop.extra.filter(x => !x.done);
  if (ex.length) t += '\nДругое:\n' + ex.map(x => '• ' + x.text).join('\n') + '\n';
  return t;
}
function viewShop() {
  const wk = dateKey(weekStart), list = shoppingList(weekStart, useFridge);
  let h = weekNav() + `<label class="row" style="margin:4px 0 10px;color:var(--tx);font-size:15px"><input type="checkbox" style="width:22px;height:22px" data-a="togFridge" ${useFridge ? 'checked' : ''}> Вычесть продукты из холодильника</label>`;
  if (!weekEntries(weekStart).length) h += `<div class="empty">В меню этой недели пока нет блюд.<br>Добавьте их на вкладке «Меню».</div>`;
  let cat = '';
  for (const e of list) {
    if (e.cat !== cat) { cat = e.cat; h += `<div class="cat">${esc(cat)}</div>`; }
    const done = !!S.shop.checked[wk + '|' + e.key];
    h += `<label class="check${done ? ' done' : ''}"><input type="checkbox" data-a="chk" data-key="${esc(wk + '|' + e.key)}" ${done ? 'checked' : ''}><span class="sp t">${esc(e.name)}</span><span class="mu">${esc(fmtQty(e))}</span></label>`;
  }
  h += `<div class="cat">Другое</div>`;
  for (const x of S.shop.extra) h += `<div class="check${x.done ? ' done' : ''}"><input type="checkbox" data-a="chkx" data-id="${x.id}" ${x.done ? 'checked' : ''}><span class="sp t">${esc(x.text)}</span><button class="btn red sm" data-a="rmx" data-id="${x.id}">✕</button></div>`;
  h += `<div class="row" style="margin:8px 0"><input id="xin" placeholder="Добавить своё (например, хлеб)" class="sp"><button class="btn sm" data-a="addx">＋</button></div>`;
  h += `<div class="hl" style="margin-top:14px"><button class="btn sec" data-a="copyShop">Копировать</button><button class="btn sec" data-a="shareShop">Поделиться</button></div>
    <button class="btn full" style="margin-bottom:8px" data-a="bought">✔ Купленное → в холодильник</button>
    <button class="btn red full" data-a="uncheck">Снять все отметки</button>`;
  return h;
}

/* ----- Рецепты ----- */
function viewRecipes() { return `<input id="rq" placeholder="Поиск рецепта" value="${esc(recQ)}" autocomplete="off" style="margin-bottom:8px"><div class="chips" id="rflt"></div><div class="chips" id="rtags"></div><div id="rlist"></div>`; }
function tagLabels(r) {
  const tags = r.tags || [];
  const sorted = [...SECTIONS.filter(s => tags.includes(s)), ...tags.filter(t => !SECTIONS.includes(t))];
  return sorted.length ? `<div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:6px">${sorted.map(t => `<span style="border:1px solid var(--bd);border-radius:10px;padding:1px 8px;font-size:12px;color:var(--mu)">${esc(t)}</span>`).join('')}</div>` : '';
}
function fillRecipeList() {
  const tags = [...new Set(S.recipes.flatMap(r => r.tags || []))].sort();
  $('#rflt').innerHTML = [['', 'Все'], ['fav', '♥ Любимые'], ['cooked', '✔ Готовил'], ['new', 'Ещё не готовил']].map(([v, l]) => `<button class="chip${recFlt === v ? ' on' : ''}" data-a="flt" data-v="${v}">${l}</button>`).join('');
  $('#rtags').innerHTML = tags.length ? `<button class="chip${recTag ? '' : ' on'}" data-a="tag" data-t="">Все</button>` + tags.map(t => `<button class="chip${recTag === t ? ' on' : ''}" data-a="tag" data-t="${esc(t)}">${esc(t)}</button>`).join('') : '';
  const n = norm(recQ);
  const list = S.recipes.filter(r => (!n || norm(r.name).includes(n) || (r.ingredients || []).some(i => norm(i.name).includes(n))) && (!recTag || (r.tags || []).includes(recTag)) && flagOk(r)).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  if (!list.length) { $('#rlist').innerHTML = `<div class="empty">${S.recipes.length ? 'Ничего не найдено' : 'Рецептов пока нет.<br>Нажмите «＋ Рецепт» вверху или загрузите файл в разделе «Ещё» → «Импорт».'}</div>`; return; }
  $('#rlist').innerHTML = list.map(r => {
    const kb = recipeKbju(r);
    return `<div class="card rc" data-a="openR" data-id="${r.id}">${thumb(r)}<div class="sp"><div class="b">${badges(r)}${esc(r.name)}</div><div class="mu">${r.time ? esc(r.time) + ' · ' : ''}${r.servings} порц. · на порцию:</div>${chips(kb.per)}${tagLabels(r)}${kb.missing.length ? `<div class="warn">⚠ КБЖУ неполное: нет данных по «${esc(kb.missing.slice(0, 3).join('», «'))}»${kb.missing.length > 3 ? ' и др.' : ''}</div>` : ''}</div></div>`;
  }).join('');
}
function recipeDetail(id, serv) {
  const r = recipeById(id); if (!r) return;
  detailId = id; detailServ = serv || r.servings;
  const kb = recipeKbju(r), f = detailServ / Math.max(1, r.servings);
  const ings = (r.ingredients || []).map(i => `<div class="row" style="padding:4px 0;border-bottom:1px solid var(--bd)"><span class="sp">${esc(i.name)}</span><span class="b">${i.amount > 0 ? fmtNum(i.amount * f) + ' ' + esc(i.unit) : 'по вкусу'}</span></div>`).join('');
  const steps = String(r.steps || '').split('\n').filter(s => s.trim()).map((s, n) => `<div class="step"><b>${n + 1}.</b> ${esc(s.replace(/^\s*\d+[.)]\s*/, ''))}</div>`).join('');
  modal(`<h2>${esc(r.name)}</h2>${gallery(r)}<div class="mu">${r.time ? esc(r.time) + ' · ' : ''}${(r.tags || []).map(esc).join(', ')}</div>
    <div class="mu" style="margin-top:8px">КБЖУ на 1 порцию:</div>${chips(kb.per)}${r.book ? `<div class="mu" style="margin-top:4px">По данным книги (проверено): ${r.book.k} ккал · Б ${r.book.p} · Ж ${r.book.f} · У ${r.book.c}</div>` : ''}${kb.missing.length ? `<div class="warn">⚠ Не посчитано: ${esc(kb.missing.join(', '))}. Добавьте эти продукты в базу.</div>` : ''}
    <div class="row" style="margin:14px 0 4px"><div class="sp b">Ингредиенты на</div><button class="btn sec sm" data-a="dserv" data-d="-1">−</button><span class="b">${fmtNum(detailServ)} порц.</span><button class="btn sec sm" data-a="dserv" data-d="1">+</button></div>${ings}
    ${steps ? `<div class="b" style="margin:14px 0 4px">Приготовление</div>${steps}` : ''}${r.note ? `<div class="mu" style="margin-top:10px">${esc(r.note)}</div>` : ''}
    <div class="hl" style="margin-top:16px"><button class="btn${r.fav ? '' : ' sec'}" data-a="fav" data-id="${r.id}">${r.fav ? '♥ Любимое' : '♡ В любимое'}</button><button class="btn sec" data-a="done" data-id="${r.id}">✔ Приготовил</button></div>
    <div class="mu" style="margin-bottom:8px">${r.cooked > 0 ? `Приготовлено ${times(r.cooked)}${r.lastCooked ? ', последний раз ' + fmtDay(new Date(r.lastCooked + 'T12:00:00')) : ''} · <a data-a="undone" data-id="${r.id}" style="text-decoration:underline">сбросить</a>` : 'Ещё не готовили'}</div>
    <button class="btn full" style="margin-bottom:8px" data-a="toMenu" data-id="${r.id}">В меню</button>
    <div class="hl"><button class="btn sec" data-a="editRecipe" data-id="${r.id}">Изменить</button><button class="btn red" data-a="delRecipe" data-id="${r.id}">Удалить</button></div>
    <button class="btn sec full" data-a="closeModal">Закрыть</button>`);
}
function toMenuForm(id) {
  const days = [...Array(7)].map((_, i) => { const d = addDays(weekStart, i); return `<option value="${dateKey(d)}">${DAYS[i]}, ${fmtDay(d)}</option>`; }).join('');
  modal(`<h2>Добавить в меню</h2><label>День</label><select id="tm_d">${days}</select><label>Приём пищи</label><select id="tm_m">${MEALS.map(m => `<option value="${m[0]}">${m[1]}</option>`).join('')}</select>
    <label>Порций</label><input id="tm_s" type="number" min="0.5" step="0.5" value="1">
    <div class="hl" style="margin-top:14px"><button class="btn sec" data-a="openR" data-id="${id}">Назад</button><button class="btn" data-a="toMenuDo" data-id="${id}">Добавить</button></div>`);
}
function ingRow(i) {
  i = i || {};
  return `<div class="ing"><input class="i_n" list="plist" placeholder="Продукт" value="${esc(i.name || '')}" autocomplete="off"><input class="i_a" type="text" inputmode="decimal" placeholder="Кол." value="${i.amount > 0 ? esc(String(i.amount).replace('.', ',')) : ''}"><select class="i_u">${unitOptions(i.unit || 'г')}</select><button type="button" data-a="rmIng">✕</button></div>`;
}
function formTags() { return $('#f_tags').value.split(',').map(t => norm(t)).filter(Boolean); }
function drawTagButtons() {
  const box = $('#f_tagbtns'); if (!box) return;
  const on = formTags();
  const all = [...new Set([...SECTIONS, 'быстро', 'каши', ...S.recipes.flatMap(r => r.tags || []), ...on])];
  box.innerHTML = all.map(t => `<button type="button" class="chip${on.includes(t) ? ' on' : ''}" data-a="ftag" data-t="${esc(t)}">${esc(t)}</button>`).join('');
}
function recipeForm(id, draft) {
  const r = draft || recipeById(id) || { servings: 2, ingredients: [{}, {}, {}], tags: [] };
  formPhotos = (r.photos || []).slice();
  modal(`<h2>${id ? 'Редактировать рецепт' : 'Новый рецепт'}</h2>
    <label>Название</label><input id="f_name" value="${esc(r.name || '')}">
    <div class="row"><div class="sp"><label>Порций</label><input id="f_serv" type="number" min="1" value="${r.servings || 2}"></div><div class="sp"><label>Время</label><input id="f_time" placeholder="30 мин" value="${esc(r.time || '')}"></div></div>
    <label>Теги через запятую (завтрак, обед, ужин, перекус, быстро…)</label><input <label>Разделы и теги (нажмите на кнопку или впишите новый через запятую)</label><input id="f_tags" value="${esc((r.tags || []).join(', '))}">
    <div class="chips" id="f_tagbtns" style="flex-wrap:wrap;margin-top:8px"></div>
    <label>Ингредиенты — на весь рецепт</label><div id="f_ings">${(r.ingredients && r.ingredients.length ? r.ingredients : [{}]).map(ingRow).join('')}</div>
    <button type="button" class="btn sec sm" data-a="addIng">＋ Ингредиент</button>
    <div class="card" id="f_kb" style="margin-top:12px"></div>
    <label>Фото блюда</label><div id="f_photos"></div><button type="button" class="btn sec sm" data-a="addPhoto">📷 Добавить фото</button><input type="file" id="f_photo" accept="image/*" multiple hidden>
    <label>Приготовление (каждый шаг с новой строки)</label><textarea id="f_steps">${esc(r.steps || '')}</textarea>
    <div class="hl" style="margin-top:14px"><button class="btn sec" data-a="closeModal">Отмена</button><button class="btn" data-a="saveRecipe" data-id="${id || ''}">Сохранить</button></div>`);
  drawFormPhotos(); updateFormKbju(); drawTagButtons();
}
function readRecipeForm() {
  return {
    photos: formPhotos.slice(), name: $('#f_name').value.trim(), servings: Math.max(1, parseInt($('#f_serv').value) || 1), time: $('#f_time').value.trim(),
    tags: $('#f_tags').value.split(',').map(t => norm(t)).filter(Boolean), steps: $('#f_steps').value,
    ingredients: [...document.querySelectorAll('#f_ings .ing')].map(row => ({ name: row.querySelector('.i_n').value.trim(), amount: parseAmount(row.querySelector('.i_a').value), unit: row.querySelector('.i_u').value })).filter(i => i.name)
  };
}
function updateFormKbju() {
  const box = $('#f_kb'); if (!box) return;
  const r = readRecipeForm(), kb = recipeKbju(r);
  box.innerHTML = `<div class="mu">КБЖУ на 1 порцию (считается автоматически):</div>${chips(kb.per)}` +
    kb.missing.map(n => `<div class="warn">⚠ «${esc(n)}» нет в базе или не указан вес. <a data-a="newProductFor" data-name="${esc(n)}" style="text-decoration:underline">Добавить продукт</a></div>`).join('');
}

/* ----- Холодильник ----- */
function viewFridge() {
  let h = `<div class="card"><div class="row"><input id="fn" list="plist" placeholder="Продукт" class="sp" autocomplete="off"><input id="fa" type="text" inputmode="decimal" placeholder="Кол." style="width:76px"><select id="fu" style="width:84px">${unitOptions('г')}</select></div><button class="btn full" style="margin-top:8px" data-a="addFridge">Добавить в холодильник</button></div>`;
  const hasF = S.fridge.length > 0, season = !!S.settings.season, flt = S.settings.sugFilter || '';
  if (hasF) h += S.fridge.map(f => `<div class="check"><span class="sp">${esc(f.name)}</span><a class="b" data-a="editFridge" data-id="${f.id}">${f.amount > 0 ? fmtNum(f.amount) + ' ' + esc(f.unit) : 'есть'}</a><button class="btn red sm" data-a="rmFridge" data-id="${f.id}">✕</button></div>`).join('');
  h += `<div class="b" style="margin:20px 2px 8px;font-size:17px">Что можно приготовить</div>
    <label class="row" style="margin:4px 0 8px;color:var(--tx);font-size:15px"><input type="checkbox" style="width:22px;height:22px;flex:none" data-a="togSeason" ${season ? 'checked' : ''}><span>Учитывать сезонные продукты <span class="mu">(сейчас: ${SEASON_NAMES[seasonOfDate(new Date())]})</span></span></label>
    <div class="chips">${[['', 'Все блюда'], ['fav', '♥ Любимые'], ['new', 'Ещё не готовил']].map(([v, l]) => `<button class="chip${flt === v ? ' on' : ''}" data-a="sugFlt" data-v="${v}">${l}</button>`).join('')}</div>`;
  if (!hasF && !season) return h + `<div class="empty">Добавьте продукты, которые есть дома — приложение подскажет, что из них приготовить.<br>Или включите сезонные продукты — тогда блюда подберутся по времени года.<br>Купленное из списка покупок можно перенести сюда одной кнопкой.</div>`;
  const rank = rankSuggestions({ season, filter: flt }).slice(0, 20);
  if (!rank.length) h += `<div class="mu">Подходящих рецептов не нашлось${flt ? ' — попробуйте «Все блюда»' : ''}.</div>`;
  for (const x of rank) {
    const pc = Math.round(x.score * 100);
    h += `<div class="card" data-a="openR" data-id="${x.r.id}"><div class="row"><div class="sp b">${badges(x.r)}${esc(x.r.name)}</div>${hasF ? `<span class="b" style="color:${pc >= 99 ? 'var(--g)' : 'var(--mu)'}">${pc}%</span>` : ''}</div>${hasF ? `<div class="bar"><div style="width:${pc}%"></div></div>` : ''}${chips(x.kb)}
      ${x.season && x.season.items.length ? `<div class="mu" style="margin-top:4px">🌿 Сезонное: ${esc(x.season.items.slice(0, 5).join(', '))}</div>` : ''}
      ${hasF ? (x.missing.length ? `<div class="mu" style="margin-top:4px">Не хватает: ${esc(x.missing.slice(0, 6).map(m => m.name + (m.qty && m.qty !== 'по вкусу' ? ' (' + m.qty + ')' : '')).join(', '))}</div>` : '<div class="mu" style="margin-top:4px;color:var(--g)">Всё есть — можно готовить!</div>') : ''}</div>`;
  }
  return h;
}

/* ----- Ещё / Продукты ----- */
function viewMore() {
  return `<div class="card"><div class="b">Цель по калориям в день</div><div class="row" style="margin-top:6px"><input id="set_kcal" type="number" inputmode="numeric" value="${(S.settings && S.settings.kcal) || ''}" class="sp"><span class="mu">ккал</span></div><div class="mu" style="margin-top:4px">Если за день в меню больше цели на 10%, сумма выделится оранжевым.</div></div>
    <button class="btn sec full" style="margin-bottom:8px" data-a="goProducts">Продукты и КБЖУ (${S.products.length})</button>
    <button class="btn sec full" style="margin-bottom:8px" data-a="importPick">Импорт рецептов / резервной копии</button>
    <button class="btn sec full" style="margin-bottom:8px" data-a="export">Сохранить резервную копию</button>
    ${installEvt ? '<button class="btn full" style="margin-bottom:8px" data-a="install">Установить приложение</button>' : ''}
    <input type="file" id="imp" accept=".json,application/json" hidden>
    <div class="card mu" style="margin-top:12px">Все данные хранятся только в этом браузере на телефоне. Делайте резервную копию после крупных изменений: если очистить данные Chrome, рецепты пропадут.</div>
    <button class="btn red full" data-a="reset">Стереть все данные</button>`;
}
function viewProducts() { return `<button class="btn sec sm" data-a="back" style="margin-bottom:8px">‹ Назад</button><input id="prodq" placeholder="Поиск продукта" value="${esc(prodQ)}" autocomplete="off" style="margin-bottom:8px"><div id="prodlist"></div>`; }
function fillProducts() {
  const n = norm(prodQ), list = S.products.filter(p => !n || norm(p.name).includes(n)).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  $('#prodlist').innerHTML = (list.length ? '<div class="mu" style="margin:0 2px 6px">на 100 г / мл</div>' : '<div class="empty">Нет такого продукта. Добавьте его кнопкой «＋ Продукт».</div>') +
    list.map(p => `<div class="card" data-a="editProduct" data-id="${p.id}"><div class="b">${esc(p.name)}</div><div class="mu">${p.kcal} ккал · Б ${p.p} · Ж ${p.f} · У ${p.c}${p.pc ? ' · 1 шт ≈ ' + p.pc + ' г' : ''} · ${esc(p.cat)}</div></div>`).join('');
}
function productForm(id, name) {
  const p = (id && S.products.find(x => x.id === id)) || { name: name || '', kcal: '', p: '', f: '', c: '', cat: 'Прочее', pc: '' };
  const num = (i, label, v) => `<div class="sp"><label>${label}</label><input id="${i}" type="text" inputmode="decimal" value="${v === '' ? '' : esc(String(v).replace('.', ','))}"></div>`;
  modal(`<h2>${id ? 'Продукт' : 'Новый продукт'}</h2><label>Название</label><input id="p_name" value="${esc(p.name)}">
    <div class="mu" style="margin-top:10px">Пищевая ценность на 100 г (или мл)</div>
    <div class="row">${num('p_k', 'Ккал', p.kcal)}${num('p_p', 'Белки', p.p)}</div><div class="row">${num('p_f', 'Жиры', p.f)}${num('p_c', 'Углеводы', p.c)}</div>
    <label>Отдел магазина</label><select id="p_cat">${CATS.map(c => `<option${c === p.cat ? ' selected' : ''}>${c}</option>`).join('')}</select>
    <label>Вес одной штуки, г (необязательно — для яиц, луковиц и т. п.)</label><input id="p_pc" type="text" inputmode="decimal" value="${p.pc || ''}">
    <div class="hl" style="margin-top:14px"><button class="btn sec" data-a="${pendingRecipe ? 'cancelProduct' : 'closeModal'}">Отмена</button><button class="btn" data-a="saveProduct" data-id="${id || ''}">Сохранить</button></div>
    ${id ? `<button class="btn red full" data-a="delProduct" data-id="${id}">Удалить продукт</button>` : ''}`);
}

/* ---------- действия ---------- */
const ACT = {
  ftag: t => {
    const tags = formTags(), v = t.dataset.t;
    $('#f_tags').value = (tags.includes(v) ? tags.filter(x => x !== v) : [...tags, v]).join(', ');
    drawTagButtons();
  },
  flt: t => { recFlt = t.dataset.v; fillRecipeList(); },
  sugFlt: t => { S.settings.sugFilter = t.dataset.v; save(); render(); },
  togSeason: t => { S.settings.season = t.checked; save(); render(); },
  fav: t => { const f = toggleFav(t.dataset.id); toast(f ? 'Добавлено в любимые' : 'Убрано из любимых'); render(); recipeDetail(t.dataset.id, detailServ); },
  done: t => {
    const r = recipeById(t.dataset.id); markCooked(r.id);
    if (S.fridge.length && confirm('Списать использованные продукты из холодильника?')) { consumeFromFridge(r, detailServ / Math.max(1, r.servings)); save(); }
    toast('Отмечено: приготовлено'); render(); recipeDetail(r.id, detailServ);
  },
  undone: t => { resetCooked(t.dataset.id); render(); recipeDetail(t.dataset.id, detailServ); },
  closeModal: () => { closeModal(); if (!pendingRecipe) { formPhotos = []; gcPhotos(); } },
  addPhoto: () => $('#f_photo').click(),
  rmPhoto: t => { formPhotos = formPhotos.filter(id => id !== t.dataset.id); drawFormPhotos(); },
  wk: t => { weekStart = addDays(weekStart, +t.dataset.d); render(); },
  back: () => { tab = 'more'; render(); },
  goProducts: () => { tab = 'products'; render(); },
  tag: t => { recTag = t.dataset.t; fillRecipeList(); },

  addSlot: t => pickRecipe(t.dataset.k, t.dataset.m),
  pickDo: t => { const plan = dayPlan(pickCtx.k, true); plan[pickCtx.m].push({ rid: t.dataset.id, serv: 1 }); save(); closeModal(); render(); },
  serv: t => { const it = S.menu[t.dataset.k][t.dataset.m][+t.dataset.i]; it.serv = Math.max(0.5, (it.serv || 1) + (+t.dataset.d) * 0.5); save(); render(); },
  rmItem: t => { S.menu[t.dataset.k][t.dataset.m].splice(+t.dataset.i, 1); save(); render(); },
  clearweek: () => { if (!confirm('Очистить меню этой недели?')) return; for (let i = 0; i < 7; i++) delete S.menu[dateKey(addDays(weekStart, i))]; save(); render(); },
  autofill: () => {
    if (!S.recipes.length) return toast('Сначала добавьте рецепты');
    const used = new Set(weekEntries(weekStart).map(e => e.r.id)); let n = 0;
    for (let i = 0; i < 7; i++) for (const m of MEALS.slice(0, 3)) {
      const plan = dayPlan(dateKey(addDays(weekStart, i)), true); if (plan[m[0]].length) continue;
      const otherTags = MEALS.map(x => x[2]).filter(x => x !== m[2]);
      let pool = S.recipes.filter(r => (r.tags || []).includes(m[2]));
      if (!pool.length) pool = S.recipes.filter(r => !(r.tags || []).some(t => otherTags.includes(t)));
      if (!pool.length) pool = S.recipes;
      const fresh = pool.filter(r => !used.has(r.id)), src = fresh.length ? fresh : pool, pick = src[Math.floor(Math.random() * src.length)];
      plan[m[0]].push({ rid: pick.id, serv: 1 }); used.add(pick.id); n++;
    }
    save(); render(); toast('Добавлено блюд: ' + n);
  },

  openR: t => recipeDetail(t.dataset.id, t.dataset.id === detailId && !$('#modal').hidden ? detailServ : 0),
  dserv: t => recipeDetail(detailId, Math.max(1, detailServ + (+t.dataset.d))),
  toMenu: t => toMenuForm(t.dataset.id),
  toMenuDo: t => {
    const plan = dayPlan($('#tm_d').value, true); plan[$('#tm_m').value].push({ rid: t.dataset.id, serv: Math.max(0.5, parseAmount($('#tm_s').value) || 1) });
    save(); closeModal(); render(); toast('Добавлено в меню');
  },
  cooked: t => { const r = recipeById(t.dataset.id); consumeFromFridge(r, detailServ / Math.max(1, r.servings)); save(); toast('Продукты списаны из холодильника'); },
  newRecipe: () => recipeForm(''),
  editRecipe: t => recipeForm(t.dataset.id),
  delRecipe: t => {
    if (!confirm('Удалить рецепт?')) return;
    S.recipes = S.recipes.filter(r => r.id !== t.dataset.id);
    for (const k in S.menu) for (const m of MEALS) S.menu[k][m[0]] = (S.menu[k][m[0]] || []).filter(x => x.rid !== t.dataset.id);
    save(); closeModal(); render(); gcPhotos();
  },
  addIng: () => { $('#f_ings').insertAdjacentHTML('beforeend', ingRow()); },
  rmIng: t => { t.closest('.ing').remove(); updateFormKbju(); },
  saveRecipe: t => {
    const d = readRecipeForm(); if (!d.name) return toast('Введите название');
    if (t.dataset.id) Object.assign(recipeById(t.dataset.id), d); else S.recipes.push({ id: uid(), note: '', ...d });
    save(); closeModal(); render(); toast('Рецепт сохранён'); formPhotos = []; gcPhotos();
  },
  newProductFor: t => { const sb = $('[data-a="saveRecipe"]'); pendingRecipe = { id: sb ? sb.dataset.id : '', data: readRecipeForm() }; productForm('', t.dataset.name); },
  cancelProduct: () => { const p = pendingRecipe; pendingRecipe = null; recipeForm(p.id, p.data); },

  newProduct: () => productForm(''),
  editProduct: t => productForm(t.dataset.id),
  saveProduct: t => {
    const row = { name: $('#p_name').value.trim(), kcal: parseAmount($('#p_k').value), p: parseAmount($('#p_p').value), f: parseAmount($('#p_f').value), c: parseAmount($('#p_c').value), cat: $('#p_cat').value, pc: parseAmount($('#p_pc').value) };
    if (!row.name) return toast('Введите название');
    if (t.dataset.id) Object.assign(S.products.find(p => p.id === t.dataset.id), row); else S.products.push({ id: uid(), ...row });
    save(); refreshDatalist(); toast('Продукт сохранён');
    if (pendingRecipe) { const p = pendingRecipe; pendingRecipe = null; recipeForm(p.id, p.data); }
    else { closeModal(); render(); }
  },
  delProduct: t => { if (!confirm('Удалить продукт из базы?')) return; S.products = S.products.filter(p => p.id !== t.dataset.id); save(); refreshDatalist(); closeModal(); render(); },

  togFridge: t => { useFridge = t.checked; render(); },
  chk: t => { const k = t.dataset.key; if (t.checked) S.shop.checked[k] = 1; else delete S.shop.checked[k]; save(); t.closest('.check').classList.toggle('done', t.checked); },
  chkx: t => { const x = S.shop.extra.find(e => e.id === t.dataset.id); x.done = t.checked; save(); t.closest('.check').classList.toggle('done', t.checked); },
  rmx: t => { S.shop.extra = S.shop.extra.filter(e => e.id !== t.dataset.id); save(); render(); },
  addx: () => { const v = $('#xin').value.trim(); if (!v) return; S.shop.extra.push({ id: uid(), text: v, done: false }); save(); render(); },
  uncheck: () => { const wk = dateKey(weekStart); for (const k of Object.keys(S.shop.checked)) if (k.startsWith(wk + '|')) delete S.shop.checked[k]; S.shop.extra.forEach(x => { x.done = false; }); save(); render(); },
  copyShop: async () => { try { await navigator.clipboard.writeText(shopText()); toast('Список скопирован'); } catch (e) { prompt('Скопируйте список:', shopText()); } },
  shareShop: async () => { try { if (navigator.share) await navigator.share({ title: 'Список покупок', text: shopText() }); else await ACT.copyShop(); } catch (e) { /* отменено */ } },
  bought: () => {
    const wk = dateKey(weekStart); let n = 0;
    for (const e of shoppingList(weekStart, useFridge)) {
      const key = wk + '|' + e.key; if (!S.shop.checked[key]) continue;
      if (e.g > 0) addToFridge(e.name, Math.round(e.g), 'г'); if (e.cnt > 0) addToFridge(e.name, Math.ceil(e.cnt), 'шт');
      if (!(e.g > 0) && !(e.cnt > 0)) addToFridge(e.name, 0, 'г');
      delete S.shop.checked[key]; n++;
    }
    save(); render(); toast(n ? 'Перенесено в холодильник: ' + n : 'Сначала отметьте купленное');
  },

  addFridge: () => {
    const name = $('#fn').value.trim(); if (!name) return toast('Введите продукт');
    addToFridge(name, parseAmount($('#fa').value), $('#fu').value); save(); render();
  },
  editFridge: t => {
    const f = S.fridge.find(x => x.id === t.dataset.id), v = prompt('Сколько осталось (' + f.unit + ')? 0 — убрать', f.amount || '');
    if (v === null) return; const a = parseAmount(v);
    if (!a && String(v).trim() === '0') S.fridge = S.fridge.filter(x => x !== f); else f.amount = a;
    save(); render();
  },
  rmFridge: t => { S.fridge = S.fridge.filter(f => f.id !== t.dataset.id); save(); render(); },

  importPick: () => $('#imp').click(),
  export: () => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify({ ...JSON.parse(exportData()), photos: Object.fromEntries(photoCache) })], { type: 'application/json' }));
    a.download = 'menu-backup-' + dateKey(new Date()) + '.json'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  },
  install: async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; render(); },
  reset: () => { if (confirm('Стереть ВСЕ рецепты, меню и продукты на этом устройстве?') && confirm('Точно стереть? Это нельзя отменить.')) { localStorage.removeItem(KEY); clearPhotos(); load(); save(); refreshDatalist(); tab = 'menu'; render(); } }
};

/* ---------- события ---------- */
document.addEventListener('click', e => {
  if (e.target.id === 'modal') return closeModal();
  const t = e.target.closest('[data-a]'); if (!t) return;
  if (t.tagName === 'INPUT' && t.type === 'checkbox') return; // чекбоксы — в change
  const f = ACT[t.dataset.a]; if (f) { e.preventDefault(); f(t, e); }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.tagName === 'INPUT' && t.type === 'checkbox' && t.dataset.a && ACT[t.dataset.a]) return ACT[t.dataset.a](t, e);
  if (t.id === 'f_photo' && t.files.length) { addPhotos([...t.files]); t.value = ''; return; }
  if (t.id === 'set_kcal') { S.settings.kcal = parseInt(t.value) || 0; save(); toast('Сохранено'); }
  if (t.id === 'imp' && t.files[0]) {
    const file = t.files[0], rd = new FileReader();
    rd.onload = async () => {
      try {
        const obj = JSON.parse(rd.result), ph = obj.photos; delete obj.photos;
        let np = 0;
        if (!obj.full) for (const x of obj.recipes || []) if (x && Array.isArray(x.photos)) {
          const ids = [];
          for (const d of x.photos) if (typeof d === 'string' && d.startsWith('data:image')) { const id = uid(); await putPhoto(id, d).catch(() => {}); ids.push(id); np++; }
          x.photos = ids;
        }
        const res = importData(obj);
        if (np) gcPhotos();
        if (res.full && ph) { for (const [id, d] of Object.entries(ph)) await putPhoto(id, d).catch(() => {}); gcPhotos(); }
        refreshDatalist(); render();
        toast(res.full ? 'Резервная копия восстановлена' : `Рецептов добавлено: ${res.nr}, обновлено: ${res.ur}; продуктов: ${res.np}` + (np ? `; фото: ${np}` : ''));
      } catch (err) { toast('Не удалось прочитать файл'); }
    };
    rd.readAsText(file); t.value = '';
  }
});
document.addEventListener('input', e => {
  const id = e.target.id;
  if (id === 'rq') { recQ = e.target.value; fillRecipeList(); }
  else if (id === 'pickq') fillPick(e.target.value);
  else if (id === 'prodq') { prodQ = e.target.value; fillProducts(); }
  else if (e.target.closest && (e.target.closest('#f_ings') || id === 'f_serv')) updateFormKbju();
});
document.addEventListener('input', e => { if (e.target.id === 'f_tags') drawTagButtons(); });
$('#tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; tab = b.dataset.tab; render(); window.scrollTo(0, 0); });
window.addEventListener('popstate', () => { if (modalPushed) { modalPushed = false; $('#modal').hidden = true; $('#sheet').innerHTML = ''; } });
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; if (tab === 'more') render(); });

/* ---------- запуск ---------- */
load(); save(); refreshDatalist(); render();
loadPhotos().then(() => { gcPhotos(); if ($('#modal').hidden) render(); });
try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* не критично */ }
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
