'use strict';

/* ==========================================================
   שבצ"ק – data model
   ========================================================== */

const STORAGE_KEY = 'shavtzak-data-v1';
const TAB_KEY = 'shavtzak-tab';
const DEFAULT_ID = '0000000';
const MAX_SHIFTS = 8;

const ROLES = ['מפקד מחלקה', 'סמל', 'מפקד כיתה', 'לוחם', 'נגביסט', 'קלע', 'מטוליסט', 'טילן', 'פגיון', 'חובש'];
const COMMANDERS = ['מפקד מחלקה', 'סמל', 'מפקד כיתה'];
// roles that may automatically fill a לוחם spot (marked yellow)
const LOCHEM_FILL = ['חובש', 'נגביסט', 'קלע', 'מטוליסט', 'טילן', 'פגיון'];
const DEFAULT_ROLE = 'לוחם';
const ANY_ROLE = '';            // slot that accepts any (non-commander) role
const ANY_LABEL = 'כל תפקיד';

const isCommander = r => COMMANDERS.includes(r);
const cleanRole = r => (ROLES.includes(r) ? r : DEFAULT_ROLE);
const slotLabel = r => r || ANY_LABEL;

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
function cleanTime(v) {
  const t = String(v == null ? '' : v).trim();
  return /^\d{2}:\d{2}$/.test(t) ? t : '';
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

class Solider {
  constructor({ uid, name = '', id = '', mahlaka = '', schika = 0, role = DEFAULT_ROLE } = {}) {
    this.uid = uid || makeUid();   // internal key (ids may repeat / be 0000000)
    this.name = String(name);
    this.id = cleanId(id);
    this.mahlaka = String(mahlaka);
    this.schika = toInt(schika, 0);
    this.role = cleanRole(role);
  }
}

class Mahlaka {
  constructor({ uid, mahlakaName = '', soliders = [], debug = false } = {}) {
    this.uid = uid || makeUid();
    this.mahlakaName = String(mahlakaName);
    this.debug = !!debug;   // created by the hidden test mode
    this.soliders = soliders.map(s => new Solider({ ...s, mahlaka: this.mahlakaName }));
  }
}

/* A place is one spot in one shift:
   { shift, role, solider|null, accepted (wrong role approved), leftEmpty (missing approved) } */
const newPlace = (shift, role) => ({ shift, role, solider: null, accepted: false, leftEmpty: false });

class Mesima {
  constructor({ uid, missionName = '', schika = 0, roles = null, anyCount = null, count = 1, mahlakaUid = null, shifts = null, perShift = false } = {}) {
    this.uid = uid || makeUid();
    this.missionName = String(missionName);
    this.schika = toInt(schika, 0);
    const seen = new Set();
    this.roles = (Array.isArray(roles) ? roles : [])
      .filter(r => r && ROLES.includes(r.role) && !seen.has(r.role) && (seen.add(r.role), true))
      .map(r => ({ role: r.role, count: toInt(r.count, 1, 1) }));
    // older saves only had "count" -> becomes the "any role" count
    this.anyCount = anyCount != null ? toInt(anyCount, 0) : (this.roles.length ? 0 : toInt(count, 1, 0));
    this.mahlakaUid = mahlakaUid || null;
    this.shifts = (Array.isArray(shifts) && shifts.length ? shifts : [{ start: '' }])
      .slice(0, MAX_SHIFTS).map(s => ({ start: cleanTime(s && s.start), mahlakaUid: (s && s.mahlakaUid) || null }));
    // perShift: shifts may use a different mahlaka than the mesima's main one
    this.perShift = !!perShift;
    this.places = [];
    this.clear();
  }
  // spots needed in ONE shift
  get required() {
    const out = [];
    ROLES.forEach(r => {
      const e = this.roles.find(x => x.role === r);
      if (e) for (let i = 0; i < e.count; i++) out.push(r);
    });
    for (let i = 0; i < this.anyCount; i++) out.push(ANY_ROLE);
    return out;
  }
  get count() { return this.required.length; }
  get totalCount() { return this.count * this.shifts.length; }
  // auto-mirrored from the places
  get soliders() { return this.places.filter(p => p.solider).map(p => p.solider); }
  get soliderName() { return this.soliders.map(s => s.name); }
  get soliderId() { return this.soliders.map(s => s.id); }

  clear() {
    const req = this.required;
    this.places = [];
    this.shifts.forEach((_, k) => req.forEach(r => this.places.push(newPlace(k, r))));
  }
  // rebuild spots after requirements/shifts change, keeping placed soldiers where possible
  syncPlaces() {
    const old = this.places.filter(p => p.solider);
    const req = this.required;
    const next = [];
    this.shifts.forEach((_, k) => req.forEach(r => next.push(newPlace(k, r))));
    next.forEach(p => {
      const i = old.findIndex(o => o.shift === p.shift && o.role === p.role);
      if (i >= 0) { p.solider = old[i].solider; p.accepted = old[i].accepted; old.splice(i, 1); }
    });
    old.forEach(o => {   // leftovers go to any free spot of the same shift
      const p = next.find(x => x.shift === o.shift && !x.solider);
      if (p) p.solider = o.solider;
    });
    this.places = next;
  }
}

class Kav {
  constructor({ kavName = '', mesimot = [] } = {}) {
    this.kavName = String(kavName);
    this.mesimot = mesimot;
  }
}

// active kav lives in `state`; all kavim (serialized) live in `store`
const state = { kav: new Kav(), mahlakot: [], approvedAt: null };
const store = { kavim: [], activeUid: null };

/* ---------- lookups ---------- */
const allSoliders = () => state.mahlakot.flatMap(m => m.soliders);
const findMahlaka = uid => state.mahlakot.find(m => m.uid === uid) || null;
const findMesima = uid => state.kav.mesimot.find(m => m.uid === uid) || null;
const findSolider = uid => allSoliders().find(s => s.uid === uid) || null;
function assignedSet() {
  const set = new Set();
  state.kav.mesimot.forEach(m => m.places.forEach(p => { if (p.solider) set.add(p.solider.uid); }));
  return set;
}
const bySchikaDesc = (a, b) => b.schika - a.schika;
const byRoleOrder = (a, b) => ROLES.indexOf(a) - ROLES.indexOf(b);
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
// a soldier sitting in a spot that is not his role
function isMismatch(p) {
  const s = p.solider;
  if (!s) return false;
  return p.role ? s.role !== p.role : isCommander(s.role);
}
// mahlaka that staffs a given shift (its own, or the mesima's main one)
function shiftMahlaka(me, k) {
  const s = me.shifts[k];
  return findMahlaka((me.perShift && s && s.mahlakaUid) || me.mahlakaUid);
}
const isWrong = p => isMismatch(p) && !p.accepted;          // yellow
const isMissing = p => !p.solider && !p.leftEmpty;            // red
function setPlace(p, s) { p.solider = s; p.accepted = false; p.leftEmpty = false; }
function shiftName(me, k) {
  const t = me.shifts[k] && me.shifts[k].start;
  if (me.shifts.length === 1) return t ? `משמרת ${t}` : '';
  return `משמרת ${k + 1}${t ? ' · ' + t : ''}`;
}

/* ---------- persistence ---------- */
function serializeActive() {
  return {
    uid: store.activeUid,
    kavName: state.kav.kavName,
    mesimot: state.kav.mesimot.map(m => ({
      uid: m.uid, missionName: m.missionName, schika: m.schika,
      roles: m.roles, anyCount: m.anyCount, mahlakaUid: m.mahlakaUid,
      shifts: m.shifts, perShift: m.perShift,
      places: m.places.map(p => ({
        shift: p.shift, role: p.role, soliderUid: p.solider ? p.solider.uid : null,
        accepted: p.accepted, leftEmpty: p.leftEmpty
      })),
      soliderName: m.soliderName, soliderId: m.soliderId
    })),
    mahlakot: state.mahlakot.map(m => ({
      uid: m.uid, mahlakaName: m.mahlakaName, debug: m.debug,
      soliders: m.soliders.map(s => ({ uid: s.uid, name: s.name, id: s.id, mahlaka: s.mahlaka, schika: s.schika, role: s.role }))
    })),
    approvedAt: state.approvedAt
  };
}

function hydrate(entry) {
  state.mahlakot = (entry.mahlakot || []).map(m => new Mahlaka(m));
  const byUid = new Map(allSoliders().map(s => [s.uid, s]));
  const used = new Set();
  const mesimot = (entry.mesimot || []).map(raw => {
    const m = new Mesima(raw);
    if (m.mahlakaUid && !findMahlaka(m.mahlakaUid)) m.mahlakaUid = null;
    m.shifts.forEach(s => { if (s.mahlakaUid && !findMahlaka(s.mahlakaUid)) s.mahlakaUid = null; });
    const rawPlaces = Array.isArray(raw.places) ? raw.places
      : (raw.soliderUids || []).map(u => ({ role: ANY_ROLE, soliderUid: u }));   // v1 saves
    m.places = rawPlaces.map(p => {
      let s = byUid.get(p.soliderUid) || null;
      if (s && used.has(s.uid)) s = null;
      if (s) used.add(s.uid);
      return {
        shift: Math.min(toInt(p.shift, 0), m.shifts.length - 1),
        role: ROLES.includes(p.role) ? p.role : ANY_ROLE,
        solider: s, accepted: !!p.accepted, leftEmpty: !!p.leftEmpty
      };
    });
    const flags = m.places.map(p => p.leftEmpty);
    m.syncPlaces();
    m.places.forEach((p, i) => { if (!p.solider && flags[i]) p.leftEmpty = true; });
    return m;
  });
  state.kav = new Kav({ kavName: entry.kavName || '', mesimot });
  state.approvedAt = entry.approvedAt || null;
}

function emptyKavEntry(name = '') {
  return { uid: makeUid(), kavName: name, mesimot: [], mahlakot: [], approvedAt: null };
}

function save() {
  const entry = serializeActive();
  const i = store.kavim.findIndex(k => k.uid === store.activeUid);
  if (i >= 0) store.kavim[i] = entry; else store.kavim.push(entry);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 3, activeUid: store.activeUid, kavim: store.kavim }));
  } catch (e) { toast('השמירה נכשלה – ייתכן שהאחסון בדפדפן חסום'); }
}

