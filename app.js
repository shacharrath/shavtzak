'use strict';

/* ==========================================================
   שבצ"ק – data model
   ========================================================== */

const STORAGE_KEY = 'shavtzak-data-v1';
const TAB_KEY = 'shavtzak-tab';
const DEFAULT_ID = '0000000';

function makeUid() {
  try { if (window.crypto && crypto.randomUUID) return crypto.randomUUID(); } catch (e) { /* fall through */ }
  return 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}
function toInt(v, def = 0, min = 0) {
  const n = parseInt(v, 10);
  return isNaN(n) ? def : Math.max(min, n);
}
function cleanId(v) {
  const t = String(v == null ? '' : v).trim();
  return t === '' ? DEFAULT_ID : t;
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

class Solider {
  constructor({ uid, name = '', id = '', mahlaka = '', schika = 0 } = {}) {
    this.uid = uid || makeUid();   // internal key (ids may repeat / be 0000000)
    this.name = String(name);
    this.id = cleanId(id);
    this.mahlaka = String(mahlaka);
    this.schika = toInt(schika, 0);
  }
}

class Mahlaka {
  constructor({ uid, mahlakaName = '', soliders = [] } = {}) {
    this.uid = uid || makeUid();
    this.mahlakaName = String(mahlakaName);
    this.soliders = soliders.map(s =>
      new Solider({ ...s, mahlaka: this.mahlakaName }));
  }
}

class Mesima {
  constructor({ uid, missionName = '', schika = 0, count = 1, mahlakaUid = null } = {}) {
    this.uid = uid || makeUid();
    this.missionName = String(missionName);
    this.schika = toInt(schika, 0);
    this.count = toInt(count, 1, 1);
    this.mahlakaUid = mahlakaUid || null;
    this.soliders = [];
  }
  // auto-mirrored from soliders
  get soliderName() { return this.soliders.map(s => s.name); }
  get soliderId() { return this.soliders.map(s => s.id); }
}

class Kav {
  constructor({ kavName = '', mesimot = [] } = {}) {
    this.kavName = String(kavName);
    this.mesimot = mesimot;
  }
}

const state = { kav: new Kav(), mahlakot: [], approvedAt: null };

/* ---------- lookups ---------- */
const allSoliders = () => state.mahlakot.flatMap(m => m.soliders);
const findMahlaka = uid => state.mahlakot.find(m => m.uid === uid) || null;
const findMesima = uid => state.kav.mesimot.find(m => m.uid === uid) || null;
const findSolider = uid => allSoliders().find(s => s.uid === uid) || null;
function assignedSet() {
  const set = new Set();
  state.kav.mesimot.forEach(m => m.soliders.forEach(s => set.add(s.uid)));
  return set;
}
const bySchikaDesc = (a, b) => b.schika - a.schika;
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/* ---------- persistence ---------- */
function save() {
  const data = {
    version: 1,
    kav: {
      kavName: state.kav.kavName,
      mesimot: state.kav.mesimot.map(m => ({
        uid: m.uid, missionName: m.missionName, schika: m.schika, count: m.count,
        mahlakaUid: m.mahlakaUid,
        soliderUids: m.soliders.map(s => s.uid),
        soliderName: m.soliderName, soliderId: m.soliderId
      }))
    },
    mahlakot: state.mahlakot.map(m => ({
      uid: m.uid, mahlakaName: m.mahlakaName,
      soliders: m.soliders.map(s => ({ uid: s.uid, name: s.name, id: s.id, mahlaka: s.mahlaka, schika: s.schika }))
    })),
    approvedAt: state.approvedAt
  };
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); }
  catch (e) { toast('השמירה נכשלה – ייתכן שהאחסון בדפדפן חסום'); }
}

