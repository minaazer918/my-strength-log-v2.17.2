'use strict';
const LB = 0.45359237;
const TAG_GROUPS = [{name: 'Execution', tags: ['Good', 'Form issue']}, {name: 'Effort', tags: ['Easy', 'Medium', 'Hard']}, {name: 'Velocity', tags: ['Fast', 'Slow']}];
const TAGS = TAG_GROUPS.flatMap(g => g.tags);
const RPE_VALUES = ['', '6', '7', '8', '9', '10'];
const RIR_VALUES = ['', '0', '1', '2', '3', '4'];
const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const CATS = ['Squat', 'Hinge', 'Push', 'Pull', 'Core', 'Other'];
// exercise list (localStorage); each workout stores the exercise id
let XL = [];
try { XL = JSON.parse(ls('exercises') || '[]'); } catch (e) {}
XL = (Array.isArray(XL) ? XL : []).filter(e => e && /^[a-z0-9-]{1,40}$/.test(e.id) && typeof e.name === 'string');
const saveXL = () => ls('exercises', JSON.stringify(XL));
const NAME = new Proxy({}, {get: (_, k) => { const e = XL.find(x => x.id === k); return e && e.name; }});
// every exercise id used by a saved workout must be in the list (covers old squat/deadlift data, imports, lost list)
function ensure() {
  let ch = false;
  [...new Set(W.map(w => w.exercise))].forEach(id => {
    if (XL.some(e => e.id === id)) return;
    const p = PRESETS.find(x => x.id === id), t = W.some(w => w.exercise === id && w.sets.some(s => s.seconds > 0)) ? {kind: 'time'} : {};
    XL.push(Object.assign(p ? {id, name: p.name, cat: p.cat} : {id, name: 'Unknown exercise', cat: 'Other'}, t)); ch = true;
  });
  // an exercise with no workouts yet takes its suggestion's type (e.g. Plank becomes timed)
  XL.forEach(e => { const p = PRESETS.find(x => x.id === e.id); if (!e.kind && p && p.kind && !W.some(w => w.exercise === e.id)) { e.kind = p.kind; ch = true; } });
  if (ch) saveXL();
}
const isTime = id => { const e = XL.find(x => x.id === id); return !!e && e.kind === 'time'; };
const repsTxt = s => s.seconds > 0 ? s.seconds + ' s' : String(s.reps);
const repsC = s => s.seconds > 0 ? s.seconds + 's' : String(s.reps);
const rval = s => String(s.seconds > 0 ? s.seconds : s.reps);
function addNamed(raw, cat, kind) {
  const name = String(raw).trim().replace(/\s+/g, ' ');
  if (!name) return 'Please enter an exercise name.';
  if (name.length > 40) return 'Name is too long (40 characters max).';
  const key = name.toLowerCase(), have = XL.find(e => e.name.toLowerCase() === key);
  if (have && !have.hidden) return '“' + have.name + '” is already in your list.';
  if (have) { have.hidden = false; saveXL(); return ''; }
  const p = PRESETS.find(x => x.name.toLowerCase() === key);
  if (p && XL.some(e => e.id === p.id)) return 'That exercise is already in your list.';
  XL.push(p ? Object.assign({id: p.id, name: p.name, cat: p.cat}, p.kind ? {kind: p.kind} : {}) : Object.assign({id: 'x-' + uid().replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 10), name, cat: CATS.includes(cat) ? cat : 'Other'}, kind === 'time' ? {kind: 'time'} : {}));
  saveXL(); return '';
}
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) {} }
const S = {unit: ls('unit') || 'lb', theme: ls('theme') || 'auto'};
const timerPref = (key, fallback) => { const v = ls(key); return v == null ? fallback : v === 'true'; };
const TIMER_DEFAULT = Math.max(1, Math.min(7200, parseInt(ls('timerDuration') || '150', 10) || 150));
let db, W = [], F = null;