function load() {
  let data = null;
  try { data = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch (e) { data = null; }
  if (data && Array.isArray(data.kavim) && data.kavim.length) {
    store.kavim = data.kavim;
    store.activeUid = store.kavim.some(k => k.uid === data.activeUid) ? data.activeUid : store.kavim[0].uid;
  } else if (data && data.kav) {
    // single-kav save (v1/v2) -> becomes the first kav
    const entry = { uid: makeUid(), kavName: data.kav.kavName || '', mesimot: data.kav.mesimot || [], mahlakot: data.mahlakot || [], approvedAt: data.approvedAt || null };
    store.kavim = [entry];
    store.activeUid = entry.uid;
  } else {
    const entry = emptyKavEntry();
    store.kavim = [entry];
    store.activeUid = entry.uid;
  }
  hydrate(store.kavim.find(k => k.uid === store.activeUid));
}

/* ---------- kav management ---------- */
function switchKav(uid) {
  if (uid === store.activeUid) return;
  save();
  const entry = store.kavim.find(k => k.uid === uid);
  if (!entry) return;
  store.activeUid = uid;
  hydrate(entry);
  closeModal();
  save();
  render();
  toast(`עברת לקו "${state.kav.kavName || 'ללא שם'}"`);
}
function newKav() {
  save();
  const entry = emptyKavEntry('קו חדש');
  store.kavim.push(entry);
  store.activeUid = entry.uid;
  hydrate(entry);
  save();
  setTab('kav');
  const inp = document.querySelector('[data-edit="kavName"]');
  if (inp) { inp.focus(); inp.select(); }
  toast('נוצר קו חדש');
}
function deleteKav() {
  const name = state.kav.kavName || 'ללא שם';
  if (!confirm(`למחוק את הקו "${name}" על כל המשימות, המחלקות והחיילים שבו?\nלא ניתן לבטל.`)) return;
  store.kavim = store.kavim.filter(k => k.uid !== store.activeUid);
  if (!store.kavim.length) store.kavim.push(emptyKavEntry());
  store.activeUid = store.kavim[0].uid;
  hydrate(store.kavim[0]);
  save();
  render();
  toast(`הקו "${name}" נמחק`);
}

/* ==========================================================
   Algorithm
   Mesimot are handled from the lowest mesima-schika upward, and every spot
   (in every shift) takes the free soldier of the chosen mahlaka with the
   HIGHEST schika. A soldier is used once per shavtzak.
   1. exact role spots (all mesimot)       – commanders only go here
   2. empty לוחם spots ← חובש/נגביסט/קלע/מטוליסט/טילן/פגיון (yellow)
   3. "any role" spots ← any non-commander
   Whatever is left is listed in the mistakes section.
   ========================================================== */
function distribute() {
  const mesimot = state.kav.mesimot;
  mesimot.forEach(m => m.clear());
  const used = new Set();
  const order = shuffle([...mesimot]).sort((a, b) => a.schika - b.schika);

  const take = (mah, pred) => {
    const pick = shuffle(mah.soliders.filter(s => !used.has(s.uid) && pred(s))).sort(bySchikaDesc)[0];
    if (pick) used.add(pick.uid);
    return pick || null;
  };
  const phase = (slotPred, solPred) => {
    for (const me of order) {
      me.places.forEach(p => {
        const mah = shiftMahlaka(me, p.shift);
        if (mah && !p.solider && slotPred(p.role)) p.solider = take(mah, s => solPred(s, p.role));
      });
    }
  };
  phase(r => r !== ANY_ROLE, (s, r) => s.role === r);
  phase(r => r === 'לוחם', s => LOCHEM_FILL.includes(s.role));
  phase(r => r === ANY_ROLE, s => !isCommander(s.role));

  state.approvedAt = null;
  save();
  render();

  const noMahlaka = mesimot.filter(m => m.count > 0 && m.shifts.some((_, k) => !shiftMahlaka(m, k))).length;
  const mist = allMistakes().length;
  if (mist) {
    toast(`נמצאו ${mist} טעויות – מפורטות בתחתית העמוד`);
  } else if (noMahlaka) toast(`${noMahlaka} משימות בלי מחלקה – בחר מחלקה ולחץ שוב "שבץ"`);
  else toast('השיבוץ הושלם ללא טעויות');
}

// roles offered as a replacement for a spot
function substituteRoles(me, slotRole, shift = 0) {
  const mah = shiftMahlaka(me, shift);
  if (!mah) return [];
  const used = assignedSet();
  const counts = new Map();
  mah.soliders.forEach(s => { if (!used.has(s.uid)) counts.set(s.role, (counts.get(s.role) || 0) + 1); });
  let roles = [...counts.keys()].sort(byRoleOrder);
  if (!isCommander(slotRole)) roles = roles.filter(r => !isCommander(r));   // commanders only in commander spots
  if ((slotRole === 'מפקד מחלקה' || slotRole === 'מפקד כיתה') && roles.includes('סמל')) {
    roles = ['סמל', ...roles.filter(r => r !== 'סמל')];                     // סמל suggested first
  }
  return roles.map(r => ({ role: r, n: counts.get(r) }));
}

// every unresolved problem: missing (red) or wrong role (yellow)
function allMistakes() {
  const out = [];
  state.kav.mesimot.forEach(me => {
    me.places.forEach((p, i) => {
      if (!shiftMahlaka(me, p.shift)) return;
      if (isMissing(p)) out.push({ me, i, p, type: 'missing' });
      else if (isWrong(p)) out.push({ me, i, p, type: 'wrong' });
    });
  });
  return out;
}

function approve() {
  const mesimot = state.kav.mesimot;
  const assigned = mesimot.reduce((n, m) => n + m.soliders.length, 0);
  if (!assigned) { toast('אין חיילים משובצים'); return; }
  const mist = allMistakes().length;
  const msg = 'לאשר את השבצ"ק?\nלכל חייל משובץ תתווסף שחיקת המשימה שלו.' +
    (mist ? `\n\nשים לב: יש ${mist} טעויות שלא טופלו.` : '');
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
  toastTimer = setTimeout(() => el.classList.remove('show'), 3500);
}

function openModal(html) {
  const el = document.getElementById('modal');
  el.innerHTML = `<div class="modal-back"><div class="modal" role="dialog" aria-modal="true">${html}</div></div>`;
  el.hidden = false;
}
function closeModal() {
  const el = document.getElementById('modal');
  el.hidden = true;
  el.innerHTML = '';
}

function setTab(t) {
  currentTab = t;
  try { localStorage.setItem(TAB_KEY, t); } catch (e) { /* ignore */ }
  render();
  window.scrollTo(0, 0);
}

function renderKavSelect() {
  const sel = document.getElementById('kavSelect');
  sel.innerHTML = store.kavim.map(k => {
    const name = k.uid === store.activeUid ? state.kav.kavName : k.kavName;
    return `<option value="${esc(k.uid)}"${k.uid === store.activeUid ? ' selected' : ''}>${esc(name || '(קו ללא שם)')}</option>`;
  }).join('') + '<option value="__new">➕ קו חדש</option>';
}

function render() {
  document.querySelectorAll('.tabs button').forEach(b =>
    b.classList.toggle('active', b.dataset.tab === currentTab));
  renderKavSelect();
  const view = document.getElementById('view');
  view.classList.toggle('wide', currentTab === 'shavtzak');
  view.innerHTML = currentTab === 'kav' ? renderKav()
    : currentTab === 'mahlakot' ? renderMahlakot()
    : renderShavtzak();
}

const roleOptions = selected =>
  ROLES.map(r => `<option value="${esc(r)}"${r === selected ? ' selected' : ''}>${esc(r)}</option>`).join('');

/* ---------- page 1: kav & mesimot ---------- */
function totalText(m) {
  return m.shifts.length > 1
    ? `${m.count} חיילים במשמרת · ${m.totalCount} ביום`
    : `סה"כ ${m.count} חיילים`;
}

function renderKav() {
  const k = state.kav;
  const rows = k.mesimot.map(m => {
    const roleRows = [...m.roles].sort((a, b) => byRoleOrder(a.role, b.role)).map(r => `
      <div class="rrow" data-role="${esc(r.role)}">
        <span class="rname">${esc(r.role)}</span>
        <input type="number" inputmode="numeric" min="1" data-edit="roleCount" value="${r.count}" class="num" aria-label="כמות ${esc(r.role)}">
        <button type="button" class="icon danger" data-action="delRole" aria-label="הסר תפקיד">✕</button>
      </div>`).join('');
    const avail = ROLES.filter(r => !m.roles.some(x => x.role === r));
    const shiftOpts = Array.from({ length: MAX_SHIFTS }, (_, i) =>
      `<option value="${i + 1}"${i + 1 === m.shifts.length ? ' selected' : ''}>${i + 1}</option>`).join('');
    const times = m.shifts.map((s, i) => `
      <label>משמרת ${i + 1}<input type="time" data-edit="shiftStart" data-shift="${i}" value="${esc(s.start)}"></label>`).join('');
    return `
    <div class="item" data-mesima="${m.uid}">
      <div class="item-top">
        <div class="grid3">
          <label class="f-wide">שם המשימה<input type="text" data-edit="missionName" value="${esc(m.missionName)}"></label>
          <label>שחיקה<input type="number" inputmode="numeric" min="0" data-edit="mesimaSchika" value="${m.schika}"></label>
          <label>${ANY_LABEL}<input type="number" inputmode="numeric" min="0" data-edit="anyCount" value="${m.anyCount}"></label>
        </div>
        <button type="button" class="icon danger" data-action="delMesima" aria-label="מחק משימה">✕</button>
      </div>
      <div class="roles">
        <div class="rhead"><span>תפקידים במשמרת</span><span class="total badge">${totalText(m)}</span></div>
        ${roleRows}
        ${avail.length ? `
        <div class="rrow add">
          <select data-role-pick aria-label="בחר תפקיד">${avail.map(r => `<option value="${esc(r)}">${esc(r)}</option>`).join('')}</select>
          <input type="number" inputmode="numeric" min="1" value="1" class="num" data-role-count aria-label="כמות">
          <button type="button" class="icon primary" data-action="addRole" aria-label="הוסף תפקיד">+</button>
        </div>` : ''}
      </div>
      <div class="shifts">
        <label class="shift-count">משמרות ביום<select data-edit="shiftCount">${shiftOpts}</select></label>
        <div class="times">${times}</div>
      </div>
    </div>`;
  }).join('');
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
        <label>${ANY_LABEL}<input name="anyCount" type="number" inputmode="numeric" min="0" value="0"></label>
      </div>
      <p class="hint">אחרי ההוספה אפשר להגדיר תפקידים, מספר משמרות ושעות.</p>
      <button class="primary" type="submit">הוסף משימה</button>
    </form>
  </section>
  <section class="card">
    <button type="button" class="danger wide" data-action="deleteKav">מחק את הקו הזה</button>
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
        <input type="text" class="sname" data-edit="soliderName" value="${esc(s.name)}" aria-label="שם" placeholder="שם">
        <button type="button" class="icon danger sdel" data-action="delSolider" aria-label="מחק חייל">✕</button>
        <input type="text" inputmode="numeric" data-edit="soliderId" value="${esc(s.id)}" aria-label="מספר אישי" class="idf${dups.has(s.id) ? ' dup' : ''}">
        <select data-edit="soliderRole" class="srole" aria-label="תפקיד">${roleOptions(s.role)}</select>
        <input type="number" inputmode="numeric" min="0" data-edit="soliderSchika" value="${s.schika}" aria-label="שחיקה" class="num">
      </div>`).join('');
    return `
    <section class="card" data-mahlaka="${m.uid}">
      <div class="card-head">
        <label class="grow">שם המחלקה<input type="text" data-edit="mahlakaName" value="${esc(m.mahlakaName)}"></label>
        <span class="badge">${m.soliders.length} חיילים</span>
        <button type="button" class="icon danger" data-action="delMahlaka" aria-label="מחק מחלקה">✕</button>
      </div>
      ${m.soliders.length ? '<div class="shead"><span>מספר אישי</span><span>תפקיד</span><span>שחיקה</span></div>' : ''}
      ${rows || '<p class="empty">אין חיילים במחלקה. הוסף חייל למטה.</p>'}
      <form class="add srow" data-form="addSolider">
        <input name="name" type="text" class="sname" required placeholder="שם החייל" aria-label="שם החייל">
        <button class="icon primary sdel" type="submit" aria-label="הוסף חייל">+</button>
        <input name="id" type="text" inputmode="numeric" placeholder="${DEFAULT_ID}" class="idf" aria-label="מספר אישי">
        <select name="role" class="srole" aria-label="תפקיד">${roleOptions(DEFAULT_ROLE)}</select>
        <input name="schika" type="number" inputmode="numeric" min="0" value="0" class="num" aria-label="שחיקה">
      </form>
    </section>`;
  }).join('');
  return `
  ${debugPanelHtml()}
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

// free soldiers of a mahlaka, best fit for the spot first
function freeSorted(mah, slotRole, used) {
  if (!mah) return [];
  const fits = s => (slotRole ? s.role === slotRole : !isCommander(s.role)) ? 1 : 0;
  return mah.soliders.filter(s => !used.has(s.uid))
    .sort((a, b) => (fits(b) - fits(a)) || (b.schika - a.schika));
}
const soliderOption = (s, prefix = '') =>
  `<option value="${prefix}${s.uid}">${esc(s.name || '(ללא שם)')} · ${esc(s.role)} · ש׳ ${s.schika}</option>`;

let mistakesOpen = true;
let sparesOpen = false;

function placeHtml(me, p, i, mah, used, approved) {
  const s = p.solider;
  const cls = s ? (isWrong(p) ? 'wrong' : '') : (p.leftEmpty ? 'left-empty' : 'missing-slot');
  const who = s
    ? `<span class="nm">${esc(s.name || '(ללא שם)')}</span><span class="meta">${esc(s.role)} · ש׳ ${s.schika}</span>`
    : `<span class="nm missing">${p.leftEmpty ? 'ריק' : 'חסר'}</span>`;
  let act = '';
  if (!approved && mah) {
    const free = freeSorted(mah, p.role, used);
    act = `<select class="act" data-action="placeAct" aria-label="פעולות">
      <option value="">⋯</option>
      ${s ? '<option value="__remove">✕ הוצא מהמשימה</option>' : ''}
      ${free.length ? `<optgroup label="${s ? 'החלף ב' : 'שבץ'}">${free.map(x => soliderOption(x)).join('')}</optgroup>` : ''}
    </select>`;
  }
  return `
    <li data-place="${i}" class="${cls}">
      <span class="slot">${esc(slotLabel(p.role))}</span>
      <span class="who">${who}</span>
      ${act}
    </li>`;
}

function mistakesHtml(approved) {
  const list = allMistakes();
  const missing = list.filter(x => x.type === 'missing').length;
  const wrong = list.length - missing;
  if (!list.length) {
    return `<section class="card mistakes ok-state" id="mistakes"><h2>✓ אין טעויות בשיבוץ</h2></section>`;
  }
  const used = assignedSet();
  const rows = list.map(({ me, i, p, type }) => {
    const mah = shiftMahlaka(me, p.shift);
    const sh = shiftName(me, p.shift);
    const what = type === 'missing'
      ? `חסר <b>${esc(slotLabel(p.role))}</b>`
      : `<b>${esc(p.solider.name || '(ללא שם)')}</b> (${esc(p.solider.role)}) במקום <b>${esc(slotLabel(p.role))}</b>`;
    const subs = substituteRoles(me, p.role, p.shift);
    const free = freeSorted(mah, p.role, used);
    const fix = approved ? '' : `
      <select class="fix" data-action="fixMistake" aria-label="תקן">
        <option value="">תקן…</option>
        ${type === 'wrong' ? '<option value="__keep">✓ השאר כמו שהוא</option>' : ''}
        <option value="__empty">השאר ריק</option>
        ${subs.length ? `<optgroup label="החלף בתפקיד">${subs.map(o => `<option value="role:${esc(o.role)}">${esc(o.role)} (${o.n} פנויים)</option>`).join('')}</optgroup>` : ''}
        ${free.length ? `<optgroup label="הוסף ידנית">${free.map(x => soliderOption(x, 'sol:')).join('')}</optgroup>` : ''}
      </select>`;
    return `
    <div class="mist ${type}" data-mesima="${me.uid}" data-place="${i}">
      <button type="button" class="mtxt" data-action="jump" title="הצג במשימה">
        <span class="dot"></span>
        <span><strong>${esc(me.missionName || '(ללא שם)')}</strong>${sh ? ` <span class="sh">${esc(sh)}</span>` : ''}<br>${what}</span>
      </button>
      ${fix}
    </div>`;
  }).join('');
  return `
  <details class="card mistakes" id="mistakes" data-panel="mistakes"${mistakesOpen ? ' open' : ''}>
    <summary>
      <span class="sum-title">טעויות בשיבוץ</span>
      ${missing ? `<span class="chip red">${missing} חסרים</span>` : ''}
      ${wrong ? `<span class="chip yellow">${wrong} לא בתפקיד</span>` : ''}
    </summary>
    <div class="mist-list">${rows}</div>
  </details>`;
}

function mesimaCardHtml(me, used, approved) {
  const opts = (selected, placeholder) => `<option value="">${placeholder}</option>` + state.mahlakot.map(m =>
    `<option value="${m.uid}"${m.uid === selected ? ' selected' : ''}>${esc(m.mahlakaName)} (${m.soliders.filter(s => !used.has(s.uid)).length} פנויים)</option>`).join('');
  const multi = me.shifts.length > 1;
  const groups = me.shifts.map((sh, k) => {
    const mah = shiftMahlaka(me, k);
    const items = me.places.map((p, i) => p.shift === k ? placeHtml(me, p, i, mah, used, approved) : '').join('');
    const head = shiftName(me, k);
    const own = me.perShift ? `
      <select class="shift-mah" data-action="pickShiftMahlaka" data-shift="${k}"${approved ? ' disabled' : ''} aria-label="מחלקה למשמרת">
        ${opts(sh.mahlakaUid, `כמו המשימה${findMahlaka(me.mahlakaUid) ? ' (' + esc(findMahlaka(me.mahlakaUid).mahlakaName) + ')' : ''}`)}
      </select>` : '';
    return `
    <div class="shift-col">
      ${head || own ? `<div class="shift-head"><span>${esc(head)}</span>${own}</div>` : ''}
      ${!mah ? '<div class="warn small">בחר מחלקה</div>' : ''}
      <ul class="slist">${items}</ul>
    </div>`;
  }).join('');
  const filled = me.places.filter(p => p.solider).length;
  const missing = me.places.filter(isMissing).length;
  const wrong = me.places.filter(isWrong).length;
  return `
  <section class="card mesima${missing ? ' short' : ''}" data-mesima="${me.uid}">
    <div class="mhead">
      <h3>${esc(me.missionName || '(ללא שם)')}</h3>
      <span class="badge">ש׳ ${me.schika}</span>
      <span class="badge ${missing ? 'bad' : 'good'}">${filled}/${me.totalCount}</span>
      ${wrong ? `<span class="badge yellow">${wrong}</span>` : ''}
    </div>
    <div class="mah-row">
      <select data-action="pickMahlaka"${approved ? ' disabled' : ''} aria-label="מחלקה">${opts(me.mahlakaUid, '— בחר מחלקה —')}</select>
      ${multi && !approved ? (me.perShift
        ? '<button type="button" class="small-btn" data-action="splitOff">מחלקה אחת לכל המשמרות</button>'
        : '<button type="button" class="small-btn" data-action="splitOn">+ מחלקה נוספת למשמרות</button>') : ''}
    </div>
    ${!me.count ? '<div class="warn small">לא הוגדרו תפקידים – הגדר בעמוד "קו ומשימות".</div>' : `<div class="shift-grid${multi ? ' multi' : ''}">${groups}</div>`}
  </section>`;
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
  const total = k.mesimot.reduce((n, m) => n + m.totalCount, 0);
  const filled = k.mesimot.reduce((n, m) => n + m.places.filter(p => p.solider).length, 0);
  const mist = allMistakes();
  const missing = mist.filter(x => x.type === 'missing').length;
  const wrong = mist.length - missing;

  const spares = allSoliders().filter(s => !used.has(s.uid))
    .sort((a, b) => a.mahlaka.localeCompare(b.mahlaka, 'he') || byRoleOrder(a.role, b.role) || a.name.localeCompare(b.name, 'he'));
  const sparesHtml = `
  <details class="card spares" data-panel="spares"${sparesOpen ? ' open' : ''}>
    <summary><span class="sum-title">חיילים פנויים</span><span class="chip">${spares.length}</span></summary>
    ${spares.length ? `<table>
      <thead><tr><th>שם</th><th>תפקיד</th><th>מחלקה</th><th>ש׳</th></tr></thead>
      <tbody>${spares.map(s => `<tr><td>${esc(s.name || '(ללא שם)')}</td><td>${esc(s.role)}</td><td>${esc(s.mahlaka)}</td><td>${s.schika}</td></tr>`).join('')}</tbody>
    </table>` : '<p class="empty">כל החיילים משובצים.</p>'}
  </details>`;

  const toolbar = `
  <section class="card toolbar">
    ${approved ? `<div class="ok-banner">✓ אושר ב-${esc(formatDate(state.approvedAt))} – השחיקה עודכנה. ליום חדש לחץ "שבץ מחדש".</div>` : ''}
    <div class="summary">
      <span class="chip ${filled === total ? 'green' : ''}">${filled}/${total} משובצים</span>
      ${missing ? `<span class="chip red">${missing} חסרים</span>` : ''}
      ${wrong ? `<span class="chip yellow">${wrong} לא בתפקיד</span>` : ''}
      <span class="chip">${spares.length} פנויים</span>
    </div>
    <div class="btns">
      <button type="button" class="primary" data-action="distribute">${approved ? 'שבץ מחדש' : 'שבץ אוטומטית'}</button>
      <button type="button" class="ok" data-action="approve"${approved ? ' disabled' : ''}>אשר</button>
      <button type="button" data-action="exportExcel">אקסל</button>
      <button type="button" data-action="clearAll">נקה</button>
    </div>
  </section>`;

  return `
  <div class="sv-layout">
    <div class="sv-side">
      ${toolbar}
      ${mistakesHtml(approved)}
      ${sparesHtml}
    </div>
    <div class="sv-main">
      ${k.mesimot.map(me => mesimaCardHtml(me, used, approved)).join('')}
    </div>
  </div>`;
}

/* ==========================================================
   Events
   ========================================================== */
function ctx(el) {
  const meEl = el.closest('[data-mesima]');
  const mahEl = el.closest('[data-mahlaka]');
  const sEl = el.closest('[data-solider]');
  const pl = el.closest('[data-place]');
  const rl = el.closest('[data-role]');
  const mesima = meEl ? findMesima(meEl.dataset.mesima) : null;
  const index = pl ? Number(pl.dataset.place) : -1;
  return {
    mesima,
    mahlaka: mahEl ? findMahlaka(mahEl.dataset.mahlaka) : null,
    solider: sEl ? findSolider(sEl.dataset.solider) : null,
    index,
    place: mesima && index >= 0 ? mesima.places[index] || null : null,
    role: rl ? rl.dataset.role : null
  };
}

function removeSoliderEverywhere(s) {
  state.mahlakot.forEach(m => { m.soliders = m.soliders.filter(x => x !== s); });
  state.kav.mesimot.forEach(m => m.places.forEach(p => { if (p.solider === s) setPlace(p, null); }));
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
      state.kav.mesimot.push(new Mesima({ missionName: name, schika: fd.get('schika'), roles: [], anyCount: fd.get('anyCount') }));
      save(); render();
      const items = document.querySelectorAll('.item [data-role-pick]');
      if (items.length) items[items.length - 1].scrollIntoView({ block: 'center' });
      toast('המשימה נוספה – הגדר תפקידים ומשמרות');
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
      const s = new Solider({ name, id: fd.get('id'), mahlaka: c.mahlaka.mahlakaName, schika: fd.get('schika'), role: fd.get('role') });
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
    case 'addRole': {
      if (!c.mesima) return;
      const row = b.closest('.rrow');
      const role = row.querySelector('[data-role-pick]').value;
      const count = toInt(row.querySelector('[data-role-count]').value, 1, 1);
      if (!ROLES.includes(role) || c.mesima.roles.some(r => r.role === role)) return;
      c.mesima.roles.push({ role, count });
      c.mesima.syncPlaces();
      break;
    }
    case 'delRole':
      if (!c.mesima || !c.role) return;
      c.mesima.roles = c.mesima.roles.filter(r => r.role !== c.role);
      c.mesima.syncPlaces();
      break;
    case 'deleteKav':
      deleteKav();
      return;
    case 'delMahlaka':
      if (!c.mahlaka) return;
      if (!confirm(`למחוק את המחלקה "${c.mahlaka.mahlakaName}" ואת כל ${c.mahlaka.soliders.length} החיילים שבה?`)) return;
      state.mahlakot = state.mahlakot.filter(m => m !== c.mahlaka);
      state.kav.mesimot.forEach(m => {
        if (m.mahlakaUid === c.mahlaka.uid) m.mahlakaUid = null;
        m.shifts.forEach(s => { if (s.mahlakaUid === c.mahlaka.uid) s.mahlakaUid = null; });
        m.places.forEach(p => { if (p.solider && c.mahlaka.soliders.includes(p.solider)) setPlace(p, null); });
      });
      break;
    case 'delSolider':
      if (!c.solider) return;
      if (!confirm(`למחוק את ${c.solider.name || 'החייל'}?`)) return;
      removeSoliderEverywhere(c.solider);
      break;
    case 'resetSchika':
      if (!confirm('לאפס את השחיקה של כל החיילים בקו ל-0?')) return;
      allSoliders().forEach(s => { s.schika = 0; });
      toast('השחיקה אופסה');
      break;
    case 'removeFromMesima':
      if (!c.place) return;
      setPlace(c.place, null);
      break;
    case 'splitOn':
      if (!c.mesima) return;
      c.mesima.perShift = true;
      toast('בחר מחלקה לכל משמרת – "כמו המשימה" משתמש במחלקה הראשית');
      break;
    case 'splitOff':
      if (!c.mesima) return;
      c.mesima.perShift = false;
      c.mesima.places.forEach((p, i) => {
        if (c.mesima.shifts[p.shift].mahlakaUid) setPlace(p, null);
      });
      c.mesima.shifts.forEach(s => { s.mahlakaUid = null; });
      break;
    case 'jump': {
      const li = c.mesima && document.querySelector(`.sv-main [data-mesima="${c.mesima.uid}"] li[data-place="${c.index}"]`);
      if (li) {
        li.scrollIntoView({ behavior: 'smooth', block: 'center' });
        li.classList.remove('flash'); void li.offsetWidth; li.classList.add('flash');
      }
      return;
    }
    case 'distribute': {
      const hasAssigned = state.kav.mesimot.some(m => m.soliders.length);
      if (hasAssigned && !state.approvedAt && !confirm('השיבוץ הנוכחי יוחלף בשיבוץ חדש. להמשיך?')) return;
      distribute();
      return;
    }
    case 'clearAll':
      if (!confirm('לנקות את כל השיבוץ?' + (state.approvedAt ? '\n(השחיקה שכבר נוספה לא תשתנה)' : ''))) return;
      state.kav.mesimot.forEach(m => m.clear());
      state.approvedAt = null;
      break;
    case 'approve':
      approve();
      return;
    case 'closeModal':
      closeModal();
      return;
    case 'exportExcel':
      exportExcel().catch(() => toast('הייצוא נכשל'));
      return;
    case 'debugGenerate': {
      const panel = document.getElementById('debugPanel');
      const n = Math.min(50, toInt(panel.querySelector('[data-dbg="n"]').value, 1, 1));
      const per = Math.min(200, toInt(panel.querySelector('[data-dbg="per"]').value, 1, 1));
      debugGenerate(n, per, panel.querySelector('[data-dbg="rand"]').checked);
      return;
    }
    case 'debugClear':
      debugClear();
      return;
    case 'debugOff':
      setDebug(false);
      return;
    default:
      return;
  }
  save(); render();
});