function load() {
  let data = null;
  try { data = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch (e) { data = null; }
  if (!data) return;
  state.mahlakot = (data.mahlakot || []).map(m => new Mahlaka(m));
  const byUid = new Map(allSoliders().map(s => [s.uid, s]));
  const used = new Set();
  const mesimot = ((data.kav && data.kav.mesimot) || []).map(raw => {
    const m = new Mesima(raw);
    if (m.mahlakaUid && !findMahlaka(m.mahlakaUid)) m.mahlakaUid = null;
    m.soliders = (raw.soliderUids || [])
      .map(u => byUid.get(u))
      .filter(s => s && !used.has(s.uid) && (used.add(s.uid), true));
    return m;
  });
  state.kav = new Kav({ kavName: (data.kav && data.kav.kavName) || '', mesimot });
  state.approvedAt = data.approvedAt || null;
}

/* ==========================================================
   Algorithm
   Mesimot are filled from the lowest mesima-schika upward; each takes the
   free soldiers of its chosen mahlaka with the HIGHEST schika first, so
   worn-out soldiers land in the lightest missions. A soldier is used once.
   ========================================================== */
function distribute() {
  state.kav.mesimot.forEach(m => { m.soliders = []; });
  const used = new Set();
  const order = shuffle([...state.kav.mesimot]).sort((a, b) => a.schika - b.schika);
  const short = [];
  let noMahlaka = 0;
  for (const me of order) {
    const mah = findMahlaka(me.mahlakaUid);
    if (!mah) { noMahlaka++; continue; }
    const free = shuffle(mah.soliders.filter(s => !used.has(s.uid))).sort(bySchikaDesc);
    const take = free.slice(0, me.count);
    take.forEach(s => used.add(s.uid));
    me.soliders = take;
    if (take.length < me.count) short.push(me);
  }
  state.approvedAt = null;
  save();
  render();
  if (short.length) toast(`חסרים חיילים ב-${short.length} משימות – בחר מחלקה אחרת`);
  else if (noMahlaka) toast(`${noMahlaka} משימות בלי מחלקה – בחר מחלקה ולחץ שוב "שבץ"`);
  else toast('השיבוץ הושלם');
}

function approve() {
  const mesimot = state.kav.mesimot;
  const assigned = mesimot.reduce((n, m) => n + m.soliders.length, 0);
  if (!assigned) { toast('אין חיילים משובצים'); return; }
  const partial = mesimot.filter(m => m.soliders.length < m.count).length;
  const msg = 'לאשר את השבצ"ק?\nלכל חייל משובץ תתווסף שחיקת המשימה שלו.' +
    (partial ? `\n\nשים לב: ${partial} משימות לא מאוישות במלואן.` : '');
  if (!confirm(msg)) return;
  mesimot.forEach(m => m.soliders.forEach(s => { s.schika += m.schika; }));
  state.approvedAt = new Date().toISOString();
  save();
  render();
  toast('השבצ"ק אושר והשחיקה עודכנה');
}

/* ==========================================================
   UI
   ========================================================== */
let currentTab = 'kav';
try {
  const t = localStorage.getItem(TAB_KEY);
  if (['kav', 'mahlakot', 'shavtzak'].includes(t)) currentTab = t;
} catch (e) { /* ignore */ }

let toastTimer;
function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}

function setTab(t) {
  currentTab = t;
  try { localStorage.setItem(TAB_KEY, t); } catch (e) { /* ignore */ }
  render();
  window.scrollTo(0, 0);
}

function updateKavLabel() {
  document.getElementById('kavLabel').textContent = state.kav.kavName ? 'קו: ' + state.kav.kavName : '';
}

function render() {
  document.querySelectorAll('.tabs button').forEach(b =>
    b.classList.toggle('active', b.dataset.tab === currentTab));
  updateKavLabel();
  const view = document.getElementById('view');
  view.innerHTML = currentTab === 'kav' ? renderKav()
    : currentTab === 'mahlakot' ? renderMahlakot()
    : renderShavtzak();
}

/* ---------- page 1: kav & mesimot ---------- */
function renderKav() {
  const k = state.kav;
  const rows = k.mesimot.map(m => `
    <div class="item" data-mesima="${m.uid}">
      <div class="grid3">
        <label class="f-wide">שם המשימה<input type="text" data-edit="missionName" value="${esc(m.missionName)}"></label>
        <label>שחיקה<input type="number" inputmode="numeric" min="0" data-edit="mesimaSchika" value="${m.schika}"></label>
        <label>מס' חיילים<input type="number" inputmode="numeric" min="1" data-edit="count" value="${m.count}"></label>
      </div>
      <button type="button" class="icon danger" data-action="delMesima" aria-label="מחק משימה">✕</button>
    </div>`).join('');
  return `
  <section class="card">
    <h2>הקו</h2>
    <label>שם הקו<input type="text" data-edit="kavName" value="${esc(k.kavName)}" placeholder="לדוגמה: קו צפון"></label>
  </section>
  <section class="card">
    <h2>משימות <span class="count">${k.mesimot.length}</span></h2>
    ${rows || '<p class="empty">עדיין אין משימות. הוסף משימה למטה.</p>'}
    <form class="add" data-form="addMesima">
      <div class="grid3">
        <label class="f-wide">משימה חדשה<input name="missionName" type="text" required placeholder="שם המשימה"></label>
        <label>שחיקה<input name="schika" type="number" inputmode="numeric" min="0" value="1"></label>
        <label>מס' חיילים<input name="count" type="number" inputmode="numeric" min="1" value="1"></label>
      </div>
      <button class="primary" type="submit">הוסף משימה</button>
    </form>
  </section>`;
}