/* ---------- IndexedDB (workouts, each with an embedded sets array) ---------- */
const openDB = () => new Promise((res, rej) => {
  const r = indexedDB.open('strengthlog', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('workouts', {keyPath: 'id'});
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
const tx = (mode, fn) => new Promise((res, rej) => {
  const t = db.transaction('workouts', mode);
  const r = fn(t.objectStore('workouts'));
  t.oncomplete = () => res(r && r.result);
  t.onerror = t.onabort = () => rej(t.error);
});
// text fields are forced to text so one damaged record can never stop the app from opening
const dbAll = async () => (await tx('readonly', s => s.getAll())).map(w => Object.assign(w, {date: String(w.date || ''), createdAt: String(w.createdAt || ''), updatedAt: String(w.updatedAt || ''), comment: String(w.comment || ''), sets: Array.isArray(w.sets) ? w.sets : []}));
const dbPut = ws => tx('readwrite', s => { [].concat(ws).forEach(w => s.put(w)); });
const dbDel = id => tx('readwrite', s => s.delete(id));
// "Undo" banner after deleting one workout: only the latest deletion, for 30 seconds, while the app stays open
let undoT = null;
function clearUndo() { clearTimeout(undoT); const b = document.getElementById('undo'); if (b) b.remove(); }
function showUndo(rec) {
  clearUndo();
  const b = document.createElement('div'); b.id = 'undo'; b.setAttribute('role', 'status');
  const t = document.createElement('span'); t.textContent = (NAME[rec.exercise] || 'Workout') + ' workout deleted';
  const u = document.createElement('button'); u.textContent = 'Undo';
  u.onclick = async () => { clearUndo(); await dbPut(rec); W = await dbAll(); ensure(); route(); };
  b.append(t, u); document.body.appendChild(b); undoT = setTimeout(clearUndo, 30000);
}

/* ---------- helpers ---------- */
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const fmtDate = d => { const [y, m, x] = d.split('-'); return MON[m - 1] + ' ' + (+x) + ', ' + y; };
const fmtShort = d => { const [y, m, x] = d.split('-'); return MON[m - 1] + ' ' + (+x) + ' ’' + y.slice(2); }; // compact date for the progression table
const realDate = d => { if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false; const t = new Date(d + 'T00:00:00Z'); return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d; };
const num = v => { v = String(v).trim().replace(',', '.'); return /^\d+(\.\d+)?$/.test(v) ? parseFloat(v) : NaN; };
// weights are always stored in lb; kg is display-only
const fw = lb => String(Math.round((S.unit === 'kg' ? lb * LB : lb) * 100) / 100);
const fwd = lb => lb === 0 ? 'BW' : fw(lb); // 0 = bodyweight, shown as BW
const fwu = lb => lb === 0 ? 'BW' : fw(lb) + ' ' + S.unit;
const tolb = (txt, orig) => {
  const v = num(txt);
  if (orig != null && fw(orig) === String(v)) return orig; // untouched value: keep exact stored number
  return S.unit === 'kg' ? v / LB : v;
};
const byNew = (a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt);
const hdr = (t, href, label) => `<header class="top"><a class="icon-btn" href="${href || '#/'}" aria-label="Back to ${label || 'Home'}">${svgIcon(IC.back, 26)}</a><h1>${esc(t)}</h1></header>`;
const app = () => $('#app');

function prevOf(ex, date, self) {
  return W.filter(w => w.exercise === ex && (!self || w.id !== self.id) &&
    (w.date < date || (w.date === date && (!self || w.createdAt < self.createdAt)))).sort(byNew)[0] || null;
}

/* ---------- icons, navigation and bottom sheets ---------- */
const svgIcon = (d, size = 24, w = 2) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const IC = {
  home: '<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/>', history: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>',
  progress: '<path d="M4 18l5-6 4 3 7-9"/><path d="M15 6h5v5"/>', settings: '<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.5"/><circle cx="8" cy="17" r="2.5"/>',
  back: '<path d="M19 12H5M11 6l-6 6 6 6"/>', right: '<path d="M9 6l6 6-6 6"/>', down: '<path d="M6 9l6 6 6-6"/>', go: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>', plus: '<path d="M12 5v14M5 12h14"/>', check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h3"/>'
};
// the bottom bar is shown on the four main screens and hidden while logging or adding an exercise
function setNav(active) {
  let nav = $('#nav');
  if (!nav) { nav = document.createElement('nav'); nav.id = 'nav'; nav.setAttribute('aria-label', 'Main'); document.body.appendChild(nav); }
  nav.hidden = !active; document.body.classList.toggle('has-nav', !!active);
  $('#ver').hidden = active !== 'settings';
  nav.innerHTML = [['home', '#/', 'Home'], ['history', '#/hist', 'History'], ['progress', '#/prog', 'Progress'], ['settings', '#/settings', 'Settings']]
    .map(([k, href, label]) => `<a href="${href}"${k === active ? ' aria-current="page"' : ''}>${svgIcon(IC[k])}${label}</a>`).join('');
}
let closeSheet = () => {};
function openSheet(title, side, html) {
  closeSheet();
  const from = document.activeElement, el = document.createElement('div'); el.className = 'sheet';
  el.innerHTML = `<section role="dialog" aria-modal="true" aria-labelledby="sheet-title" tabindex="-1"><header><h2 id="sheet-title">${esc(title)}</h2><span id="sheet-side">${esc(side || '')}</span></header>${html}</section>`;
  const key = e => { if (e.key === 'Escape') closeSheet(); };
  closeSheet = () => { closeSheet = () => {}; document.removeEventListener('keydown', key); el.remove(); document.body.classList.remove('sheet-open'); if (from && from.isConnected && from.focus) from.focus({preventScroll: true}); };
  el.onclick = e => { if (e.target === el) closeSheet(); };
  document.addEventListener('keydown', key);
  document.body.appendChild(el); document.body.classList.add('sheet-open'); el.firstChild.focus({preventScroll: true});
  return el;
}
const seg = (label, name, opts, on, cls = '') => `<div class="seg ${cls}" role="group" aria-label="${esc(label)}">${opts.map(o => { const [v, t] = Array.isArray(o) ? o : [o, o]; return `<button type="button" data-${name}="${esc(v)}" aria-pressed="${String(v) === String(on)}">${esc(t)}</button>`; }).join('')}</div>`;
const sw = (id, label, sub, on) => `<label class="switch" for="${id}"><span><strong>${label}</strong>${sub ? `<small>${sub}</small>` : ''}</span><input type="checkbox" role="switch" id="${id}"${on ? ' checked' : ''}><i aria-hidden="true"></i></label>`;
const pick = (id, label, opts) => `<span class="pick"><select id="${id}" aria-label="${label}">${opts}</select>${svgIcon(IC.down, 22)}</span>`;
function applyTheme() {
  document.documentElement.dataset.theme = S.theme;
  const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
}

/* ---------- short texts shared by the screens ---------- */
const WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const shiftDay = (d, n) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const dayName = (d, week) => {
  if (!realDate(d)) return String(d);
  if (d === today()) return 'Today';
  if (d === shiftDay(today(), -1)) return 'Yesterday';
  return (week ? WEEK[new Date(d + 'T12:00:00Z').getUTCDay()] + ', ' : '') + MON[+d.slice(5, 7) - 1] + ' ' + (+d.slice(8)) + (d.slice(0, 4) === today().slice(0, 4) ? '' : ', ' + d.slice(0, 4));
};
const isWarm = s => s.warmup === true || (Array.isArray(s.tags) && s.tags.includes('Warm-up'));
const tagsOf = s => (Array.isArray(s.tags) ? s.tags : (s.performance ? [s.performance] : [])).filter(t => t !== 'Warm-up');
const work = w => { const a = w.sets.filter(s => !isWarm(s)); return a.length ? a : w.sets; };
const plural = (n, one) => n + ' ' + one + (n === 1 ? '' : 's');
const topSet = w => work(w).reduce((b, s) => !b || s.weight > b.weight || (s.weight === b.weight && Number(rval(s)) > Number(rval(b))) ? s : b, null);
// "255 lb × 6", "12 reps" or "75 sec"
const setBig = s => { const n = rval(s), t = s.seconds > 0; return s.weight > 0 ? fw(s.weight) + ' ' + S.unit + ' × ' + n + (t ? ' s' : '') : n + (t ? ' sec' : ' reps'); };
const setsTxt = ss => ss.every(s => !(s.weight > 0)) && (ss.every(s => s.seconds > 0) || ss.every(s => !(s.seconds > 0)))
  ? ss.map(rval).join(', ') + (ss[0] && ss[0].seconds > 0 ? ' sec' : ' reps') : ss.map(s => fwd(s.weight) + ' × ' + repsTxt(s)).join(', ');
const effortTxt = s => [s.rpe != null && s.rpe !== '' ? 'RPE ' + s.rpe : '', s.rir != null && s.rir !== '' ? s.rir + ' RIR' : ''].filter(Boolean).join(', ');
function sparkline(ws) {
  const v = ws.map(topSet).filter(Boolean), heavy = v.some(s => s.weight > 0), p = v.map(s => heavy ? s.weight : Number(rval(s)));
  if (p.length < 2) return '<span class="spark"></span>';
  const lo = Math.min(...p), hi = Math.max(...p), pts = p.map((x, i) => [4 + i * 72 / (p.length - 1), hi === lo ? 17 : 28 - (x - lo) * 22 / (hi - lo)]), e = pts[pts.length - 1];
  return `<svg class="spark" width="84" height="34" viewBox="0 0 84 34" aria-hidden="true"><polyline points="${pts.map(q => q[0].toFixed(1) + ',' + q[1].toFixed(1)).join(' ')}"/><circle cx="${e[0].toFixed(1)}" cy="${e[1].toFixed(1)}" r="3.5"/></svg>`;
}

/* ---------- router ---------- */
async function route() {
  closeSheet();
  W = await dbAll(); ensure();
  const p = (location.hash.slice(1) || '/').split('/').filter(Boolean);
  if (p[0] === 'new' && NAME[p[1]]) form(p[1]);
  else if (p[0] === 'edit' && W.find(w => w.id === p[1])) form(null, p[1]);
  else if (p[0] === 'hist') hist(p[1] || 'all');
  else if (p[0] === 'prog') prog(NAME[p[1]] ? p[1] : ((W.slice().sort(byNew)[0] || {}).exercise || (XL.find(e => !e.hidden) || {}).id));
  else if (p[0] === 'add') addEx();
  else if (p[0] === 'delete') delEx(p[1]);
  else if (p[0] === 'settings') settings();
  else if (p[0] === 'exercises') exercises();
  else home();
  updateTimerBar();
  window.scrollTo(0, 0);
}

function home() {
  setNav('home');
  const vis = XL.filter(e => !e.hidden), quick = QUICK.map(id => PRESETS.find(p => p.id === id));
  const open = Object.entries(drafts()).map(([k, d]) => {
    const id = k.slice(2), w = k[0] === 'w' ? W.find(x => x.id === id) : null, ex = w ? w.exercise : k[0] === 'x' ? id : '';
    if (!NAME[ex] || !d || !Array.isArray(d.sets)) return null;
    const n = d.sets.filter(s => s && entered(s)).length, date = realDate(d.date) && d.date !== today() ? dayName(d.date) + ', ' : '';
    return {href: (w ? '#/edit/' : '#/new/') + id, name: NAME[ex], text: date + (w ? 'changes not saved yet' : `${n} of ${plural(d.sets.length, 'set')} entered, not saved yet`)};
  }).filter(Boolean);
  const due = backupDue(), dates = new Set(W.map(w => w.date)), week = [6, 5, 4, 3, 2, 1, 0].map(n => shiftDay(today(), -n)), trained = week.filter(d => dates.has(d)).length;
  app().innerHTML = `<header class="brand"><h1>KEROCARE PERFORMANCE</h1><p>STRENGTH · FITNESS · SCIENCE</p></header>
  <section class="week" aria-label="Last 7 days"><div class="split muted"><span>Last 7 days</span><span>${plural(trained, 'training day')}</span></div>
    <ul>${week.map((d, i) => `<li aria-label="${dayName(d)}, ${dates.has(d) ? 'trained' : 'no workout'}"><span>${WEEK[new Date(d + 'T12:00:00Z').getUTCDay()][0]}</span><b class="${dates.has(d) ? 'on' : ''}${i === 6 ? ' now' : ''}">${+d.slice(8)}</b></li>`).join('')}</ul></section>` +
  open.map((o, i) => `<a class="continue${i ? ' more' : ''}" href="${esc(o.href)}"><span><strong>Continue ${esc(o.name)}</strong><small>${esc(o.text[0].toUpperCase() + o.text.slice(1))}</small></span>${svgIcon(IC.go, 28, 2.5)}</a>`).join('') +
  (due ? `<section class="box"><h2>Back up your workouts</h2><p class="muted">${due} workouts exist only on this phone. Save a backup file somewhere safe.</p><div class="row"><button class="btn" id="bklater">Later</button><button class="btn pri" id="bknow">Back up now</button></div></section>` : '') +
  `<section><h2 class="list-h">Exercises</h2>` +
  (vis.length ? `<ul class="list">${vis.map(e => {
    const ws = W.filter(w => w.exercise === e.id).sort(byNew), top = ws[0] && topSet(ws[0]);
    return `<li><a class="ex-row" href="#/new/${e.id}"><span class="grow"><strong>${esc(e.name)}</strong><small>${ws[0] ? dayName(ws[0].date) : 'No workouts yet'}</small></span>${top ? sparkline(ws.slice(0, 8).reverse()) + `<b>${setBig(top)}</b>` : `<span class="muted">${svgIcon(IC.right, 20)}</span>`}</a></li>`;
  }).join('')}</ul>`
    : `<p class="muted">Add the exercises you want to track. Tap one to start:</p><ul class="list">${quick.map(p => `<li><button type="button" class="pick-row" data-q="${p.id}" aria-label="Add ${esc(p.name)}"><span class="grow">${esc(p.name)}</span><small>${p.cat}</small>${svgIcon(IC.plus, 24, 2.5)}</button></li>`).join('')}</ul>`) +
  `<a class="add-link" href="#/add">${svgIcon(IC.plus, 20, 3)}Add exercise</a></section><p class="fine">Your workouts stay on this phone.</p>`;
  if (due) { $('#bknow').onclick = () => { exportJson(); home(); }; $('#bklater').onclick = () => { ls('backupSnooze', String(Date.now() + 7 * DAY)); home(); }; }
  document.querySelectorAll('[data-q]').forEach(b => b.onclick = () => { addNamed(PRESETS.find(p => p.id === b.dataset.q).name); home(); });
}
const QUICK = ['squat', 'deadlift', 'bench-press', 'overhead-press', 'barbell-row'];
function addEx() {
  setNav(null);
  app().innerHTML = hdr('Add exercise') + `<div class="field"><label for="xn">Exercise name</label><input id="xn" class="big-input" maxlength="40" autocomplete="off" autocapitalize="words" enterkeyhint="done" placeholder="Type a name"></div>
  <section><h2 class="small-h" id="xh"></h2><ul class="list" id="xl"></ul></section>
  <section class="stack"><h2>Not in the list?</h2><p class="muted">Type the full name above, then choose how to track it.</p>
  <div class="field"><label for="xt">Movement type</label>${pick('xt', 'Movement type', CATS.map(c => `<option>${c}</option>`).join(''))}</div>
  <div class="field"><span class="lab">Measured in</span><div id="xk">${seg('Measured in', 'k', [['reps', 'Reps'], ['time', 'Seconds']], 'reps')}</div></div></section>
  <div id="err" class="err" role="alert"></div>
  <button class="btn pri big" id="xs">Add my own exercise</button>`;
  const nameInput = $('#xn'); let kind = 'reps', all = false;
  const setKind = k => { kind = k; document.querySelectorAll('[data-k]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.k === k))); };
  document.querySelectorAll('[data-k]').forEach(b => b.onclick = () => setKind(b.dataset.k));
  const draw = () => {
    const query = nameInput.value.trim().toLowerCase(), have = p => XL.some(e => e.id === p.id && !e.hidden);
    const found = query ? PRESETS.filter(p => p.name.toLowerCase().includes(query)) : all ? PRESETS : QUICK.map(id => PRESETS.find(p => p.id === id));
    const list = query && !all ? found.slice(0, 6) : found, exact = PRESETS.find(p => p.name.toLowerCase() === query);
    if (exact) { $('#xt').value = exact.cat; setKind(exact.kind || 'reps'); }
    $('#xh').textContent = !found.length ? 'No match. You can add it as your own below.' : 'Tap one to add it';
    $('#xl').innerHTML = list.map(p => `<li>${have(p) ? `<div class="pick-row"><span class="grow muted">${esc(p.name)}</span><small>In your list</small></div>` : `<button type="button" class="pick-row" data-preset="${esc(p.id)}" aria-label="Add ${esc(p.name)}"><span class="grow">${esc(p.name)}</span><small>${p.cat}</small>${svgIcon(IC.plus, 24, 2.5)}</button>`}</li>`).join('') +
      (!all && (!query || found.length > list.length) ? `<li><button type="button" class="pick-row link" id="xall">Show all${query ? ' matches' : ' exercises'}</button></li>` : '');
    const more = $('#xall'); if (more) more.onclick = () => { all = true; draw(); };
  };
  const add = (name, cat, k) => { const e = addNamed(name, cat, k); if (e) { $('#err').textContent = e; $('#err').scrollIntoView({block: 'center'}); } else location.hash = '#/'; };
  nameInput.oninput = () => { all = false; $('#err').textContent = ''; draw(); };
  nameInput.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); nameInput.blur(); } };
  $('#xl').onclick = e => { const b = e.target.closest('[data-preset]'), p = b && PRESETS.find(x => x.id === b.dataset.preset); if (p) add(p.name); };
  $('#xs').onclick = () => add(nameInput.value, $('#xt').value, kind);
  draw();
}

/* ---------- drafts: sets typed but not saved yet (localStorage, written on every change) ---------- */
// key: 'x:<exercise id>' for a new workout, 'w:<workout id>' when changing a saved one
let draftKept = true;
function drafts() { try { const d = JSON.parse(ls('drafts') || '{}'); return d && typeof d === 'object' && !Array.isArray(d) ? d : {}; } catch (e) { return {}; } }
function putDrafts(d) { try { localStorage.setItem('drafts', JSON.stringify(d)); return true; } catch (e) { return false; } }
function dropDrafts(match) { const d = drafts(); let ch = false; Object.keys(d).forEach(k => { if (match(k, d[k])) { delete d[k]; ch = true; } }); if (ch) putDrafts(d); }
const formState = () => JSON.stringify([F.date, F.comment, F.sets.map(s => [s.w, s.r, s.rpe || '', s.rir || '', s.tags, !!s.warmup, !F.id && s.done])]);
// a new workout is worth keeping once a set or a note is entered; a saved one once anything differs
const changed = () => F.id ? formState() !== F.base : F.sets.some(entered) || filled(F.comment);
function keepDraft() {
  if (!changed()) { dropDrafts(k => k === F.key); draftKept = true; F.restored = false; }
  else { const d = drafts(); d[F.key] = {ex: F.ex, date: F.date, comment: F.comment, sets: F.sets, unit: S.unit, v: 2}; draftKept = putDrafts(d); }
  drawDraftNote();
}
function drawDraftNote() {
  const el = $('#draft-note'); if (!el) return;
  const ch = changed();
  $('#draft-text').textContent = !ch ? '' : !draftKept ? 'This device could not keep your unsaved sets. Tap Save before you leave this screen.'
    : F.restored ? 'Your unsaved sets were restored.' : 'Not saved yet, but kept on this phone.';
  el.classList.toggle('err', ch && !draftKept);
  el.hidden = !ch;
}
function restoreDraft(key) {
  const d = drafts()[key];
  if (!d || !Array.isArray(d.sets) || !d.sets.length) return false;
  const txt = v => v == null ? '' : String(v), toLb = v => d.unit === 'kg' ? v / LB : v;
  F.date = /^\d{4}-\d{2}-\d{2}$/.test(d.date) ? d.date : F.date;
  F.comment = txt(d.comment);
  F.sets = d.sets.filter(s => s && typeof s === 'object').map(s => {
    const o = {w: txt(s.w), orig: typeof s.orig === 'number' ? s.orig : null, r: txt(s.r), rpe: txt(s.rpe), rir: txt(s.rir), tags: tagsOf({tags: Array.isArray(s.tags) ? s.tags : []}).filter(t => TAGS.includes(t)), warmup: isWarm(s), done: s.done === true, saved: s.saved === true || (d.v !== 2 && typeof s.orig === 'number' && !!F.id)};
    if (d.v !== 2 && !filled(o.w)) o.r = ''; // v2.15.0 drafts carried a default rep count in empty rows
    // typed in the other unit: convert, but keep an untouched stored weight exact
    const v = num(o.w);
    if (d.unit !== S.unit && v >= 0) {
      const same = o.orig != null && String(Math.round((d.unit === 'kg' ? o.orig * LB : o.orig) * 100) / 100) === String(v);
      o.orig = same ? o.orig : toLb(v); o.w = fw(o.orig);
    }
    return o;
  });
  return F.restored = true;
}

/* ---------- backups and storage protection ---------- */
// asks the browser not to clear this app's data when the device runs low on space
async function protectStorage() {
  try { const st = navigator.storage; if (!st || !st.persist) return false; return (await st.persisted()) || (await st.persist()); } catch (e) { return false; }
}
const DAY = 86400000;
function backupDue() {
  const last = ls('lastBackup') || '', fresh = W.filter(w => w.updatedAt > last), now = Date.now();
  if (now < Number(ls('backupSnooze') || 0)) return 0;
  const since = last ? Date.parse(last) : Math.min(...fresh.map(w => Date.parse(w.createdAt) || now));
  return fresh.length >= 10 || (fresh.length >= 3 && now - since > 30 * DAY) ? fresh.length : 0;
}

/* ---------- workout form ---------- */
const blankRow = warm => ({w: '', orig: null, r: '', rpe: '', rir: '', tags: [], warmup: !!warm, done: false, saved: false});
const rowOf = (s, saved) => ({w: fw(s.weight), orig: s.weight, r: rval(s), rpe: s.rpe == null ? '' : String(s.rpe), rir: s.rir == null ? '' : String(s.rir), tags: tagsOf(s), warmup: isWarm(s), done: !!saved, saved: !!saved});
const filled = v => String(v == null ? '' : v).trim() !== '';
// a row counts as entered once anything is typed, rated or checked; grey suggestions alone are never saved
const entered = s => s.done === true || filled(s.w) || filled(s.r) || filled(s.rpe) || filled(s.rir) || (Array.isArray(s.tags) && s.tags.some(t => t !== 'Warm-up'));
const newRows = prev => prev ? prev.sets.map(s => blankRow(isWarm(s))) : [0, 1, 2, 3].map(() => blankRow());
function form(ex, id) {
  // unsaved sets of a new workout come first, so they never replace a workout that is already saved
  const w = id ? W.find(x => x.id === id) : drafts()['x:' + ex] ? null : W.filter(x => x.exercise === ex && x.date === today() && x.sets.length < 4).sort(byNew)[0];
  if (w) F = {id: w.id, ex: w.exercise, date: w.date, comment: w.comment || '', created: w.createdAt,
    sets: w.sets.map(s => rowOf(s, true)).concat(id ? [] : [0, 1, 2, 3].slice(w.sets.length).map(() => blankRow()))};
  else F = {id: null, ex, date: today(), comment: '', created: null, sets: newRows(prevOf(ex, today(), null))};
  F.base = formState(); F.args = [ex, id]; F.restored = false; F.last = false; F.note = !!F.comment;
  F.key = F.id ? 'w:' + F.id : 'x:' + ex;
  if (restoreDraft(F.key) && F.comment) F.note = true;
  drawForm();
}
function sync() {
  const cm = $('#cm'); if (cm) F.comment = cm.value;
  document.querySelectorAll('[data-k]').forEach(el => { F.sets[el.dataset.i][el.dataset.k] = el.value; });
}
// grey numbers: the same row last time, otherwise the nearest entered set above
function ghost(i) {
  const s = F.sets[i], p = F.prev && F.prev.sets[i];
  if (s.saved) return null;
  if (p) return {w: p.weight, r: rval(p)};
  for (let j = i - 1; j >= 0; j--) { const a = F.sets[j]; if (a.warmup === s.warmup && num(a.w) >= 0 && filled(a.r)) return {w: tolb(a.w, a.orig), r: a.r}; }
  return null;
}
const rowName = i => { const s = F.sets[i], n = F.sets.slice(0, i + 1).filter(x => x.warmup === s.warmup).length; return (s.warmup ? 'Warm-up ' : 'Set ') + n; };
function rowErrors(i) {
  const s = F.sets[i], out = [], tm = isTime(F.ex), wt = num(s.w), r = num(s.r), n = rowName(i);
  if (!(wt >= 0 && wt <= 5000)) out.push(`${n}: enter a valid weight (0 for bodyweight).`);
  if (!(Number.isInteger(r) && r > 0 && r <= (tm ? 7200 : 1000))) out.push(`${n}: enter valid ${tm ? 'seconds' : 'reps'} (whole number).`);
  return out;
}
function showErrors(errs) { $('#err').innerHTML = errs.map(esc).join('<br>'); if (errs.length) $('#err').scrollIntoView({block: 'center'}); }
function drawForm() {
  setNav(null);
  const nm = NAME[F.ex], nmE = esc(nm), tm = isTime(F.ex), self = F.id ? W.find(x => x.id === F.id) : null;
  const prev = F.prev = prevOf(F.ex, F.date, self), top = prev && topSet(prev), nWork = prev ? prev.sets.filter(s => !isWarm(s)).length : 0;
  const now = F.sets.findIndex(s => !s.done);
  app().innerHTML = `<header class="top"><a class="icon-btn" href="${F.id ? '#/hist' : '#/'}" aria-label="Back to ${F.id ? 'History' : 'Home'}">${svgIcon(IC.back, 26)}</a><h1>${F.args[1] ? 'Edit ' : ''}${nmE}</h1>
    <span class="date-btn"><span id="dd">${dayName(F.date)}</span>${svgIcon(IC.down, 18, 2.5)}<input type="date" id="dt" value="${esc(F.date)}" aria-label="Workout date"></span>
    <a class="icon-btn link" href="#/prog/${F.ex}" aria-label="${nmE} progress">${svgIcon(IC.progress, 26)}</a></header>` +
  (prev ? `<section class="last"><div class="split"><button type="button" id="lt" aria-expanded="${F.last}"><strong>Last time, ${dayName(prev.date)}${svgIcon(IC.down, 18, 2.5)}</strong><small>${nWork ? plural(nWork, 'working set') : plural(prev.sets.length, 'warm-up set')}, top ${setBig(top)}</small></button><button type="button" class="btn sm" id="cp">Copy all</button></div>
    <div id="ltd"${F.last ? '' : ' hidden'}>${prev.sets.map((s, i) => `<div>${isWarm(s) ? 'Warm-up' : 'Set ' + (prev.sets.slice(0, i + 1).filter(x => !isWarm(x)).length)}: ${fwd(s.weight)} × ${repsTxt(s)}${isWarm(s) ? '' : ' <span class="muted">' + esc([effortTxt(s), ...tagsOf(s)].filter(Boolean).join(', ')) + '</span>'}</div>`).join('')}${prev.comment ? `<div class="muted">“${esc(prev.comment)}”</div>` : ''}</div></section>`
    : `<p class="muted">First ${nmE} workout${F.id ? ' in your history' : ''}. Use 0 for bodyweight.</p>`) +
  `<section class="sets"><div class="set-row head"><span>Set</span><span>${S.unit}</span><span>${tm ? 'Sec' : 'Reps'}</span><span>Effort</span><span>Done</span></div><ol>` +
  F.sets.map((s, i) => {
    const g = ghost(i), n = rowName(i), eff = s.warmup ? 'Warm-up' : effortTxt(s), tg = s.warmup ? [effortTxt(s)].filter(Boolean) : s.tags;
    return `<li class="set-row${s.done ? ' done' : i === now ? ' now' : ''}"><b>${s.warmup ? 'W' : n.slice(4)}</b>
    <input data-k="w" data-i="${i}" inputmode="decimal" enterkeyhint="next" autocomplete="off" value="${esc(s.w)}" placeholder="${g ? fwd(g.w) : ''}" aria-label="${n} weight">
    <input data-k="r" data-i="${i}" inputmode="numeric" enterkeyhint="next" autocomplete="off" value="${esc(s.r)}" placeholder="${g ? esc(g.r) : ''}" aria-label="${n} ${tm ? 'seconds' : 'reps'}">
    <button type="button" class="effort${eff || tg.length ? ' set' : ''}" data-effort="${i}" aria-label="${n} effort and tags">${eff ? `<span>${esc(eff)}</span>` : ''}${tg.length ? `<small>${esc(tg.join(', '))}</small>` : ''}${eff || tg.length ? '' : 'Add effort'}</button>
    <button type="button" class="tick" data-tick="${i}" aria-pressed="${s.done}" aria-label="${n} done">${svgIcon(IC.check, 24, 3)}</button></li>`;
  }).join('') + `</ol>${prev && F.sets.some(s => !entered(s)) ? '<p class="hint">Grey numbers are from last time. Tap the check to use them.</p>' : ''}</section>
  <div id="err" class="err" role="alert"></div>
  <div class="row"><button type="button" class="btn sm" id="add">Add set</button><button type="button" class="btn sm" id="rm">Remove set</button><button type="button" class="btn sm" id="nt" aria-expanded="${F.note}">${F.comment ? 'Edit note' : 'Add note'}</button></div>
  <div class="field" id="note"${F.note ? '' : ' hidden'}><label for="cm">Note</label><textarea id="cm" rows="3">${esc(F.comment)}</textarea></div>
  <div id="draft-note" class="draft-note" role="status" hidden><span id="draft-text"></span><button type="button" class="btn sm" id="draft-drop">Discard</button></div>
  ${F.id ? '<button type="button" class="btn danger" id="dl">Delete workout</button>' : ''}
  <div id="foot"><div id="tslot"${F.id && F.date !== today() ? ' data-quiet' : ''}></div><button type="button" class="btn pri big" id="sv">${F.id ? 'Save changes' : 'Save workout'}</button></div>`;
  updateTimerBar();
  const fields = [...document.querySelectorAll('[data-k]')];
  fields.forEach((el, i) => el.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); if (fields[i + 1]) fields[i + 1].focus(); else el.blur(); } }));
  fields.forEach(el => el.addEventListener('input', () => { sync(); keepDraft(); fields.forEach(f => { const g = ghost(f.dataset.i); f.placeholder = g ? (f.dataset.k === 'w' ? fwd(g.w) : g.r) : ''; }); }));
  $('#cm').addEventListener('input', () => { sync(); keepDraft(); });
  $('#draft-drop').onclick = () => { if (!confirm('Discard your unsaved changes on this screen?')) return; dropDrafts(k => k === F.key); form(...F.args); };
  keepDraft();
  const dt = $('#dt');
  dt.onclick = () => { try { dt.showPicker(); } catch (e) {} };
  dt.onchange = () => {
    sync(); if (!realDate(dt.value)) { dt.value = F.date; return; }
    F.date = dt.value; if (!F.id && !F.sets.some(entered)) F.sets = newRows(prevOf(F.ex, F.date, null));
    drawForm();
  };
  if (prev) {
    $('#lt').onclick = () => { F.last = !F.last; $('#ltd').hidden = !F.last; $('#lt').setAttribute('aria-expanded', String(F.last)); };
    // fills every row that is still empty; sets already entered are kept
    $('#cp').onclick = () => { sync(); prev.sets.forEach((s, i) => { if (!F.sets[i]) F.sets.push(rowOf(s)); else if (!entered(F.sets[i]) && !F.sets[i].saved) F.sets[i] = rowOf(s); }); drawForm(); };
  }
  document.querySelectorAll('[data-effort]').forEach(b => b.onclick = () => { sync(); setDetails(Number(b.dataset.effort)); });
  document.querySelectorAll('[data-tick]').forEach(b => b.onclick = () => { sync(); tick(Number(b.dataset.tick)); });
  $('#add').onclick = () => { sync(); F.sets.push(blankRow()); drawForm(); };
  $('#rm').onclick = () => {
    sync(); const s = F.sets[F.sets.length - 1];
    if (F.sets.length < 2 || (entered(s) && !confirm(`Remove ${rowName(F.sets.length - 1)} (${filled(s.w) ? s.w : '–'} × ${filled(s.r) ? s.r : '–'})?`))) return;
    F.sets.pop(); drawForm();
  };
  $('#nt').onclick = () => { F.note = !F.note || !!$('#cm').value; $('#note').hidden = !F.note; $('#nt').setAttribute('aria-expanded', String(F.note)); if (F.note) $('#cm').focus(); };
  $('#sv').onclick = save;
  if (F.id) $('#dl').onclick = async () => {
    const rec = W.find(x => x.id === F.id), n = rec ? rec.sets.length : 0;
    if (!confirm(rec ? `Delete the ${NAME[rec.exercise] || ''} workout from ${fmtDate(rec.date)} (${n} set${n > 1 ? 's' : ''})? You can tap Undo for about 30 seconds afterwards.` : 'Delete this workout? This cannot be undone.')) return;
    await dbDel(F.id); dropDrafts(k => k === F.key); if (rec) showUndo(rec); location.hash = '#/hist'; route();
  };
}
// the check uses the grey numbers for anything left empty, then starts the rest timer
function tick(i) {
  const s = F.sets[i];
  if (s.done) s.done = false;
  else {
    const g = ghost(i), before = [s.w, s.orig, s.r];
    if (g && !filled(s.w)) { s.w = fw(g.w); s.orig = g.w; }
    if (g && !filled(s.r)) s.r = String(g.r);
    const errs = rowErrors(i);
    if (errs.length) { [s.w, s.orig, s.r] = before; showErrors(errs); return; }
    s.done = true;
    if (F.date === today()) restartTimer();
  }
  drawForm();
}
const TAG_LABEL = {Execution: 'Form', Effort: 'Effort', Velocity: 'Speed'}; // shown names only; saved tags are unchanged
function setDetails(i) {
  const s = F.sets[i], g = ghost(i), v = {rpe: s.rpe, rir: s.rir, tags: s.tags.slice()}, wt = filled(s.w) ? num(s.w) : g ? parseFloat(fw(g.w)) : NaN, r = filled(s.r) ? s.r : g ? g.r : '';
  const big = r === '' || Number.isNaN(wt) ? '' : wt > 0 ? `${wt} ${S.unit} × ${r}` : r + (isTime(F.ex) ? ' sec' : ' reps');
  const part = (label, hint, name, opts, on) => `<div class="field"><span class="lab">${label}${hint ? ` <em>${hint}</em>` : ''}</span>${seg(label, name, opts, on)}</div>`;
  const el = openSheet(rowName(i), big, sw('set-warmup', 'Warm-up set', 'Left out of your charts', s.warmup) +
    part('RPE', 'how hard it felt', 'rpe', RPE_VALUES.filter(Boolean), v.rpe) + part('RIR', 'reps you had left', 'rir', RIR_VALUES.filter(Boolean), v.rir) +
    `<div id="tag-groups">${TAG_GROUPS.map((t, k) => part(TAG_LABEL[t.name], '', 'tag', t.tags, t.tags.find(x => v.tags.includes(x)))).join('')}</div>
    <div class="row"><button type="button" class="btn" id="effort-cancel">Cancel</button><button type="button" class="btn pri" id="effort-done">Done</button></div>`);
  const warm = el.querySelector('#set-warmup'), groups = el.querySelector('#tag-groups');
  const dim = () => { groups.classList.toggle('off', warm.checked); groups.querySelectorAll('button').forEach(b => { b.disabled = warm.checked; }); };
  warm.onchange = dim; dim();
  // one tap selects, a second tap on the same choice clears it
  el.querySelectorAll('.seg button').forEach(b => b.onclick = () => {
    const on = b.getAttribute('aria-pressed') !== 'true', all = [...b.parentNode.children], d = b.dataset;
    all.forEach(x => x.setAttribute('aria-pressed', String(x === b && on)));
    if (d.rpe) v.rpe = on ? d.rpe : ''; else if (d.rir) v.rir = on ? d.rir : '';
    else { v.tags = v.tags.filter(t => !all.some(x => x.dataset.tag === t)); if (on) v.tags.push(d.tag); }
  });
  el.querySelector('#effort-cancel').onclick = () => closeSheet();
  el.querySelector('#effort-done').onclick = () => { s.rpe = v.rpe; s.rir = v.rir; s.warmup = warm.checked; s.tags = s.warmup ? [] : TAGS.filter(t => v.tags.includes(t)); closeSheet(); drawForm(); };
}
async function save() {
  sync();
  const errs = [], tm = isTime(F.ex);
  if (!realDate(F.date)) errs.push('Please choose a valid date.');
  const rows = F.sets.map((s, i) => ({s, i})).filter(x => x.s.saved || entered(x.s));
  if (!rows.length) errs.push('Nothing to save yet. Type your numbers, or tap the check on each set you finished.');
  const sets = rows.map(({s, i}, k) => {
    const wt = num(s.w), r = num(s.r);
    errs.push(...rowErrors(i));
    const rpe = s.rpe === '' || s.rpe == null ? null : Number(s.rpe), rir = s.rir === '' || s.rir == null ? null : Number(s.rir);
    if (rpe != null && !(Number.isInteger(rpe) && rpe >= 6 && rpe <= 10)) errs.push(`${rowName(i)}: RPE must be a whole number from 6 to 10.`);
    if (rir != null && !(Number.isInteger(rir) && rir >= 0 && rir <= 4)) errs.push(`${rowName(i)}: RIR must be a whole number from 0 to 4.`);
    const tags = Array.isArray(s.tags) ? s.tags.filter(t => TAGS.includes(t)) : [];
    if (s.warmup) tags.push('Warm-up');
    const o = {setNumber: k + 1, weight: wt > 0 ? tolb(s.w, s.orig) : 0, reps: tm ? 0 : r, performance: tags.find(t => t !== 'Warm-up') || 'Good', ...(rpe != null ? {rpe} : {}), ...(rir != null ? {rir} : {}), tags, ...(s.warmup ? {warmup: true} : {})};
    if (tm) o.seconds = r;
    return o;
  });
  if (errs.length) { showErrors(errs); return; }
  const now = new Date().toISOString(), id = F.id || uid();
  const w = {id, exercise: F.ex, date: F.date, comment: F.comment.trim(), createdAt: F.created || now, updatedAt: now,
    sets: sets.map(s => Object.assign({workoutId: id}, s))};
  try { await dbPut(w); } catch (e) { showErrors(['Could not save: ' + (e && e.message || 'storage error')]); return; }
  dropDrafts(k => k === F.key);
  W = await dbAll();
  protectStorage();
  saved(w);
}
function saved(w) {
  setNav('home');
  const nmE = esc(NAME[w.exercise]), prev = prevOf(w.exercise, w.date, w), ws = work(w).map(s => s.weight);
  const top = Math.max(...ws), n = ws.filter(x => x === top).length, tot = ws.length;
  const step = S.unit === 'kg' ? 5 : 10, d = parseFloat(fw(top)), next = S.unit === 'kg' ? Math.round((d + step) * 2) / 2 : d + step;
  const warm = w.sets.length - w.sets.filter(s => !isWarm(s)).length, line = (l, x) => `<div class="sum"><span class="muted">${l}</span><strong>${setsTxt(work(x))}</strong></div>`;
  app().innerHTML = `<div class="saved"><span>${svgIcon(IC.check, 40, 3)}</span><h1>Workout saved</h1><p class="muted">${nmE}, ${dayName(w.date)}</p></div>
  <section>${line(w.date === today() ? 'Today' : dayName(w.date), w)}${prev ? line('Last time, ' + dayName(prev.date), prev) : ''}
    <div class="sum"><span class="muted">Sets</span><strong>${plural(w.sets.length, 'set')} saved${warm && warm < w.sets.length ? `, ${warm} warm-up` : ''}</strong></div></section>
  ${n === tot && top > 0 && warm < w.sets.length && !w.sets.some(s => s.seconds > 0) ? `<p class="box">${tot === 1 ? 'Your working set was' : `All ${tot} working sets were`} at ${fwu(top)}. You could try ${next} ${S.unit} next time. This is only a suggestion.</p>` : ''}
  <div class="stack"><a class="btn pri big" href="#/">Done</a><div class="row"><a class="btn" href="#/prog/${w.exercise}">See progress</a><button type="button" class="btn" id="again">Edit workout</button></div></div>`;
  $('#again').onclick = () => { history.replaceState(null, '', '#/edit/' + w.id); form(null, w.id); };
  updateTimerBar(); window.scrollTo(0, 0);
}