document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'kavSelect') {
    if (t.value === '__new') newKav(); else switchKav(t.value);
    return;
  }
  if (t.matches('[data-edit]')) { onEdit(t); return; }
  if (!t.matches('select[data-action]')) return;
  const c = ctx(t);
  if (!c.mesima) return;
  switch (t.dataset.action) {
    case 'pickMahlaka': {
      const me = c.mesima;
      me.mahlakaUid = t.value || null;
      // clear the shifts that use the main mahlaka
      me.places.forEach(p => {
        if (!(me.perShift && me.shifts[p.shift].mahlakaUid)) setPlace(p, null);
      });
      break;
    }
    case 'pickShiftMahlaka': {
      const k = toInt(t.dataset.shift, 0);
      const me = c.mesima;
      if (!me.shifts[k]) return;
      me.shifts[k].mahlakaUid = t.value || null;
      me.places.forEach(p => { if (p.shift === k) setPlace(p, null); });
      break;
    }
    case 'placeAct': {
      if (!c.place || !t.value) return;
      if (t.value === '__remove') { setPlace(c.place, null); break; }
      const s = findSolider(t.value);
      if (s && !assignedSet().has(s.uid)) setPlace(c.place, s);
      break;
    }
    case 'fixMistake': {
      const p = c.place;
      const v = t.value;
      if (!p || !v) return;
      if (v === '__keep') { if (p.solider) p.accepted = true; }
      else if (v === '__empty') { setPlace(p, null); p.leftEmpty = true; }
      else if (v.startsWith('role:')) {
        const role = v.slice(5);
        const mah = shiftMahlaka(c.mesima, p.shift);
        const used = assignedSet();
        const s = mah && mah.soliders.filter(x => !used.has(x.uid) && x.role === role).sort(bySchikaDesc)[0];
        if (s) setPlace(p, s); else { toast('אין חייל פנוי בתפקיד הזה'); return; }
      } else if (v.startsWith('sol:')) {
        const s = findSolider(v.slice(4));
        if (s && !assignedSet().has(s.uid)) setPlace(p, s);
      }
      break;
    }
    default:
      return;
  }
  save(); render();
});