/* ---------- page 2: mahlakot & soliders ---------- */
function duplicateIds() {
  const map = new Map();
  allSoliders().forEach(s => {
    if (s.id === DEFAULT_ID) return;
    if (!map.has(s.id)) map.set(s.id, []);
    map.get(s.id).push(s);
  });
  return [...map].filter(([, arr]) => arr.length > 1);
}
function idWarningsHtml() {
  const d = duplicateIds();
  if (!d.length) return '';
  return `<div class="warn"><strong>⚠ מספר אישי כפול</strong><ul>${
    d.map(([id, arr]) => `<li>${esc(id)}: ${
      arr.map(s => `${esc(s.name || '(ללא שם)')} (${esc(s.mahlaka)})`).join(', ')}</li>`).join('')
  }</ul></div>`;
}
function refreshIdWarnings() {
  const box = document.getElementById('idWarnings');
  if (box) box.innerHTML = idWarningsHtml();
  const dups = new Set(duplicateIds().map(([id]) => id));
  document.querySelectorAll('[data-solider]').forEach(row => {
    const s = findSolider(row.dataset.solider);
    const inp = row.querySelector('[data-edit="soliderId"]');
    if (s && inp) inp.classList.toggle('dup', dups.has(s.id));
  });
}

function renderMahlakot() {
  const dups = new Set(duplicateIds().map(([id]) => id));
  const cards = state.mahlakot.map(m => {
    const rows = m.soliders.map(s => `
      <div class="srow" data-solider="${s.uid}">
        <input type="text" data-edit="soliderName" value="${esc(s.name)}" aria-label="שם" placeholder="שם">
        <input type="text" inputmode="numeric" data-edit="soliderId" value="${esc(s.id)}" aria-label="מספר אישי" class="idf${dups.has(s.id) ? ' dup' : ''}">
        <input type="number" inputmode="numeric" min="0" data-edit="soliderSchika" value="${s.schika}" aria-label="שחיקה" class="num">
        <button type="button" class="icon danger" data-action="delSolider" aria-label="מחק חייל">✕</button>
      </div>`).join('');
    return `
    <section class="card" data-mahlaka="${m.uid}">
      <div class="card-head">
        <label class="grow">שם המחלקה<input type="text" data-edit="mahlakaName" value="${esc(m.mahlakaName)}"></label>
        <span class="badge">${m.soliders.length} חיילים</span>
        <button type="button" class="icon danger" data-action="delMahlaka" aria-label="מחק מחלקה">✕</button>
      </div>
      ${m.soliders.length ? '<div class="shead"><span>שם</span><span>מספר אישי</span><span>שחיקה</span><span></span></div>' : ''}
      ${rows || '<p class="empty">אין חיילים במחלקה. הוסף חייל למטה.</p>'}
      <form class="add srow" data-form="addSolider">
        <input name="name" type="text" required placeholder="שם החייל" aria-label="שם החייל">
        <input name="id" type="text" inputmode="numeric" placeholder="${DEFAULT_ID}" class="idf" aria-label="מספר אישי">
        <input name="schika" type="number" inputmode="numeric" min="0" value="0" class="num" aria-label="שחיקה">
        <button class="icon primary" type="submit" aria-label="הוסף חייל">+</button>
      </form>
    </section>`;
  }).join('');
  return `
  <div id="idWarnings">${idWarningsHtml()}</div>
  ${cards || '<section class="card"><p class="empty">עדיין אין מחלקות. צור מחלקה ואז הוסף לה חיילים.</p></section>'}
  <section class="card">
    <form class="add row" data-form="addMahlaka">
      <label class="grow">מחלקה חדשה<input name="mahlakaName" type="text" required placeholder="לדוגמה: מחלקה 1"></label>
      <button class="primary" type="submit">צור מחלקה</button>
    </form>
  </section>
  ${allSoliders().length ? `<section class="card">
    <button type="button" class="danger wide" data-action="resetSchika">איפוס שחיקה לכל החיילים</button>
  </section>` : ''}`;
}