/* ---------- history ---------- */
function fullHistoryText(exerciseId = 'all') {
  const workouts = W.filter(w => exerciseId === 'all' || w.exercise === exerciseId)
    .slice().sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  const exerciseName = exerciseId === 'all' ? 'All Exercises' : (NAME[exerciseId] || exerciseId);
  const title = exerciseId === 'all' ? 'COMPLETE WORKOUT HISTORY — ALL EXERCISES' : `WORKOUT HISTORY — ${exerciseName.toUpperCase()}`;
  const lines = [`MY STRENGTH LOG — ${title}`, `Exported: ${new Date().toLocaleString()}`, `Exercise: ${exerciseName}`, `Workouts: ${workouts.length}`, ''];
  workouts.forEach(w => {
    lines.push(`${fmtDate(w.date)} — ${NAME[w.exercise] || w.exercise}`);
    w.sets.forEach((s, i) => {
      const reps = s.seconds > 0 ? `${s.seconds} seconds` : `${s.reps} reps`;
      const weight = s.weight === 0 ? 'Bodyweight' : `${Math.round(s.weight * 100) / 100} lb`;
      const effort = [];
      if (s.rpe != null && s.rpe !== '') effort.push(`RPE ${s.rpe}`);
      if (s.rir != null && s.rir !== '') effort.push(`RIR ${s.rir}`);
      const tags = Array.isArray(s.tags) ? s.tags : (s.performance ? [s.performance] : []);
      lines.push(`  Set ${i + 1}${s.warmup ? ' (Warm-up)' : ''}: ${weight} × ${reps}`);
      lines.push(`    ${effort.length ? effort.join(' | ') : 'RPE: not recorded | RIR: not recorded'}`);
      lines.push(`    Tags: ${tags.length ? tags.join(', ') : 'None'}`);
    });
    lines.push(`  Workout comment: ${w.comment ? w.comment : 'None'}`, '');
  });
  return {text: lines.join('\n'), count: workouts.length, exerciseName};
}
async function copyHistory(exerciseId = 'all') {
  const status = $('#history-copy-status');
  const result = fullHistoryText(exerciseId);
  try {
    if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(result.text);
    else {
      const area = document.createElement('textarea'); area.value = result.text; area.setAttribute('readonly', '');
      area.style.position = 'fixed'; area.style.opacity = '0'; document.body.appendChild(area); area.select();
      const copied = document.execCommand('copy'); area.remove(); if (!copied) throw new Error('Clipboard access was denied.');
    }
    status.textContent = exerciseId === 'all'
      ? `Copied all exercise data: ${result.count} workouts, including every set, tag, and comment.`
      : `Copied ${result.exerciseName} data: ${result.count} workouts, including every set, tag, and comment.`;
  } catch (e) { status.textContent = 'Could not copy automatically. Please use JSON export in Settings as a backup.'; }
}