// remember which collapsible panels are open across re-renders
document.addEventListener('toggle', e => {
  const d = e.target;
  if (!d.dataset || !d.dataset.panel) return;
  if (d.dataset.panel === 'mistakes') mistakesOpen = d.open;
  if (d.dataset.panel === 'spares') sparesOpen = d.open;
}, true);

function onEdit(t) {
  const c = ctx(t);
  switch (t.dataset.edit) {
    case 'kavName':
      state.kav.kavName = t.value.trim();
      save();
      renderKavSelect();
      return;
    case 'missionName':
      if (c.mesima) c.mesima.missionName = t.value.trim();
      break;
    case 'mesimaSchika':
      if (c.mesima) { c.mesima.schika = toInt(t.value, 0); t.value = c.mesima.schika; }
      break;
    case 'anyCount':
    case 'roleCount':
      if (c.mesima) {
        if (t.dataset.edit === 'anyCount') {
          c.mesima.anyCount = toInt(t.value, 0); t.value = c.mesima.anyCount;
        } else {
          const r = c.mesima.roles.find(x => x.role === c.role);
          if (r) { r.count = toInt(t.value, 1, 1); t.value = r.count; }
        }
        c.mesima.syncPlaces();
        const tot = t.closest('.item') && t.closest('.item').querySelector('.total');
        if (tot) tot.textContent = totalText(c.mesima);
      }
      break;
    case 'shiftCount':
      if (c.mesima) {
        const n = Math.min(MAX_SHIFTS, toInt(t.value, 1, 1));
        const sh = c.mesima.shifts;
        const base = sh[0].start ? toMinutes(sh[0].start) : 6 * 60;
        const step = Math.round(24 * 60 / n);
        while (sh.length < n) sh.push({ start: fromMinutes(base + sh.length * step) });
        sh.length = n;
        if (n > 1 && !sh[0].start) sh[0].start = fromMinutes(base);
        c.mesima.syncPlaces();
        save(); render();
        return;
      }
      break;
    case 'shiftStart':
      if (c.mesima) {
        const k = toInt(t.dataset.shift, 0);
        if (c.mesima.shifts[k]) c.mesima.shifts[k].start = cleanTime(t.value);
      }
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
    case 'soliderRole':
      if (c.solider) c.solider.role = cleanRole(t.value);
      break;
    case 'soliderSchika':
      if (c.solider) { c.solider.schika = toInt(t.value, 0); t.value = c.solider.schika; }
      break;
  }
  save();
}

function toMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}
function fromMinutes(min) {
  const m = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/* ==========================================================
   Hidden debug mode – tap the "שבצ"ק" title 7 times quickly
   ========================================================== */
const DEBUG_KEY = 'shavtzak-debug';
let debugOn = false;
try { debugOn = localStorage.getItem(DEBUG_KEY) === '1'; } catch (e) { /* ignore */ }

let titleTaps = [];
document.querySelector('.topbar h1').addEventListener('click', () => {
  const now = Date.now();
  titleTaps = titleTaps.filter(t => now - t < 3000);
  titleTaps.push(now);
  if (titleTaps.length >= 7) {
    titleTaps = [];
    setDebug(!debugOn);
  }
});
function setDebug(on) {
  debugOn = on;
  try { localStorage.setItem(DEBUG_KEY, on ? '1' : '0'); } catch (e) { /* ignore */ }
  toast(on ? '🛠 מצב בדיקה הופעל – בעמוד "מחלקות וחיילים"' : 'מצב בדיקה כובה');
  if (on) setTab('mahlakot'); else render();
}

const FIRST_NAMES = ['אורי', 'דניאל', 'יונתן', 'איתי', 'נועם', 'עידו', 'אריאל', 'רועי', 'עומר', 'יואב', 'אלון', 'גיא', 'תומר', 'עמית', 'שחר', 'בן', 'איתמר', 'ליאור', 'אביב', 'נדב', 'יהונתן', 'מתן', 'הראל', 'עדי', 'אופק', 'רז', 'שי', 'אלעד', 'נריה', 'אליה'];
const LAST_NAMES = ['כהן', 'לוי', 'מזרחי', 'פרץ', 'ביטון', 'אברהם', 'פרידמן', 'שפירא', 'אזולאי', 'דהן', 'חדד', 'גבאי', 'בן דוד', 'אוחיון', 'ברגר', 'קליין', 'שושן', 'אלמוג', 'רבינוביץ', 'גולן', 'נחום', 'טל', 'בר', 'שגיא', 'וייס'];
const pickRand = arr => arr[Math.floor(Math.random() * arr.length)];
const SPECIALIST_POOL = ['לוחם', 'לוחם', 'לוחם', 'לוחם', 'לוחם', 'נגביסט', 'קלע', 'מטוליסט', 'טילן', 'פגיון', 'חובש'];

function debugGenerate(nMahlakot, perMahlaka, randomSchika) {
  const start = state.mahlakot.filter(m => m.debug).length;
  for (let k = 0; k < nMahlakot; k++) {
    const mah = new Mahlaka({ mahlakaName: `מחלקה ${start + k + 1} (בדיקה)`, debug: true });
    for (let i = 0; i < perMahlaka; i++) {
      let role;
      if (i === 0) role = 'מפקד מחלקה';
      else if (i === 1) role = 'סמל';
      else if (i <= Math.max(2, Math.floor(perMahlaka / 5))) role = 'מפקד כיתה';
      else role = pickRand(SPECIALIST_POOL);
      mah.soliders.push(new Solider({
        name: `${pickRand(FIRST_NAMES)} ${pickRand(LAST_NAMES)}`,
        id: String(9000000 + Math.floor(Math.random() * 999999)),
        mahlaka: mah.mahlakaName,
        schika: randomSchika ? Math.floor(Math.random() * 11) : 0,
        role
      }));
    }
    state.mahlakot.push(mah);
  }
  save();
  render();
  toast(`נוצרו ${nMahlakot} מחלקות עם ${nMahlakot * perMahlaka} חיילים`);
}

function debugClear() {
  const dbg = state.mahlakot.filter(m => m.debug);
  if (!dbg.length) { toast('אין נתוני בדיקה'); return; }
  if (!confirm(`למחוק ${dbg.length} מחלקות בדיקה ואת החיילים שבהן?`)) return;
  const gone = new Set(dbg.flatMap(m => m.soliders));
  const goneUids = new Set(dbg.map(m => m.uid));
  state.mahlakot = state.mahlakot.filter(m => !m.debug);
  state.kav.mesimot.forEach(m => {
    if (goneUids.has(m.mahlakaUid)) m.mahlakaUid = null;
    m.shifts.forEach(s => { if (goneUids.has(s.mahlakaUid)) s.mahlakaUid = null; });
    m.places.forEach(p => { if (p.solider && gone.has(p.solider)) setPlace(p, null); });
  });
  save();
  render();
  toast('נתוני הבדיקה נמחקו');
}

function debugPanelHtml() {
  if (!debugOn) return '';
  return `
  <section class="card debug" id="debugPanel">
    <h2>🛠 מצב בדיקה</h2>
    <div class="grid3">
      <label>מספר מחלקות<input type="number" inputmode="numeric" min="1" max="50" value="3" data-dbg="n"></label>
      <label>חיילים בכל מחלקה<input type="number" inputmode="numeric" min="1" max="200" value="15" data-dbg="per"></label>
      <label class="check"><input type="checkbox" data-dbg="rand" checked> שחיקה אקראית</label>
    </div>
    <div class="btns" style="margin-top:10px">
      <button type="button" class="primary" data-action="debugGenerate">צור נתוני בדיקה</button>
      <button type="button" class="danger" data-action="debugClear">מחק נתוני בדיקה</button>
      <button type="button" data-action="debugOff">כבה מצב בדיקה</button>
    </div>
  </section>`;
}

/* ==========================================================
   Excel export – coloured blocks per mesima, like the paper shavtzak
   ========================================================== */
const EXCELJS_URL = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
const PALETTE = ['92D050', 'FFC000', '9BC2E6', '2BB3A3', 'F4B084', 'FF5050', 'BFBFBF', '70AD47', 'FF99FF', '5B9BD5', 'FFE699', 'C9A0DC'];

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (window.ExcelJS) { resolve(); return; }
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => resolve();
    s.onerror = () => { s.remove(); reject(new Error('load failed')); };
    document.head.appendChild(s);
  });
}