/* ---------- page 3: shavtzak ---------- */
function formatDate(iso) {
  try { return new Date(iso).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' }); }
  catch (e) { return iso; }
}

function renderShavtzak() {
  const k = state.kav;
  if (!k.mesimot.length || !state.mahlakot.length) {
    const need = [];
    if (!k.mesimot.length) need.push('להוסיף משימות בעמוד "קו ומשימות"');
    if (!state.mahlakot.length) need.push('ליצור מחלקות וחיילים בעמוד "מחלקות וחיילים"');
    return `<section class="card"><p class="empty">כדי לבנות שבצ"ק צריך ${need.join(' וגם ')}.</p></section>`;
  }
  const approved = !!state.approvedAt;
  const used = assignedSet();
  const freeOf = mah => mah ? mah.soliders.filter(s => !used.has(s.uid)).sort(bySchikaDesc) : [];

  const cards = k.mesimot.map(me => {
    const mah = findMahlaka(me.mahlakaUid);
    const free = freeOf(mah);
    const opts = state.mahlakot.map(m =>
      `<option value="${m.uid}"${m.uid === me.mahlakaUid ? ' selected' : ''}>${esc(m.mahlakaName)} (${freeOf(m).length} פנויים)</option>`).join('');
    const freeOpts = free.map(s =>
      `<option value="${s.uid}">${esc(s.name)} · שחיקה ${s.schika}</option>`).join('');
    const list = me.soliders.map((s, i) => `
      <li data-index="${i}">
        <div class="who"><span class="nm">${esc(s.name || '(ללא שם)')}</span><span class="meta">${esc(s.id)} · שחיקה ${s.schika}</span></div>
        ${approved ? '' : `
        <select data-action="replace" aria-label="החלף חייל"${free.length ? '' : ' disabled'}><option value="">החלף…</option>${freeOpts}</select>
        <button type="button" class="icon danger" data-action="removeFromMesima" aria-label="הוצא מהמשימה">✕</button>`}
      </li>`).join('');

    const missing = me.count - me.soliders.length;
    let status = '';
    if (!mah) {
      status = '<div class="warn small">בחר מחלקה למשימה זו.</div>';
    } else if (missing > 0 && free.length < missing) {
      status = `<div class="warn small">חסרים ${missing} חיילים, ובמחלקה "${esc(mah.mahlakaName)}" ${free.length ? `יש רק ${free.length} פנויים` : 'אין חיילים פנויים'} – בחר מחלקה אחרת.</div>`;
    } else if (missing > 0 && !approved) {
      status = `<div class="warn small">חסרים ${missing} חיילים – לחץ "שבץ אוטומטית" או הוסף ידנית.</div>`;
    } else if (missing < 0) {
      status = `<div class="warn small">שובצו ${-missing} חיילים מעבר לנדרש.</div>`;
    }

    return `
    <section class="card mesima${missing > 0 || !mah ? ' short' : ''}" data-mesima="${me.uid}">
      <div class="mhead">
        <h3>${esc(me.missionName || '(ללא שם)')}</h3>
        <span class="badge">שחיקה ${me.schika}</span>
        <span class="badge ${missing > 0 ? 'bad' : 'good'}">${me.soliders.length}/${me.count}</span>
      </div>
      <label>מחלקה<select data-action="pickMahlaka"${approved ? ' disabled' : ''}><option value="">— בחר מחלקה —</option>${opts}</select></label>
      ${status}
      ${list ? `<ul class="slist">${list}</ul>` : ''}
      ${approved || !mah ? '' : `<select data-action="addToMesima"${free.length ? '' : ' disabled'} aria-label="הוסף חייל"><option value="">+ הוסף חייל${free.length ? '' : ' (אין פנויים)'}</option>${freeOpts}</select>`}
    </section>`;
  }).join('');

  const spares = allSoliders().filter(s => !used.has(s.uid))
    .sort((a, b) => a.mahlaka.localeCompare(b.mahlaka, 'he') || a.name.localeCompare(b.name, 'he'));
  const sparesHtml = `
  <section class="card">
    <h2>חיילים פנויים <span class="count">${spares.length}</span></h2>
    ${spares.length ? `<table>
      <thead><tr><th>שם</th><th>מחלקה</th><th>שחיקה</th></tr></thead>
      <tbody>${spares.map(s => `<tr><td>${esc(s.name || '(ללא שם)')}</td><td>${esc(s.mahlaka)}</td><td>${s.schika}</td></tr>`).join('')}</tbody>
    </table>` : '<p class="empty">כל החיילים משובצים.</p>'}
  </section>`;

  return `
  <section class="card">
    ${approved ? `<div class="ok-banner">✓ השבצ"ק אושר ב-${esc(formatDate(state.approvedAt))} והשחיקה עודכנה. לשבצ"ק של יום חדש לחץ "שבץ מחדש".</div>` : ''}
    <div class="btns">
      <button type="button" class="primary" data-action="distribute">${approved ? 'שבץ מחדש (יום חדש)' : 'שבץ אוטומטית'}</button>
      <button type="button" data-action="clearAll">נקה שיבוץ</button>
      <button type="button" class="ok" data-action="approve"${approved ? ' disabled' : ''}>אשר שבצ"ק</button>
    </div>
  </section>
  ${cards}
  ${sparesHtml}`;
}

/* ==========================================================
   Events
   ========================================================== */
function ctx(el) {
  const meEl = el.closest('[data-mesima]');
  const mahEl = el.closest('[data-mahlaka]');
  const sEl = el.closest('[data-solider]');
  const li = el.closest('li[data-index]');
  return {
    mesima: meEl ? findMesima(meEl.dataset.mesima) : null,
    mahlaka: mahEl ? findMahlaka(mahEl.dataset.mahlaka) : null,
    solider: sEl ? findSolider(sEl.dataset.solider) : null,
    index: li ? Number(li.dataset.index) : -1
  };
}

function removeSoliderEverywhere(s) {
  state.mahlakot.forEach(m => { m.soliders = m.soliders.filter(x => x !== s); });
  state.kav.mesimot.forEach(m => { m.soliders = m.soliders.filter(x => x !== s); });
}

document.addEventListener('submit', e => {
  const f = e.target.closest('form[data-form]');
  if (!f) return;
  e.preventDefault();
  const fd = new FormData(f);
  const c = ctx(f);
  switch (f.dataset.form) {
    case 'addMesima': {
      const name = String(fd.get('missionName') || '').trim();
      if (!name) return;
      state.kav.mesimot.push(new Mesima({ missionName: name, schika: fd.get('schika'), count: fd.get('count') }));
      save(); render();
      const inp = document.querySelector('form[data-form="addMesima"] input[name="missionName"]');
      if (inp) inp.focus();
      break;
    }
    case 'addMahlaka': {
      const name = String(fd.get('mahlakaName') || '').trim();
      if (!name) return;
      state.mahlakot.push(new Mahlaka({ mahlakaName: name }));
      save(); render();
      break;
    }
    case 'addSolider': {
      if (!c.mahlaka) return;
      const name = String(fd.get('name') || '').trim();
      if (!name) return;
      const s = new Solider({ name, id: fd.get('id'), mahlaka: c.mahlaka.mahlakaName, schika: fd.get('schika') });
      c.mahlaka.soliders.push(s);
      save(); render();
      if (s.id !== DEFAULT_ID && allSoliders().some(x => x !== s && x.id === s.id)) toast(`⚠ המספר האישי ${s.id} כבר קיים אצל חייל אחר`);
      const inp = document.querySelector(`[data-mahlaka="${c.mahlaka.uid}"] form[data-form="addSolider"] input[name="name"]`);
      if (inp) inp.focus();
      break;
    }
  }
});

document.addEventListener('click', e => {
  const tab = e.target.closest('.tabs button[data-tab]');
  if (tab) { setTab(tab.dataset.tab); return; }
  const b = e.target.closest('button[data-action]');
  if (!b) return;
  const c = ctx(b);
  switch (b.dataset.action) {
    case 'delMesima':
      if (!c.mesima) return;
      if (!confirm(`למחוק את המשימה "${c.mesima.missionName}"?`)) return;
      state.kav.mesimot = state.kav.mesimot.filter(m => m !== c.mesima);
      break;
    case 'delMahlaka':
      if (!c.mahlaka) return;
      if (!confirm(`למחוק את המחלקה "${c.mahlaka.mahlakaName}" ואת כל ${c.mahlaka.soliders.length} החיילים שבה?`)) return;
      state.mahlakot = state.mahlakot.filter(m => m !== c.mahlaka);
      state.kav.mesimot.forEach(m => {
        if (m.mahlakaUid === c.mahlaka.uid) m.mahlakaUid = null;
        m.soliders = m.soliders.filter(s => !c.mahlaka.soliders.includes(s));
      });
      break;
    case 'delSolider':
      if (!c.solider) return;
      if (!confirm(`למחוק את ${c.solider.name || 'החייל'}?`)) return;
      removeSoliderEverywhere(c.solider);
      break;
    case 'resetSchika':
      if (!confirm('לאפס את השחיקה של כל החיילים ל-0?')) return;
      allSoliders().forEach(s => { s.schika = 0; });
      toast('השחיקה אופסה');
      break;
    case 'removeFromMesima':
      if (!c.mesima || c.index < 0) return;
      c.mesima.soliders.splice(c.index, 1);
      break;
    case 'distribute': {
      const hasAssigned = state.kav.mesimot.some(m => m.soliders.length);
      if (hasAssigned && !state.approvedAt && !confirm('השיבוץ הנוכחי יוחלף בשיבוץ חדש. להמשיך?')) return;
      distribute();
      return;
    }
    case 'clearAll':
      if (!confirm('לנקות את כל השיבוץ?' + (state.approvedAt ? '\n(השחיקה שכבר נוספה לא תשתנה)' : ''))) return;
      state.kav.mesimot.forEach(m => { m.soliders = []; });
      state.approvedAt = null;
      break;
    case 'approve':
      approve();
      return;
    default:
      return;
  }
  save(); render();
});

document.addEventListener('change', e => {
  const t = e.target;
  if (t.matches('[data-edit]')) { onEdit(t); return; }
  if (!t.matches('select[data-action]')) return;
  const c = ctx(t);
  if (!c.mesima) return;
  switch (t.dataset.action) {
    case 'pickMahlaka':
      c.mesima.mahlakaUid = t.value || null;
      c.mesima.soliders = [];
      break;
    case 'addToMesima': {
      const s = findSolider(t.value);
      if (s && !assignedSet().has(s.uid)) c.mesima.soliders.push(s);
      break;
    }
    case 'replace': {
      const s = findSolider(t.value);
      if (s && c.index >= 0 && !assignedSet().has(s.uid)) c.mesima.soliders[c.index] = s;
      break;
    }
    default:
      return;
  }
  save(); render();
});

function onEdit(t) {
  const c = ctx(t);
  switch (t.dataset.edit) {
    case 'kavName':
      state.kav.kavName = t.value.trim();
      updateKavLabel();
      break;
    case 'missionName':
      if (c.mesima) c.mesima.missionName = t.value.trim();
      break;
    case 'mesimaSchika':
      if (c.mesima) { c.mesima.schika = toInt(t.value, 0); t.value = c.mesima.schika; }
      break;
    case 'count':
      if (c.mesima) { c.mesima.count = toInt(t.value, 1, 1); t.value = c.mesima.count; }
      break;
    case 'mahlakaName':
      if (c.mahlaka) {
        c.mahlaka.mahlakaName = t.value.trim();
        c.mahlaka.soliders.forEach(s => { s.mahlaka = c.mahlaka.mahlakaName; });
      }
      break;
    case 'soliderName':
      if (c.solider) c.solider.name = t.value.trim();
      break;
    case 'soliderId':
      if (c.solider) {
        c.solider.id = cleanId(t.value);
        t.value = c.solider.id;
        refreshIdWarnings();
        if (c.solider.id !== DEFAULT_ID && allSoliders().some(x => x !== c.solider && x.id === c.solider.id)) {
          toast(`⚠ המספר האישי ${c.solider.id} כבר קיים אצל חייל אחר`);
        }
      }
      break;
    case 'soliderSchika':
      if (c.solider) { c.solider.schika = toInt(t.value, 0); t.value = c.solider.schika; }
      break;
  }
  save();
}

/* ---------- start ---------- */
load();
render();

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => { /* offline support unavailable */ });
  });
}