function hist(f) {
  setNav('history');
  if (f !== 'all' && !NAME[f]) f = 'all';
  const ids = XL.filter(e => !e.hidden || W.some(w => w.exercise === e.id)).map(e => e.id);
  const list = W.filter(w => f === 'all' || w.exercise === f).sort(byNew), days = [...new Set(list.map(w => w.date))];
  // every set with its own effort and tags; only the Edit button opens a workout for changes
  const sets = w => { const warm = w.sets.filter(isWarm); return `<div class="hist-sets">${warm.length ? `<p class="muted">Warm-up: ${setsTxt(warm)}</p>` : ''}<ul>${w.sets.filter(s => !isWarm(s)).map(s => `<li><b>${s.weight > 0 ? fw(s.weight) + ' × ' + repsTxt(s) : setBig(s)}</b><span>${esc(effortTxt(s))}</span><span>${esc(tagsOf(s).join(', '))}</span></li>`).join('')}</ul>${w.comment ? `<p class="muted note-text">“${esc(w.comment)}”</p>` : ''}</div>`; };
  const edit = w => `<a class="hist-edit" href="#/edit/${esc(w.id)}" aria-label="Edit ${esc(NAME[w.exercise])}, ${dayName(w.date)}">Edit</a>`;
  app().innerHTML = `<h1>History</h1><div class="tools" role="group" aria-label="History tools">${pick('hf', 'Filter by exercise', ['all'].concat(ids).map(k => `<option value="${k}"${k === f ? ' selected' : ''}>${k === 'all' ? 'All exercises' : esc(NAME[k])}</option>`).join(''))}${f !== 'all' ? `<a class="btn sm" href="#/prog/${f}" aria-label="${esc(NAME[f])} progress">${svgIcon(IC.progress, 22)}</a>` : ''}<button class="btn sm" id="copy-full-history" type="button" aria-label="Copy ${f === 'all' ? 'all exercise' : esc(NAME[f]) + ' exercise'} data">${svgIcon(IC.copy, 20)}Copy</button></div>
   <div id="history-copy-status" class="muted" role="status" aria-live="polite"></div>` +
  (list.length ? `<p class="muted">Weights in ${S.unit}</p>` + days.map(d => `<section class="day">${f === 'all' ? `<h2 class="small-h">${dayName(d, true)}</h2>` : ''}<ul class="list">${list.filter(w => w.date === d).map(w => `<li class="hist-item"><div class="split"><h3>${f === 'all' ? esc(NAME[w.exercise]) : dayName(d, true)}</h3>${edit(w)}</div>${sets(w)}</li>`).join('')}</ul></section>`).join('')
   : '<p class="muted">No workouts yet.</p>');
  $('#copy-full-history').onclick = () => copyHistory(f);
  $('#hf').onchange = e => { location.hash = '#/hist/' + e.target.value; };
}