function dateText(d) {
  const p = n => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
}

function exportBlocks() {
  const blocks = state.kav.mesimot.map((me, i) => {
    const mah = findMahlaka(me.mahlakaUid);
    return {
      title: (me.missionName || '(ללא שם)') + (mah ? ` – ${mah.mahlakaName}` : ''),
      color: PALETTE[i % PALETTE.length],
      rows: me.places.map(p => ({
        shift: p.shift,
        time: [me.shifts[p.shift] ? me.shifts[p.shift].start : '',
          me.perShift && me.shifts[p.shift] && me.shifts[p.shift].mahlakaUid && shiftMahlaka(me, p.shift)
            ? shiftMahlaka(me, p.shift).mahlakaName : ''].filter(Boolean).join('\n'),
        ...(p.solider
          ? { name: p.solider.name, role: p.solider.role, id: p.solider.id, wrong: isWrong(p) }
          : { name: p.leftEmpty ? 'ריק' : 'חסר', role: slotLabel(p.role), id: '', missing: true })
      }))
    };
  });
  const used = assignedSet();
  const spares = allSoliders().filter(s => !used.has(s.uid))
    .sort((a, b) => a.mahlaka.localeCompare(b.mahlaka, 'he') || byRoleOrder(a.role, b.role));
  if (spares.length) {
    blocks.push({
      title: 'פנויים', color: 'D9D9D9', spare: true,
      rows: spares.map(s => ({ shift: 0, time: '', name: s.name, role: `${s.role} · ${s.mahlaka}`, id: s.id }))
    });
  }
  return blocks;
}