/* ---------- progression table and interactive trends ---------- */
let PG = {view: 'trends', range: '3M', from: '', to: ''}; // kept while the app is open, so switching exercise keeps the view
function prog(ex) {
  setNav('progress');
  if (!ex) { app().innerHTML = '<h1>Progress</h1><p class="muted">Your charts appear here after your first workout.</p><a class="btn pri" href="#/">Go to Home</a>'; return; }
  const all = W.filter(w => w.exercise === ex).sort((a,b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  let view = PG.view, range = PG.range, loadedCount = 12, dateFrom = PG.from, dateTo = PG.to, selected = null;
  const isoDate = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  const periodStart = months => { const d=new Date(); d.setHours(0,0,0,0); const day=d.getDate(); d.setDate(1); d.setMonth(d.getMonth()-months); const last=new Date(d.getFullYear(),d.getMonth()+1,0).getDate(); d.setDate(Math.min(day,last)); return isoDate(d); };
  const periodFiltered = () => {
    if (range === 'All') return all;
    if (range === 'Custom') return all.filter(w => (!dateFrom || w.date >= dateFrom) && (!dateTo || w.date <= dateTo));
    const months = ({'1M':1,'3M':3,'6M':6})[range] || 3;
    const from = periodStart(months), to = isoDate(new Date());
    return all.filter(w => w.date >= from && w.date <= to);
  };
  const filtered = () => periodFiltered();
  const bodyweightOnly = (() => {
    const working = all.flatMap(w => w.sets.filter(s => !s.warmup && !(s.seconds > 0)));
    return working.length > 0 && working.every(s => !(Number(s.weight) > 0));
  })();
  const exerciseMode = isTime(ex) ? 'timed' : bodyweightOnly ? 'bodyweight-reps' : 'weighted';
  const nonWeighted = exerciseMode !== 'weighted';
  const avg = values => values.length ? values.reduce((a,b)=>a+b,0)/values.length : null;
  const timedSets = w => w.sets.filter(s => !s.warmup && Number(s.seconds) > 0);
  const repSets = w => w.sets.filter(s => !s.warmup && !(Number(s.seconds) > 0) && Number(s.reps) > 0);
  const effortMetric = key => ({
    id:key, short:key==='rpe'?'Average RPE':'Average RIR', title:key==='rpe'?'Average Working-Set RPE':'Average Working-Set RIR', unit:()=>key.toUpperCase(), axisLabel:'Average '+key.toUpperCase(),
    value:w=>avg(w.sets.filter(s=>!s.warmup&&s[key]!=null&&s[key]!==''&&Number.isFinite(Number(s[key]))).map(s=>Number(s[key]))),
    fmt:v=>v.toFixed(1)+' '+key.toUpperCase(), desc:key==='rpe'?'Average recorded RPE across working sets.':'Average recorded repetitions in reserve across working sets.',
    info:{what:key==='rpe'?'Summarizes the RPE values recorded for working sets in each workout.':'Summarizes estimated repetitions in reserve for working sets in each workout.',calc:'Average the available values from sets not marked Warm-up. Sets without a recorded value are omitted.',use:'Compare effort ratings alongside repetitions or hold duration to understand how demanding the work was.',limit:'RPE and RIR are subjective estimates. Missing values are omitted; RPE and RIR are not interchangeable.'}
  });
  const duration = v => {const n=Math.max(0,Math.round(v));return n>=60?Math.floor(n/60)+':'+String(n%60).padStart(2,'0')+' min':n+' sec';};
  const metrics = exerciseMode === 'timed' ? [
    {id:'longest-hold', short:'Longest hold',title:'Longest Hold',unit:()=>'time',axisLabel:'Hold duration (seconds)',value:w=>{const a=timedSets(w);return a.length?Math.max(...a.map(s=>Number(s.seconds))):null;},fmt:duration,desc:'Longest working-set hold completed in each workout.',info:{what:'Shows the longest continuous hold in a working set during each workout.',calc:'For each workout, take the highest seconds value from sets not marked Warm-up.',use:'Track improvements in sustained hold capacity. Compare the same exercise variation and body position.',limit:'Duration alone does not measure technique, position, or effort.'}},
    {id:'total-hold', short:'Total hold, last workout',title:'Total Hold Duration',unit:()=>'seconds',axisLabel:'Total hold duration (seconds)',value:w=>{const a=timedSets(w);return a.length?a.reduce((n,s)=>n+Number(s.seconds),0):null;},fmt:duration,desc:'All working-set hold times added together for each workout.',info:{what:'Shows total time under hold across working sets in one workout.',calc:'Add seconds from all sets not marked Warm-up.',use:'Compare sessions with similar exercise variation and number of sets.',limit:'Total duration does not account for body position, technique, or effort.'}},
    effortMetric('rpe'), effortMetric('rir')
  ] : exerciseMode === 'bodyweight-reps' ? [
    {id:'best-reps', short:'Best set', title:'Best Set Repetitions', unit:()=>'reps', axisLabel:'Repetitions', value:w=>{const a=repSets(w);return a.length?Math.max(...a.map(s=>Number(s.reps))):null;}, fmt:v=>Math.round(v)+' reps', desc:'Highest working-set repetitions completed in each workout.', info:{what:'Shows the largest number of repetitions completed in any working set during each workout.',calc:'For each workout, find the highest repetitions value among sets not marked Warm-up. Timed sets are excluded.',use:'Track improvements in repetition capacity while comparing similar range of motion, tempo, and technique.',limit:'A higher repetition count does not automatically mean greater strength if technique, range of motion, or exercise variation changes.'}},
    {id:'total-reps', short:'Total reps, last workout', title:'Total Working Repetitions', unit:()=>'reps', axisLabel:'Total repetitions', value:w=>{const a=repSets(w);return a.length?a.reduce((sum,s)=>sum+Number(s.reps),0):null;}, fmt:v=>Math.round(v)+' reps', desc:'All working-set repetitions added together for each workout.', info:{what:'Shows the total repetitions completed across working sets in one workout.',calc:'Add repetitions from all sets not marked Warm-up. Timed sets are excluded.',use:'Monitor total repetition workload and compare sessions with similar sets and technique.',limit:'Total repetitions do not account for range of motion, tempo, body position, or proximity to failure.'}},
    effortMetric('rpe'), effortMetric('rir')
  ] : [
    {id:'load', short:'Top set', title:'Top Set Load', unit:()=>S.unit, axisLabel:'Weight ('+S.unit+')', value:w=>{const a=w.sets.filter(s=>!s.warmup && !(s.seconds>0)); return a.length?Math.max(...a.map(s=>s.weight)):null;}, fmt:v=>fwu(v), desc:'The heaviest weight lifted in a working set during each workout.', info:{what:'Shows the heaviest working-set load you lifted for this exercise in each workout.',calc:'For each workout, take the highest recorded weight among sets that are not marked Warm-up. Timed sets are excluded.',use:'Track whether the load you can handle is increasing over time.',limit:'This metric does not account for repetitions, effort, range of motion, or technique.'}},
    {id:'orm', short:'Estimated 1RM', title:'Estimated 1RM', unit:()=>S.unit, axisLabel:'Estimated 1RM ('+S.unit+')', value:w=>{const a=w.sets.filter(s=>!s.warmup && !(s.seconds>0) && s.reps>=1 && s.reps<=10); return a.length?Math.max(...a.map(s=>s.weight*(1+s.reps/30))):null;}, fmt:v=>Math.round(S.unit==='kg'?v*LB:v).toLocaleString('en-US')+' '+S.unit, desc:'Highest Epley estimate from working sets of 1–10 reps.', info:{what:'Estimates the maximum weight you might lift once, based on a recorded working set.',calc:'For each eligible working set of 1–10 reps: estimated 1RM = weight × (1 + reps ÷ 30). Warm-up and timed sets are excluded.',use:'Monitor estimated strength and help select training loads.',limit:'Accuracy varies by exercise, lifter, repetition count, technique, and effort. This is not a tested maximum.'}},
    {id:'volume', short:'Volume, last workout', title:'Total Training Volume', unit:()=>S.unit+'·reps', axisLabel:'Volume ('+S.unit+' × reps)', value:w=>{const a=w.sets.filter(s=>!s.warmup && !(s.seconds>0)); return a.length?a.reduce((sum,s)=>sum+s.weight*s.reps,0):null;}, fmt:v=>Math.round(S.unit==='kg'?v*LB:v).toLocaleString('en-US')+' '+S.unit, desc:'Working-set weight × repetitions, summed for each workout.', info:{what:'Represents external load-volume performed for this exercise in one workout.',calc:'For every working set, multiply weight × repetitions, then add the results. Warm-up and timed sets are excluded.',use:'Track changes in external load-volume over time.',limit:'Volume alone does not tell you how hard sets were or how well you recovered.'}}
  ];
  const tagSummary = ws => {
    const counts = TAGS.map(tag => ({tag,count:ws.reduce((n,w)=>n+w.sets.filter(s=>!s.warmup && Array.isArray(s.tags) && s.tags.includes(tag)).length,0)})).filter(x=>x.count);
    return `<section class="trend-tags"><h2>Tags on working sets</h2>${counts.length ? `<div class="rows">${counts.map(x=>`<div><span>${esc(x.tag)}</span><span>${plural(x.count,'set')}</span></div>`).join('')}</div>` : '<p class="muted">No tags recorded in this period.</p>'}</section>`;
  };
  // chart scale in the shown unit, with up to four round gridlines
  const shown = (m, v) => S.unit === 'kg' && ['load', 'orm', 'volume'].includes(m.id) ? v * LB : v;
  const ticks = (min, max) => {
    if (max === min) { const p = Math.max(1, max * .05); min = Math.max(0, min - p); max += p; }
    const raw = (max - min) / 2, mag = Math.pow(10, Math.floor(Math.log10(raw))), step = [1, 2, 2.5, 5, 10].map(k => k * mag).find(k => k >= raw - 1e-9);
    const out = []; for (let k = Math.floor(min / step + 1e-9), end = Math.ceil(max / step - 1e-9); k <= end; k++) out.push(Math.round(k * step * 100) / 100);
    return out;
  };
  const LATEST = ['volume', 'rpe', 'rir', 'total-reps', 'total-hold']; // these headline the latest workout; the others headline the best in the period
  const details = (w, m) => `<div class="trend-details box"><div class="split"><strong>${dayName(w.date)} · ${esc(m.fmt(m.value(w)))}</strong><button type="button" class="x-btn" id="trend-close" aria-label="Close workout details">${svgIcon(IC.x, 22, 2.5)}</button></div>${w.sets.map((s, i) => `<div>${isWarm(s) ? 'Warm-up' : 'Set ' + w.sets.slice(0, i + 1).filter(x => !isWarm(x)).length}: ${setBig(s)} <span class="muted">${esc([effortTxt(s), ...tagsOf(s)].filter(Boolean).join(', '))}</span></div>`).join('')}${w.comment ? `<p class="muted note-text">“${esc(w.comment)}”</p>` : ''}</div>`;
  const graph = (m, ws, first) => {
    const points = ws.map(w => ({w, v: m.value(w)})).filter(p => p.v != null);
    const head = v => `<div class="split"><h2>${m.short}<button type="button" class="trend-info" data-info="${m.id}" aria-label="About ${m.title}">i</button></h2>${v ? `<b class="trend-value">${esc(v)}</b>` : ''}</div>`;
    if (!points.length) return `<section class="trend-card" data-mid="${m.id}">${head('')}<p class="muted">${m.id === 'rpe' || m.id === 'rir' ? 'No ' + m.id.toUpperCase() + ' recorded in this period.' : 'No working sets in this period.'}</p></section>`;
    const last = points[points.length - 1], best = LATEST.includes(m.id) ? last : points.reduce((b, p) => p.v >= b.v ? p : b, points[0]), diff = last.v - points[0].v, moved = Math.abs(diff) > 1e-6;
    const change = points.length < 2 ? 'One workout in this period' : (moved ? (diff > 0 ? 'Up ' : 'Down ') + m.fmt(Math.abs(diff)) : 'No change') + ' since ' + dayName(points[0].w.date);
    const sub = best.v > last.v + 1e-6 ? `Best in this period. Latest ${m.fmt(last.v)}, ${change[0].toLowerCase() + change.slice(1)}` : change;
    const width = 372, height = first ? 140 : 120, left = 46, right = 10, top = 10, bottom = 24, vals = points.map(p => shown(m, p.v)), tk = ticks(Math.min(...vals), Math.max(...vals)), lo = tk[0], hi = tk[tk.length - 1];
    // workouts are spaced by date; several on one day sit side by side
    const dayNo = points.map((p, i) => Date.parse(p.w.date + 'T00:00:00Z') / DAY + .3 * (i - points.findIndex(q => q.w.date === p.w.date))), span = dayNo[dayNo.length - 1] - dayNo[0];
    const x = i => span ? left + 8 + (dayNo[i] - dayNo[0]) * (width - left - right - 8) / span : (left + width - right) / 2;
    const y = v => top + (hi - v) * (height - top - bottom) / (hi - lo);
    const grid = tk.map(k => `<line class="gridline" x1="${left}" y1="${y(k).toFixed(1)}" x2="${width}" y2="${y(k).toFixed(1)}"/><text class="axis-label" x="${left - 8}" y="${(y(k) + 4.5).toFixed(1)}" text-anchor="end">${k.toLocaleString('en-US')}</text>`).join('');
    const mid = points.length > 2 ? points.reduce((b, p, i) => Math.abs(x(i) - (left + width) / 2) < Math.abs(x(b) - (left + width) / 2) ? i : b, 0) : -1, edge = points.length - 1;
    const label = (i, a) => `<text class="axis-label" x="${x(i).toFixed(1)}" y="${height - 4}" text-anchor="${a}">${dayName(points[i].w.date).replace(/, \d{4}$/, t => ' ’' + t.slice(4))}</text>`;
    const dates = (edge ? label(0, 'start') + label(edge, 'end') : label(0, 'middle')) + (mid > 0 && x(mid) > 150 && x(mid) < 260 && x(edge) - x(0) > 200 ? label(mid, 'middle') : '');
    const dots = points.map((p, i) => `<g class="trend-point" data-point="${esc(p.w.id)}" data-metric="${m.id}" data-x="${x(i)}" tabindex="0" role="button" aria-label="${dayName(p.w.date)}, ${esc(m.fmt(p.v))}"><circle cx="${x(i).toFixed(1)}" cy="${y(vals[i]).toFixed(1)}" r="${i === edge ? 5 : 3.5}"/><circle class="point-hit" cx="${x(i).toFixed(1)}" cy="${y(vals[i]).toFixed(1)}" r="13"/>${p.w.comment ? `<circle class="comment-dot" cx="${x(i).toFixed(1)}" cy="${(y(vals[i]) - 9).toFixed(1)}" r="2.5"/>` : ''}</g>`).join('');
    return `<section class="trend-card" data-mid="${m.id}">${head(m.fmt(best.v))}<p class="muted">${esc(sub)}</p><div class="trend-plot"><svg viewBox="0 0 ${width} ${height}" role="group" aria-label="${m.title} chart" data-trend-svg="${m.id}">${grid}<path class="trend-line" d="${points.map((p, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(vals[i]).toFixed(1)).join(' ')}"/><line class="crosshair" data-crosshair="${m.id}" x1="0" y1="${top}" x2="0" y2="${height - bottom}" style="display:none"/>${dots}${dates}</svg></div></section>`;
  };
  const render = () => {
    PG = {view, range, from: dateFrom, to: dateTo};
    const wsForSets = filtered();
    const ws = filtered();
    const table = all.length ? (() => {
      const setHistory = wsForSets;
      const rows = setHistory.slice(-loadedCount).slice().reverse();
      const setCount = Math.max(4, ...all.map(w => w.sets.length));
      const workingSets = all.flatMap(w => w.sets.filter(s => !s.warmup && !(s.seconds > 0)));
      const bestLoad = workingSets.length ? Math.max(...workingSets.map(s => s.weight)) : null;
      const latest = rows[0];
      const previous = latest ? prevOf(ex, latest.date, latest) : null;
      const compareRows = latest && previous ? (() => {
        // Align working sets by working-set order, not by their original row numbers.
        // Different warm-up counts must not shift a working set against a warm-up set.
        const latestWorking = latest.sets.filter(s => !s.warmup);
        const previousWorking = previous.sets.filter(s => !s.warmup);
        return Array.from({length:Math.max(latestWorking.length, previousWorking.length)}, (_,i) => {
          const cur=latestWorking[i], prev=previousWorking[i];
          if (!cur && !prev) return '';
          const cell = s => s ? `${fwd(s.weight)} × ${repsC(s)}` : '—';
          let change='';
          if (cur && prev) {
            const delta = (now, before, unit) => {
              const d=Math.round((Number(now)-Number(before))*100)/100;
              return d>0 ? `<span class="set-change positive">+${(unit==='reps'||unit==='sec')?d:fw(d)} ${unit}</span>` : d<0 ? `<span class="set-change negative">${(unit==='reps'||unit==='sec')?d:fw(d)} ${unit}</span>` : '';
            };
            if (Number(cur.seconds)>0 && Number(prev.seconds)>0) {
              change=delta(cur.seconds,prev.seconds,'sec') || '<span class="set-change neutral">No change</span>';
            } else if (!(Number(cur.seconds)>0) && !(Number(prev.seconds)>0)) {
              const parts=[];
              if (exerciseMode==='weighted') parts.push(delta(cur.weight,prev.weight,S.unit));
              parts.push(delta(cur.reps,prev.reps,'reps'));
              change=parts.filter(Boolean).join('<br>') || '<span class="set-change neutral">No change</span>';
            }
          }
          return `<div class="compare-line"><strong>S${i+1}</strong><span>${cell(cur)}</span><span class="compare-arrow">vs</span><span>${cell(prev)}</span>${change}</div>`;
        }).join('');
      })() : '';
      const comparison = previous ? `<section class="progress-compare"><h2>Latest vs previous workout</h2><p class="muted">${dayName(latest.date)} compared with ${dayName(previous.date)}</p><div class="compare-head"><span>Set</span><span>Latest</span><span></span><span>Previous</span><span>Change</span></div>${compareRows}</section>` : '';
      const body = rows.map(w => {
        const prior=prevOf(ex,w.date,w);
        const tds=Array.from({length:setCount},(_,i)=>{
          const set=w.sets[i]; if(!set) return '<td></td>';
          const old=prior&&prior.sets[i]&&!prior.sets[i].warmup?prior.sets[i]:null;
          const improved=!!(set&&!set.warmup&&!(set.seconds>0)&&old&&!(old.seconds>0)&&set.weight>old.weight&&set.reps>=old.reps);
          const pb=!!(!set.warmup&&!(set.seconds>0)&&bestLoad!=null&&set.weight===bestLoad);
          const cls=[set.warmup?'warmup-cell':'',!set.warmup&&set.weight>0&&set.weight===bestLoad?'pb-cell':'',improved?'improved-cell':''].filter(Boolean).join(' ');
          return `<td class="${cls}"${pb?' title="Personal best working-set load"':''}${improved?' title="Heavier than the corresponding set in the previous workout, with at least as many reps"':''}>${fwd(set.weight)}×${repsC(set)}${pb?'<span class="cell-mark" aria-label="Personal best">★</span>':''}</td>`;
        }).join('');
        return `<tr><td class="date-cell"><strong>${fmtShort(w.date)}</strong></td>${tds}</tr>`;
      }).join('');
      return `<div class="tw"><table class="progress-table"><thead><tr><th class="date-head">Date</th>${Array.from({length:setCount},(_,i)=>`<th>S${i+1}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div><div class="progress-legend"><span><i class="legend-orange"></i> Warm-up</span><span><i class="legend-blue"></i> Improved set</span><span>★ Personal best load</span></div><p class="muted">${rows.length < setHistory.length ? `Showing ${rows.length} of ${setHistory.length} workouts · ` : `${rows.length} workouts · `}Newest first. Weights in ${S.unit}. Swipe the table sideways to see more sets.</p>${range!=='All'&&rows.length<setHistory.length?`<button type="button" class="btn" id="load-next-12">Load next 12</button>`:''}${comparison}`;
    })() : '<p class="muted">No workouts yet.</p>';
    const dateControls = range==='Custom'?`<div class="split muted"><span>${dateFrom&&dateTo?`${dayName(dateFrom)} to ${dayName(dateTo)}`:'Choose workout dates'}</span><button type="button" class="btn sm fit" id="edit-progress-dates">Edit dates</button></div>`:'';
    const opts = XL.filter(e => !e.hidden || e.id === ex || W.some(w => w.exercise === e.id));
    app().innerHTML=`<header class="top"><h1>Progress</h1>${view==='trends'&&all.length?'<button type="button" class="btn sm fit" id="trend-save-image">Save image</button><button type="button" class="btn sm fit" id="trend-print-pdf">Print / PDF</button>':''}</header>
      <div class="controls">${pick('pe','Exercise',opts.map(e=>`<option value="${e.id}"${e.id===ex?' selected':''}>${esc(e.name)}</option>`).join(''))}${seg('View','view',[['trends','Trends'],['sets','Sets']],view)}${seg('Time range','range',['1M','3M','6M','All','Custom'],range)}${dateControls}</div>`+
      (!all.length?`<p class="muted">No ${esc(NAME[ex])} workouts yet. Your charts appear here after the first one.</p><a class="btn pri" href="#/new/${ex}">Log ${esc(NAME[ex])}</a>`:view==='sets'?table:`${metrics.map((m,i)=>graph(m,ws,!i)).join('')}${nonWeighted?tagSummary(ws):''}<p class="hint">Tap a chart to see that workout. Warm-up sets are left out.${ws.some(w=>w.comment)?' A small orange dot marks a workout with a note.':''}</p>`);
    $('#pe').onchange=e=>{location.hash='#/prog/'+e.target.value;};
    const exportData = () => metrics.map(m => ({
      metric:m,
      rows:filtered().map(w=>({date:w.date,id:w.id,value:m.value(w)})).filter(r=>r.value!=null)
    }));
    const milestoneIndexes = rows => {
      if(rows.length<=12) return new Set(rows.map((_,i)=>i));
      const keep=new Set([0,rows.length-1]);
      const monthLatest=new Map();
      rows.forEach((r,i)=>monthLatest.set(r.date.slice(0,7),i));
      monthLatest.forEach(i=>keep.add(i));
      const best=rows.reduce((bi,r,i)=>r.value>rows[bi].value?i:bi,0);
      keep.add(best);
      return keep;
    };
    const exportGraphMarkup = () => {
      const cards=metrics.map(m=>document.querySelector(`.trend-card[data-mid="${m.id}"]`)), data=exportData();
      const W=1400, sectionH=500, tagSectionH=nonWeighted?260:0, H=150+sectionH*metrics.length+tagSectionH;
      const styles=`.t{font-family:Arial,sans-serif;fill:#e8edf5}.muted{font-family:Arial,sans-serif;fill:#aeb9c8}.axis{stroke:#718096;stroke-width:1.2}.gridline{stroke:#526176;stroke-dasharray:3 4;opacity:.8}.trend-line{fill:none;stroke:#42a5ff;stroke-width:2.8;stroke-linecap:round;stroke-linejoin:round}.trend-point circle:first-child{fill:#42a5ff;stroke:#182536;stroke-width:1.5}.comment-dot{fill:#d69a38;stroke:#101923;stroke-width:1.5}.axis-label{fill:#aeb9c8;font-family:Arial,sans-serif;font-size:10px}.value-label{fill:#e8edf5;font-family:Arial,sans-serif;font-size:8.5px;font-weight:700;paint-order:stroke;stroke:#101923;stroke-width:2px;stroke-linejoin:round}`;
      const sections=data.map((d,i)=>{
        const y=110+i*sectionH, card=cards[i];
        const title=d.metric.title, unit=d.metric.unit(), desc=d.metric.desc, rows=d.rows;
        // Match the live Trends headline: best value for performance metrics,
        // latest workout value for per-workout training volume.
        const headlineRow = rows.length ? (d.metric.id === 'volume'
          ? rows[rows.length - 1]
          : rows.reduce((best, row) => row.value > best.value ? row : best, rows[0])) : null;
        let headlineValue = '';
        if (headlineRow && ['load','orm','volume'].includes(d.metric.id)) {
          headlineValue = d.metric.id === 'volume'
            ? Math.round((S.unit === 'kg' ? headlineRow.value * LB : headlineRow.value) * 10) / 10
            : (d.metric.id === 'orm' ? Math.round(headlineRow.value * 100) / 100 : fw(headlineRow.value));
          headlineValue = Number(headlineValue).toLocaleString('en-US', {maximumFractionDigits: d.metric.id === 'orm' ? 2 : 1});
        }
        const source=card?.querySelector('.trend-plot svg');
        let plot='';
        if(source&&rows.length){
          const clone=source.cloneNode(true);
          clone.querySelectorAll('.point-hit').forEach(n=>n.remove());
          clone.querySelectorAll('[tabindex],[role],[data-point],[data-metric],[data-x]').forEach(n=>{n.removeAttribute('tabindex');n.removeAttribute('role');n.removeAttribute('data-point');n.removeAttribute('data-metric');n.removeAttribute('data-x');});
          const keep=milestoneIndexes(rows);
          const pointEls=[...clone.querySelectorAll('.trend-point')];
          pointEls.forEach((g,idx)=>{
            if(!keep.has(idx)) return;
            const dot=g.querySelector('circle'); if(!dot)return;
            const cx=Number(dot.getAttribute('cx')), cy=Number(dot.getAttribute('cy'));
            const sv=shown(d.metric,rows[idx].value), val=d.metric.id==='volume'?Math.round(sv).toLocaleString('en-US'):Math.round(sv*10)/10;
            const label=document.createElementNS('http://www.w3.org/2000/svg','text');
            label.setAttribute('x',cx);label.setAttribute('y',Math.max(9,cy-9));label.setAttribute('text-anchor','middle');label.setAttribute('class','value-label');label.textContent=String(val);
            g.appendChild(label);
          });
          plot=`<svg x="115" y="${y+115}" width="1170" height="300" viewBox="-14 -10 400 172" preserveAspectRatio="xMidYMid meet">${clone.innerHTML}<text x="209" y="158" text-anchor="middle" class="axis-label">Workout Date</text><text x="-4" y="65" text-anchor="middle" class="axis-label" transform="rotate(-90 -4 65)">${esc(d.metric.axisLabel)}</text></svg>`;
        } else plot=`<text class="muted" x="80" y="${y+245}" font-size="22">No eligible working-set data in this period.</text>`;
        return `<g><text class="t" x="65" y="${y+35}" font-size="31" font-weight="700">${esc(title)}</text>${headlineValue!==''?`<text x="1190" y="${y+35}" text-anchor="end" font-family="Arial,sans-serif" font-size="22" font-weight="700" fill="#42a5ff">${esc(headlineValue)}</text>`:''}<text class="muted" x="1335" y="${y+35}" text-anchor="end" font-size="22">${esc(unit)}</text><text class="muted" x="65" y="${y+68}" font-size="17">${esc(desc)}</text>${plot}${i<metrics.length-1?`<line x1="65" y1="${y+sectionH-8}" x2="1335" y2="${y+sectionH-8}" stroke="#344256" stroke-width="1"/>`:''}</g>`;
      }).join('');
      const tagRows=nonWeighted?TAGS.map(tag=>({tag,count:filtered().reduce((n,w)=>n+w.sets.filter(s=>!s.warmup&&Array.isArray(s.tags)&&s.tags.includes(tag)).length,0)})).filter(x=>x.count):[];
      const tagExport=nonWeighted?`<g><text class="t" x="65" y="${110+sectionH*metrics.length+35}" font-size="31" font-weight="700">Set Tag Summary</text><text class="muted" x="65" y="${110+sectionH*metrics.length+68}" font-size="17">Working-set tag counts in the selected date range; tags are descriptive, not numerical scores.</text>${tagRows.map((r,i)=>`<text class="t" x="85" y="${110+sectionH*metrics.length+112+i*27}" font-size="21">${esc(r.tag)}: ${r.count} ${r.count===1?'set':'sets'}</text>`).join('')||`<text class="muted" x="85" y="${110+sectionH*metrics.length+112}" font-size="21">No working-set tags recorded.</text>`}</g>`:'';
      return `<svg class="charts" xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><style>${styles}</style><rect width="100%" height="100%" fill="#101923"/><text class="t" x="65" y="48" font-size="27" font-weight="700">${esc(NAME[ex])} · ${esc(range)} · ${esc(new Date().toLocaleDateString())}</text><text class="muted" x="65" y="78" font-size="16">${data[0].rows.length} workouts · ${nonWeighted?(exerciseMode==='timed'?'bodyweight · timed':'bodyweight · reps'):esc(S.unit)}</text>${sections}${tagExport}</svg>`;
    };
    const fileBase=()=>`${String(NAME[ex]||'Exercise').replace(/[^a-z0-9]+/gi,'-').replace(/^-|-$/g,'')}-Trends-${range}-${today()}`;
    const imageButton=$('#trend-save-image'); if(imageButton) imageButton.onclick=()=>{
      const svg=exportGraphMarkup(), blob=new Blob([svg],{type:'image/svg+xml;charset=utf-8'}), url=URL.createObjectURL(blob), img=new Image();
      img.onload=()=>{const canvas=document.createElement('canvas');canvas.width=2100;canvas.height=Math.round(2100*img.height/img.width);const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0,canvas.width,canvas.height);URL.revokeObjectURL(url);canvas.toBlob(png=>{if(!png){alert('Could not create the PNG image on this browser.');return;}const a=document.createElement('a');const pngUrl=URL.createObjectURL(png);a.href=pngUrl;a.download=fileBase()+'.png';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(pngUrl),3000);},'image/png');};
      img.onerror=()=>{URL.revokeObjectURL(url);alert('Could not create the graph image on this browser. Try Print / PDF instead.');};img.src=url;
    };
    const printButton=$('#trend-print-pdf'); if(printButton) printButton.onclick=()=>{
      const svg=exportGraphMarkup(), win=window.open('','_blank');
      if(!win){alert('The browser blocked the print window. Allow pop-ups for this app and try again.');return;}
      const data=exportData();
      const appendix=data.map(d=>`<section class="appendix"><h2>${esc(d.metric.title)} — Complete workout data</h2><table><thead><tr><th>Workout date</th><th>${esc(d.metric.title)} (${esc(d.metric.unit())})</th></tr></thead><tbody>${d.rows.map(r=>`<tr><td>${esc(fmtDate(r.date))}</td><td>${esc(d.metric.fmt(r.value))}</td></tr>`).join('')}</tbody></table></section>`).join('')+(nonWeighted?`<section class="appendix"><h2>Set Tag Summary</h2><table><thead><tr><th>Tag</th><th>Working sets</th></tr></thead><tbody>${TAGS.map(tag=>({tag,count:filtered().reduce((n,w)=>n+w.sets.filter(s=>!s.warmup&&Array.isArray(s.tags)&&s.tags.includes(tag)).length,0)})).filter(x=>x.count).map(x=>`<tr><td>${esc(x.tag)}</td><td>${x.count}</td></tr>`).join('')}</tbody></table></section>`:'');
      win.document.open();win.document.write(`<!doctype html><html><head><title>${esc(fileBase())}</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>@page{size:A4 portrait;margin:10mm}*{box-sizing:border-box}html,body{margin:0;padding:0;background:#101923;color:#e8edf5;font:12px Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}.chart-page{break-inside:avoid;page-break-inside:avoid}.charts{width:100%;height:auto;max-height:250mm;display:block;margin:0 auto;break-inside:avoid;page-break-inside:avoid}.appendix{page-break-before:always;break-before:page;padding:4mm 0}h1{font-size:20px;margin:0 0 12px}h2{font-size:16px;margin:0 0 10px;color:#42a5ff}table{width:100%;border-collapse:collapse;font-size:11px}th,td{padding:6px 8px;border:1px solid #405066;text-align:left}th{background:#173c60;color:#fff}tr{break-inside:avoid;page-break-inside:avoid}tbody tr:nth-child(even){background:#172331}@media screen{body{padding:16px}.charts{max-width:900px;margin:auto}.appendix{max-width:900px;margin:30px auto}}</style></head><body><section class="chart-page"><h1>${esc(NAME[ex])} · ${esc(range)} · ${esc(new Date().toLocaleDateString())}</h1>${svg}</section>${appendix}<script>window.onload=()=>setTimeout(()=>window.print(),300)<\/script></body></html>`);win.document.close();
    };
    document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>{view=b.dataset.view;selected=null;render();});
    const openDates=()=>{
      const el=openSheet('Custom dates','',`<div class="row"><div class="field"><label for="progress-date-from">From</label><input type="date" id="progress-date-from" value="${dateFrom}"></div><div class="field"><label for="progress-date-to">To</label><input type="date" id="progress-date-to" value="${dateTo}"></div></div><div class="err" id="date-err" role="alert"></div><div class="row"><button type="button" class="btn" id="cancel-progress-dates">Cancel</button><button type="button" class="btn pri" id="apply-progress-dates">Apply</button></div>`);
      el.querySelector('#cancel-progress-dates').onclick=()=>closeSheet();
      el.querySelector('#apply-progress-dates').onclick=()=>{const a=$('#progress-date-from').value,b=$('#progress-date-to').value;if(!a||!b||a>b){$('#date-err').textContent=!a||!b?'Choose both a start date and an end date.':'The start date must be on or before the end date.';return;}dateFrom=a;dateTo=b;range='Custom';loadedCount=12;selected=null;closeSheet();render();};
    };
    document.querySelectorAll('[data-range]').forEach(btn=>btn.onclick=()=>{
      if(btn.dataset.range==='Custom'){openDates();return;}
      range=btn.dataset.range;loadedCount=12;selected=null;render();
    });
    $('#edit-progress-dates')?.addEventListener('click',openDates);
    const loadNext=$('#load-next-12'); if(loadNext) loadNext.onclick=()=>{loadedCount=Math.min(filtered().length,loadedCount+12);render();};
    document.querySelectorAll('[data-info]').forEach(b=>b.onclick=()=>{const m=metrics.find(x=>x.id===b.dataset.info);if(!m)return;const el=openSheet(m.title,'',`<div class="info"><h3>What it shows</h3><p>${m.info.what}</p><h3>How it is calculated</h3><p>${m.info.calc}</p><h3>How to use it in training</h3><p>${m.info.use}</p><h3>Limitations</h3><p>${m.info.limit}</p></div><button type="button" class="btn pri" id="info-close">Close</button>`);el.querySelector('#info-close').onclick=()=>closeSheet();});
    let drawn='';
    const syncSelection=()=>{
      const key=selected?selected.metric+'/'+selected.id:''; if(key===drawn)return; drawn=key;
      let point=null;
      document.querySelectorAll('[data-point]').forEach(el=>{const on=!!selected&&el.dataset.point===selected.id&&el.dataset.metric===selected.metric;el.classList.toggle('selected',on);if(on)point=el;});
      document.querySelectorAll('[data-crosshair]').forEach(line=>{const on=!!point&&point.dataset.metric===line.dataset.crosshair;if(on){line.setAttribute('x1',point.dataset.x);line.setAttribute('x2',point.dataset.x);}line.style.display=on?'':'none';});
      document.querySelector('.trend-details')?.remove();
      if(selected){const w=all.find(x=>x.id===selected.id),m=metrics.find(x=>x.id===selected.metric),card=document.querySelector(`.trend-card[data-mid="${selected.metric}"]`);if(w&&m&&card){card.insertAdjacentHTML('beforeend',details(w,m));$('#trend-close').onclick=()=>{selected=null;syncSelection();};}}
    };
    // Horizontal graph drags select continuously; vertical gestures remain native page scrolling.
    document.querySelectorAll('[data-trend-svg]').forEach(svg=>{
      let start=null, axis=null, moved=false;
      const nearest=clientX=>{
        const pt=svg.createSVGPoint();pt.x=clientX;pt.y=0;
        const local=pt.matrixTransform(svg.getScreenCTM().inverse());
        const points=[...svg.querySelectorAll('[data-point]')];
        if(!points.length)return;
        const hit=points.reduce((best,p)=>Math.abs(Number(p.dataset.x)-local.x)<Math.abs(Number(best.dataset.x)-local.x)?p:best,points[0]);
        selected={id:hit.dataset.point,metric:hit.dataset.metric};syncSelection();
      };
      svg.addEventListener('pointerdown',e=>{if(e.pointerType==='mouse'&&e.button!==0)return;const focused=svg.querySelector('.trend-point:focus');if(focused)focused.blur();start={x:e.clientX,y:e.clientY};axis=null;moved=false;});
      svg.addEventListener('pointermove',e=>{
        if(!start)return;const dx=e.clientX-start.x,dy=e.clientY-start.y;
        if(!axis&&Math.hypot(dx,dy)>8)axis=Math.abs(dx)>Math.abs(dy)?'x':'y';
        if(axis==='x'){moved=true;nearest(e.clientX);}
      });
      const finish=e=>{if(start&&axis==='x'&&moved){nearest(e.clientX);e.preventDefault();}start=null;axis=null;};
      svg.addEventListener('pointerup',finish);svg.addEventListener('pointercancel',()=>{start=null;axis=null;});
      svg.addEventListener('click',e=>{if(moved){e.preventDefault();e.stopPropagation();moved=false;return;}nearest(e.clientX);});
    });
    document.querySelectorAll('[data-point]').forEach(el=>el.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();selected={id:el.dataset.point,metric:el.dataset.metric};syncSelection();}}));
  };
  render();
}

/* ---------- settings, export / import ---------- */
const exportJson = () => { download('my-strength-log-' + today() + '.json', 'application/json',
  JSON.stringify({app: 'My Strength Log', version: 3, weightUnit: 'lb', exportedAt: new Date().toISOString(), exercises: XL, workouts: W.slice().sort(byNew)}, null, 2)); ls('lastBackup', new Date().toISOString()); ls('backupSnooze', '0'); };
function delEx(id) {
  setNav('settings');
  const e = XL.find(x => x.id === id), ws = e ? W.filter(w => w.exercise === id) : [];
  if (!e || !ws.length) { location.hash = '#/exercises'; return; }
  const ds = ws.map(w => w.date).sort(), n = ws.length;
  app().innerHTML = hdr('Delete exercise', '#/exercises', 'Exercises') + `<section class="stack"><h2>${esc(e.name)}</h2>
  <div class="err">This permanently deletes the exercise and ${n} workout${n > 1 ? 's' : ''} (${fmtDate(ds[0])}${ds[0] !== ds[n - 1] ? ' to ' + fmtDate(ds[n - 1]) : ''}). It cannot be undone.</div>
  <div class="muted">To keep the history, use Hide instead.</div>
  <button class="btn" id="bk">Back up first (recommended)</button>
  <label for="dw">Type DELETE to confirm</label>
  <input id="dw" autocomplete="off" autocapitalize="characters" spellcheck="false">
  <div id="err" class="err" role="alert"></div>
  <button class="btn danger" id="dgo" disabled>Delete exercise</button></section>`;
  const ok = () => $('#dw').value.trim().toUpperCase() === 'DELETE';
  $('#dw').oninput = () => { $('#dgo').disabled = !ok(); };
  $('#bk').onclick = () => { exportJson(); $('#err').textContent = ''; };
  $('#dgo').onclick = async () => {
    if (!ok()) return;
    clearUndo();
    try { await tx('readwrite', st => ws.forEach(w => st.delete(w.id))); } catch (err) { $('#err').textContent = 'Could not delete: ' + (err && err.message || 'storage error'); return; }
    dropDrafts((k, d) => k === 'x:' + id || (d && d.ex === id));
    XL = XL.filter(x => x.id !== id); saveXL(); W = await dbAll(); location.hash = '#/exercises';
  };
}
function download(name, type, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], {type})); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const csvCell = v => { v = String(v == null ? '' : v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
// checks one workout from an import file against the same limits as the workout form; returns a clean copy, or null if it is not valid
function cleanWorkout(w, k) {
  if (!w || typeof w !== 'object' || typeof w.exercise !== 'string' || !/^[a-z0-9-]{1,40}$/.test(w.exercise) || !realDate(w.date) || !Array.isArray(w.sets) || !w.sets.length || w.sets.length > 200) return null;
  const given = typeof w.id === 'string' || typeof w.id === 'number' ? String(w.id) : '', id = /^[A-Za-z0-9_-]{1,64}$/.test(given) ? given : uid();
  const whole = (v, min, max) => v != null && v !== '' && Number.isInteger(Number(v)) && Number(v) >= min && Number(v) <= max;
  const sets = [];
  for (const s of w.sets) {
    if (!s || typeof s !== 'object' || s.weight == null || String(s.weight).trim() === '') return null;
    const timed = s.seconds != null && s.seconds !== '', weight = Number(s.weight) * k;
    if (!(weight >= 0 && weight <= 5000 / LB) || !(timed ? whole(s.seconds, 1, 7200) : whole(s.reps, 1, 1000))) return null;
    sets.push({workoutId: id, setNumber: sets.length + 1, weight, reps: timed ? 0 : Number(s.reps), ...(timed ? {seconds: Number(s.seconds)} : {}),
      performance: typeof s.performance === 'string' ? s.performance : 'Good', ...(whole(s.rpe, 6, 10) ? {rpe: Number(s.rpe)} : {}), ...(whole(s.rir, 0, 4) ? {rir: Number(s.rir)} : {}),
      tags: Array.isArray(s.tags) ? s.tags.filter(t => TAGS.includes(t) || t === 'Warm-up') : (TAGS.includes(s.performance) ? [s.performance] : []), ...(s.warmup === true ? {warmup: true} : {})});
  }
  const now = new Date().toISOString(), stamp = v => { const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isNaN(t) ? now : new Date(t).toISOString(); };
  return {id, exercise: w.exercise, date: w.date, comment: typeof w.comment === 'string' ? w.comment : '', createdAt: stamp(w.createdAt), updatedAt: stamp(w.updatedAt), sets};
}
function exercises() {
  setNav('settings');
  app().innerHTML = hdr('Exercises', '#/settings', 'Settings') + `<p class="muted">Hide removes an exercise from Home and keeps its history.</p><div id="msg" class="err" role="alert"></div>
  <ul class="list">${XL.map(e => `<li class="manage"><span class="grow"><strong>${esc(e.name)}</strong><small>${e.hidden ? 'Hidden, ' : ''}${plural(W.filter(w => w.exercise === e.id).length, 'workout')}</small></span><button class="btn sm" data-h="${e.id}" aria-label="${e.hidden ? 'Show' : 'Hide'} ${esc(e.name)}">${e.hidden ? 'Show' : 'Hide'}</button><button class="btn sm danger" data-d="${e.id}" aria-label="Delete ${esc(e.name)}">Delete</button></li>`).join('') || '<li class="muted">None yet.</li>'}</ul>
  <a class="btn" href="#/add">Add exercise</a>`;
  document.querySelectorAll('[data-h]').forEach(b => b.onclick = () => { const e = XL.find(x => x.id === b.dataset.h); e.hidden = !e.hidden; saveXL(); exercises(); });
  document.querySelectorAll('[data-d]').forEach(b => b.onclick = async () => {
    const e = XL.find(x => x.id === b.dataset.d);
    if (W.some(w => w.exercise === e.id)) { location.hash = '#/delete/' + e.id; return; } // has history: typed confirmation screen
    if (!confirm(`Delete “${e.name}”?`)) return;
    clearUndo();
    dropDrafts((k, d) => k === 'x:' + e.id || (d && d.ex === e.id));
    XL = XL.filter(x => x.id !== e.id); saveXL(); exercises();
  });
}
function settings() {
  setNav('settings');
  const last = ls('lastBackup') || '', since = W.filter(w => w.updatedAt > last).length, stamp = new Date(last), iso = last && !Number.isNaN(stamp.getTime()) ? stamp.getFullYear() + '-' + String(stamp.getMonth() + 1).padStart(2, '0') + '-' + String(stamp.getDate()).padStart(2, '0') : '';
  app().innerHTML = `<h1>Settings</h1>
  <section class="stack"><h2>Your data</h2><p class="muted">Save a backup to keep your workouts safe.</p>
   <div class="rows"><div><span>Last backup</span><span id="bkinfo">${iso ? dayName(iso) : 'Never'}</span></div><div><span>${iso ? 'Workouts since then' : 'Workouts not backed up'}</span><span>${since}</span></div><div id="strow" hidden><span>Storage protection</span><span>Off, back up often</span></div></div>
   <button class="btn pri" id="xj">Back up now</button><div class="row"><label class="btn" for="imp">Restore backup</label><button class="btn" id="xc">Export CSV</button></div>
   <input type="file" id="imp" accept=".json,application/json" hidden><div id="msg" class="muted" role="status"></div></section>
  <section class="stack"><h2>Exercises</h2><div class="rows"><a href="#/exercises"><span>Show, hide or delete</span><span>${XL.length}${svgIcon(IC.right, 20)}</span></a><a href="#/add"><span>Add exercise</span><span>${svgIcon(IC.right, 20)}</span></a></div></section>
  <section class="stack"><h2>Preferences</h2><div class="rows"><div><span>Units</span>${seg('Units', 'u', ['lb', 'kg'], S.unit, 'w2')}</div><div><span>Theme</span>${seg('Theme', 't', [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']], S.theme, 'w3')}</div></div></section>`;
  document.querySelectorAll('[data-u]').forEach(b => b.onclick = () => { S.unit = b.dataset.u; ls('unit', S.unit); settings(); });
  document.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { S.theme = b.dataset.t; ls('theme', S.theme); applyTheme(); settings(); });
  $('#xj').onclick = () => { exportJson(); settings(); $('#msg').textContent = 'Backup file saved to your downloads. Keep a copy somewhere safe.'; };
  (async () => {
    let on = false; try { on = await navigator.storage.persisted(); } catch (e) {}
    if ($('#strow')) $('#strow').hidden = on;
  })();
  $('#xc').onclick = () => {
    const rows = [['id', 'exercise', 'date', 'set', 'weight_lb', 'reps', 'seconds', 'rpe', 'rir', 'tags', 'performance_legacy', 'comment', 'createdAt', 'updatedAt']];
    W.slice().sort(byNew).forEach(w => w.sets.forEach(s => rows.push([w.id, w.exercise, w.date, s.setNumber, s.weight, s.reps, s.seconds || '', s.rpe ?? '', s.rir ?? '', (s.tags || []).join('|'), s.performance || '', w.comment, w.createdAt, w.updatedAt])));
    download('my-strength-log-' + today() + '.csv', 'text/csv', rows.map(r => r.map(csvCell).join(',')).join('\r\n'));
  };
  $('#imp').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      if (f.size > 25e6) throw new Error('This file is too large to be a workout backup.');
      const d = JSON.parse(await f.text()), arr = Array.isArray(d) ? d : d && d.workouts, k = d && d.weightUnit === 'kg' ? 1 / LB : 1;
      if (!Array.isArray(arr)) throw new Error('No workouts found in file.');
      const ok = arr.map(w => cleanWorkout(w, k)).filter(Boolean);
      if (!ok.length) throw new Error('No valid workouts found in file.');
      const wasEmpty = !W.length, same = ok.filter(w => W.some(x => x.id === w.id)).length;
      if (!confirm(`Import ${ok.length} workout(s)?${same ? ` ${same} already on this device will be replaced by the version in the file.` : ''}`)) return;
      await dbPut(ok);
      if (wasEmpty) ls('lastBackup', new Date().toISOString()); // everything here came from a backup file
      (Array.isArray(d.exercises) ? d.exercises : []).forEach(e => { if (e && typeof e.id === 'string' && /^[a-z0-9-]{1,40}$/.test(e.id) && typeof e.name === 'string' && e.name.trim() && !XL.some(x => x.id === e.id)) XL.push({id: e.id, name: e.name.trim().slice(0, 40), cat: CATS.includes(e.cat) ? e.cat : 'Other', hidden: !!e.hidden, ...(e.kind === 'time' ? {kind: 'time'} : {})}); });
      W = await dbAll(); ensure(); saveXL(); settings();
      $('#msg').textContent = `Imported ${ok.length} workout(s)` + (ok.length < arr.length ? `; skipped ${arr.length - ok.length} invalid.` : '.');
    } catch (err) { $('#msg').textContent = 'Import failed: ' + err.message; $('#msg').className = 'err'; }
  };
}