async function exportExcel() {
  if (!state.kav.mesimot.length) { toast('אין משימות לייצוא'); return; }
  toast('מכין קובץ אקסל…');
  try { await loadScript(EXCELJS_URL); }
  catch (e) { toast('לא ניתן לטעון את רכיב האקסל – נדרש חיבור לאינטרנט'); return; }

  const wb = new ExcelJS.Workbook();
  wb.creator = 'שבצ"ק';
  const ws = wb.addWorksheet('שבצ"ק', { views: [{ rightToLeft: true, showGridLines: false }] });
  const PER_ROW = 4, W = 4, GAP = 1;   // columns: שעות | שם מלא | תפקיד | מ.א
  const lastCol = PER_ROW * (W + GAP) - GAP;
  for (let b = 0; b < PER_ROW; b++) {
    const c = b * (W + GAP) + 1;
    ws.getColumn(c).width = 8;
    ws.getColumn(c + 1).width = 18;
    ws.getColumn(c + 2).width = 13;
    ws.getColumn(c + 3).width = 11;
    if (b < PER_ROW - 1) ws.getColumn(c + 4).width = 3;
  }
  const thin = { style: 'thin', color: { argb: 'FF000000' } };
  const border = { top: thin, left: thin, bottom: thin, right: thin };
  const fill = hex => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + hex } });
  const center = { horizontal: 'center', vertical: 'middle' };

  // header: title in the middle, date on the left
  const when = state.approvedAt ? new Date(state.approvedAt) : new Date();
  ws.getRow(2).height = 30;
  ws.mergeCells(2, 5, 2, lastCol - 5);
  const title = ws.getCell(2, 5);
  title.value = `שבצ"ק ${state.kav.kavName || ''}`.trim();
  title.font = { bold: true, size: 20 };
  title.alignment = center;
  for (let c = 5; c <= lastCol - 5; c++) { ws.getCell(2, c).fill = fill('92D050'); ws.getCell(2, c).border = border; }
  ws.mergeCells(2, lastCol - 3, 2, lastCol);
  const dc = ws.getCell(2, lastCol - 3);
  dc.value = dateText(when);
  dc.font = { bold: true, underline: true, size: 14 };
  dc.alignment = center;

  const placeBlock = (r0, c0, blk) => {
    ws.mergeCells(r0, c0, r0, c0 + W - 1);
    const h = ws.getCell(r0, c0);
    h.value = blk.title;
    h.font = { bold: true, size: 12 };
    for (let c = c0; c < c0 + W; c++) {
      const cell = ws.getCell(r0, c);
      cell.fill = fill(blk.color); cell.border = border; cell.alignment = center;
    }
    const heads = ['שעות', 'שם מלא', blk.spare ? 'תפקיד / מחלקה' : 'תפקיד', 'מ.א'];
    heads.forEach((t, k) => {
      const cell = ws.getCell(r0 + 1, c0 + k);
      cell.value = t; cell.font = { bold: true };
      cell.fill = fill(blk.color); cell.border = border; cell.alignment = center;
    });
    blk.rows.forEach((row, j) => {
      const r = r0 + 2 + j;
      const first = j === 0 || blk.rows[j - 1].shift !== row.shift;
      [first ? row.time : '', row.name, row.role, row.id].forEach((v, k) => {
        const cell = ws.getCell(r, c0 + k);
        cell.value = v;
        cell.border = border;
        cell.alignment = center;
        if (k === 0) { cell.font = { bold: true }; cell.alignment = { ...center, wrapText: true }; return; }
        if (row.missing) { cell.fill = fill('FFC7CE'); cell.font = { color: { argb: 'FFC00000' }, bold: k === 1 }; }
        else if (row.wrong) { cell.fill = fill('FFEB84'); if (k === 2) cell.font = { bold: true }; }
      });
    });
    // merge the hours cell over each shift's rows
    let j = 0;
    while (j < blk.rows.length) {
      let e = j;
      while (e + 1 < blk.rows.length && blk.rows[e + 1].shift === blk.rows[j].shift) e++;
      if (e > j) ws.mergeCells(r0 + 2 + j, c0, r0 + 2 + e, c0);
      j = e + 1;
    }
    return blk.rows.length + 2;
  };

  const blocks = exportBlocks();
  let r = 4;
  for (let i = 0; i < blocks.length; i += PER_ROW) {
    let tallest = 0;
    blocks.slice(i, i + PER_ROW).forEach((blk, k) => {
      tallest = Math.max(tallest, placeBlock(r, k * (W + GAP) + 1, blk));
    });
    r += tallest + 2;
  }

  ws.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 };

  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const safe = s => String(s || '').replace(/[\\/:*?"<>|]/g, '').trim();
  const d = when;
  const fname = `שבצק${state.kav.kavName ? '_' + safe(state.kav.kavName) : ''}_${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.xlsx`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = fname;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  toast('קובץ האקסל ירד – נמצא בתיקיית ההורדות');
}

/* ---------- start ---------- */
load();
render();

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => { /* offline support unavailable */ });
  });
}