/* ---------- rest timer ---------- */
const T = {
  dur: TIMER_DEFAULT, left: TIMER_DEFAULT, end: 0, run: false, paused: false, done: false,
  sound: timerPref('timerSound', true), vibrate: timerPref('timerVibrate', true),
  bg: ['off', 'notify', 'ring'].includes(ls('timerBg')) ? ls('timerBg') : timerPref('timerBackground', false) ? 'ring' : 'off'
};
let timerAudio = null;
const fmt = s => { s = Math.max(0, Math.ceil(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
function unlockTimerAudio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  try { if (!timerAudio) timerAudio = new AC(); if (timerAudio.state === 'suspended') timerAudio.resume(); } catch (e) {}
}
// Android stops the page when it is minimized or locked, but keeps playing media running. So "Ring" plays one sound as long
// as the rest: too quiet to hear, then the alarm tones. It pauses other apps' music. "Notify" plays nothing: sw.js waits and
// shows a notification on this phone, which works only if the phone leaves sw.js running. Both are off by default.
let bgAlarm = null, bgRang = 0, bgTurn = 0;
const BG_MAX = 900; // seconds; longer rests ring only while the app is open
function alarmSound(rest) {
  const rate = 8000, n = Math.round(rest * rate), tail = rate * 13, pcm = new Int16Array(n + tail);
  const hum = Array.from({length: 200}, (_, i) => Math.round(33 * Math.sin(2 * Math.PI * i / 200)));
  for (let i = 0; i < pcm.length; i++) pcm[i] = hum[i % 200];
  // six groups of three loud, high tones over about 12 seconds
  Array.from({length: 18}, (_, k) => Math.floor(k / 3) * 2.2 + k % 3 * .34).forEach((offset, k) => {
    const len = .28 * rate, from = n + Math.round(offset * rate), f = k % 2 ? 1976 : 1568;
    for (let i = 0; i < len; i++) {
      const env = Math.min(1, i / (.02 * rate), (len - i) / (.06 * rate));
      pcm[from + i] = Math.round(32767 * .95 * env * Math.sin(2 * Math.PI * f * i / rate));
    }
  });
  const h = new DataView(new ArrayBuffer(44)), str = (o, s) => [...s].forEach((c, i) => h.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); h.setUint32(4, 36 + pcm.byteLength, true); str(8, 'WAVEfmt '); h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 1, true);
  h.setUint32(24, rate, true); h.setUint32(28, rate * 2, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true); str(36, 'data'); h.setUint32(40, pcm.byteLength, true);
  return new Blob([h, pcm], {type: 'audio/wav'});
}
function stopBgAlarm() {
  if (!bgAlarm) return;
  const a = bgAlarm; bgAlarm = null;
  a.onplay = a.onended = null; a.pause(); a.removeAttribute('src'); a.load(); URL.revokeObjectURL(a.dataset.url);
  if ('mediaSession' in navigator) navigator.mediaSession.metadata = null;
}
// tells sw.js when the rest ends, or 0 to cancel and clear the notification
function restNotice(end) {
  if (!('serviceWorker' in navigator) || !('Notification' in window)) return;
  if (end && (T.bg === 'off' || Notification.permission !== 'granted')) end = 0;
  navigator.serviceWorker.ready.then(r => r.active.postMessage({type: 'rest', end, vibrate: T.vibrate, silent: !T.sound && !T.vibrate})).catch(() => {});
}
document.addEventListener('visibilitychange', () => {
  if (T.bg === 'off' || document.visibilityState !== 'visible' || T.run && T.end > Date.now()) return;
  stopBgAlarm(); if (T.end) { bgRang = T.end; restNotice(0); } // back in the app after the rest: stop ringing
});
function syncBgAlarm() {
  stopBgAlarm();
  restNotice(T.run ? T.end : 0);
  const rest = (T.end - Date.now()) / 1000;
  if (!T.run || !T.sound || T.bg !== 'ring' || rest <= 0 || rest > BG_MAX) return;
  try {
    const a = bgAlarm = new Audio(), url = URL.createObjectURL(alarmSound(rest)), end = T.end;
    a.dataset.url = url; a.src = url;
    // after an interruption, catch up with the countdown
    a.onplay = () => { const at = rest - (end - Date.now()) / 1000; if (Math.abs(a.currentTime - at) > .5) a.currentTime = Math.max(0, at); };
    a.onended = () => { bgRang = end; if (bgAlarm === a) stopBgAlarm(); };
    a.play().then(() => {
      if (bgAlarm === a && 'mediaSession' in navigator && window.MediaMetadata) navigator.mediaSession.metadata = new MediaMetadata({title: 'Rest timer', artist: 'My Strength Log'});
    }).catch(() => { if (bgAlarm === a) stopBgAlarm(); });
  } catch (e) { stopBgAlarm(); }
}
function timerBeep() {
  if (!T.sound) return;
  if (bgRang === T.end || bgAlarm && (!bgAlarm.paused || bgAlarm.ended)) return; // the background alarm rings, or rang already
  stopBgAlarm();
  if (!timerAudio) return;
  try {
    if (timerAudio.state === 'suspended') timerAudio.resume();
    const now = timerAudio.currentTime;
    // Two alert groups of three clear, alternating tones (about 5 seconds total).
    [0, .34, .68, 2.35, 2.69, 3.03].forEach((offset, i) => {
      const osc = timerAudio.createOscillator(), gain = timerAudio.createGain();
      osc.type = 'triangle'; osc.frequency.value = i % 2 ? 988 : 784;
      gain.gain.setValueAtTime(.0001, now + offset);
      gain.gain.exponentialRampToValueAtTime(.42, now + offset + .025);
      gain.gain.setValueAtTime(.42, now + offset + .20);
      gain.gain.exponentialRampToValueAtTime(.0001, now + offset + .27);
      osc.connect(gain); gain.connect(timerAudio.destination);
      osc.start(now + offset); osc.stop(now + offset + .29);
    });
  } catch (e) {}
}
function finishTimer() {
  T.left = 0; T.run = false; T.paused = false; T.done = true;
  timerBeep();
  if (document.visibilityState !== 'visible') restNotice(T.end);
  else if (bgAlarm) { const a = bgAlarm; setTimeout(() => { if (bgAlarm === a) stopBgAlarm(); }, 4000); } // shorter while looking at the app
  if (T.vibrate && navigator.vibrate) { try { navigator.vibrate([300, 120, 300, 450, 300, 120, 300]); } catch (e) {} }
  updateTimerBar();
}
function startTimer() {
  if (T.run) return;
  unlockTimerAudio();
  if (T.left <= 0) T.left = T.dur;
  T.end = Date.now() + T.left * 1000; T.run = true; T.paused = false; T.done = false;
  syncBgAlarm();
  updateTimerBar();
}
function pauseTimer() {
  if (!T.run) return;
  T.left = Math.max(0, (T.end - Date.now()) / 1000); T.run = false; T.paused = true;
  syncBgAlarm();
  updateTimerBar();
}
function resetTimer() {
  T.run = false; T.paused = false; T.left = T.dur; T.done = false;
  syncBgAlarm();
  if (navigator.vibrate) { try { navigator.vibrate(0); } catch (e) {} }
  updateTimerBar();
}
function setTimerDuration(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 7200) return false;
  T.dur = T.left = n; T.run = false; T.paused = false; T.done = false;
  syncBgAlarm();
  ls('timerDuration', String(n)); updateTimerBar(); return true;
}
function restartTimer() { T.run = false; T.left = T.dur; startTimer(); }
const timerText = () => T.left <= 0 ? 'Go!' : fmt(T.left);
// The timer sits above Save while logging, and floats above the bottom bar on other screens while it is active.
// Buttons are rebuilt only when the state changes, so a tap is never lost to the ticking clock.
function updateTimerBar() {
  const slot = $('#tslot'), state = T.done ? 'done' : T.run ? 'run' : T.paused ? 'paused' : 'idle';
  let bar = $('#timerbar');
  if (bar && slot && bar.parentNode !== slot) { bar.remove(); bar = null; }
  // hidden while idle on other screens, and while editing a workout from an earlier day
  if (state === 'idle' && (!slot || 'quiet' in slot.dataset)) { if (bar) bar.remove(); document.body.classList.remove('has-timer'); return; }
  if (!bar) { bar = document.createElement('div'); bar.id = 'timerbar'; (slot || document.body).appendChild(bar); }
  document.body.classList.toggle('has-timer', !slot);
  if (bar.dataset.state !== state) {
    bar.dataset.state = state;
    const b = (k, t) => `<button type="button" class="btn sm" data-tbar="${k}">${t}</button>`;
    bar.innerHTML = `<button type="button" class="time" data-tbar="open" aria-label="Open rest timer"><b></b><span>${{done: 'Rest is over', run: 'rest left', paused: 'paused', idle: 'rest timer'}[state]}</span></button>${state === 'run' ? b('pause', 'Pause') : state === 'done' ? '' : b('start', state === 'paused' ? 'Resume' : 'Start')}${state === 'idle' ? '' : b('reset', 'Reset')}`;
    const on = (k, f) => { const x = bar.querySelector(`[data-tbar="${k}"]`); if (x) x.onclick = f; };
    on('open', openTimer); on('pause', pauseTimer); on('start', startTimer); on('reset', resetTimer);
  }
  const t = timerText(), el = bar.querySelector('b'); if (el.textContent !== t) el.textContent = t;
  const big = $('#tm'); if (big) { big.textContent = t; $('#tfill').style.width = Math.max(0, Math.min(100, T.left / T.dur * 100)) + '%'; const p = $('#tp'); p.textContent = state === 'run' ? 'Pause' : state === 'paused' ? 'Resume' : 'Start'; }
}
function openTimer() {
  const el = openSheet('Rest timer', fmt(T.dur) + ' rest', `<div class="tm" id="tm" role="timer"></div><div class="tbar"><div id="tfill"></div></div>
   <div class="row"><button type="button" class="btn" id="tp"></button><button type="button" class="btn" id="tr">Reset</button></div>
   <div class="field"><span class="lab">Rest time</span>${seg('Rest time', 'd', [120, 150, 180].map(d => [d, fmt(d)]), T.dur)}</div>
   <div class="field"><label for="tcustom">Custom time in seconds</label><div class="row"><input id="tcustom" type="text" inputmode="numeric" autocomplete="off" value="${T.dur}"><button type="button" class="btn fit" id="tapply">Set</button></div><div class="err" id="timererr" role="alert"></div></div>
   <div>${sw('tsound', 'Sound', '', T.sound)}${sw('tvibrate', 'Vibrate', '', T.vibrate)}</div>
   <div class="field"><span class="lab">When minimized or locked</span>${seg('When minimized or locked', 'bg', [['off', 'Off'], ['notify', 'Notify'], ['ring', 'Ring']], T.bg)}<p class="muted" id="bgnote" role="status"></p></div>
   <button type="button" class="btn pri" id="tclose">Close</button>`);
  const q = s => el.querySelector(s);
  // a new length applies at once: a running rest starts again with it
  const length = n => { const run = T.run; if (!setTimerDuration(n)) return false; if (run) startTimer(); q('#sheet-side').textContent = fmt(T.dur) + ' rest'; q('#tcustom').value = T.dur; el.querySelectorAll('[data-d]').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.d === T.dur))); updateTimerBar(); return true; };
  el.querySelectorAll('[data-d]').forEach(b => b.onclick = () => { length(+b.dataset.d); q('#timererr').textContent = ''; });
  q('#tp').onclick = () => { if (T.run) pauseTimer(); else startTimer(); };
  q('#tr').onclick = resetTimer;
  q('#tapply').onclick = () => { q('#timererr').textContent = filled(q('#tcustom').value) && length(q('#tcustom').value) ? '' : 'Enter a whole number from 1 to 7200 seconds.'; };
  q('#tsound').onchange = e => { T.sound = e.target.checked; ls('timerSound', String(T.sound)); if (T.sound) unlockTimerAudio(); syncBgAlarm(); };
  const bgNote = t => { q('#bgnote').textContent = t || {off: 'Rings only while the app is open.', notify: 'Trial. Your music keeps playing.', ring: 'Trial. Louder, but stops your music.'}[T.bg]; };
  bgNote();
  el.querySelectorAll('[data-bg]').forEach(b => b.onclick = async () => {
    const v = b.dataset.bg, turn = ++bgTurn;
    const use = x => { T.bg = x; ls('timerBg', x); syncBgAlarm(); el.querySelectorAll('[data-bg]').forEach(y => y.setAttribute('aria-pressed', String(y.dataset.bg === x))); bgNote(); };
    use(v);
    if (v === 'off' || 'Notification' in window && Notification.permission === 'granted') return;
    let ok = false;
    try { ok = await Notification.requestPermission() === 'granted'; } catch (e) {}
    if (turn !== bgTurn) return; // another choice was made while the phone was asking
    if (ok) return restNotice(T.run ? T.end : 0);
    if (v === 'notify') use('off');
    bgNote('Notifications are blocked. Allow them for this app in your phone settings.');
  });
  q('#tvibrate').onchange = e => { T.vibrate = e.target.checked; ls('timerVibrate', String(T.vibrate)); };
  q('#tclose').onclick = () => closeSheet();
  updateTimerBar();
}
setInterval(() => {
  if (T.run) {
    T.left = (T.end - Date.now()) / 1000;
    if (T.left <= 0) finishTimer();
  }
  updateTimerBar();
}, 250);

/* ---------- start ---------- */
applyTheme();
matchMedia('(prefers-color-scheme:dark)').addEventListener('change', applyTheme);
(async () => {
  try { db = await openDB(); }
  catch (e) { app().innerHTML = '<h1>My Strength Log</h1><p class="err">This browser cannot store data (private mode?). Please open the site in a normal browser window.</p>'; return; }
  window.addEventListener('hashchange', route);
  await route();
  if (W.length) protectStorage();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
