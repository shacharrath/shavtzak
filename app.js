'use strict';

/* ==========================================================
   שבצ"ק – data model
   ========================================================== */

const STORAGE_KEY = 'shavtzak-data-v1';
const TAB_KEY = 'shavtzak-tab';
const DEFAULT_ID = '0000000';

const ROLES = ['מפקד מחלקה', 'סמל', 'מפקד כיתה', 'לוחם', 'נגביסט', 'קלע', 'מטוליסט', 'טילן', 'פגיון', 'חובש'];
const COMMANDERS = ['מפקד מחלקה', 'סמל', 'מפקד כיתה'];
// roles that may automatically fill a לוחם spot (marked red)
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

class Mesima {
  constructor({ uid, missionName = '', schika = 0, roles = null, anyCount = null, count = 1, mahlakaUid = null } = {}) {
    this.uid = uid || makeUid();
    this.missionName = String(missionName);
    this.schika = toInt(schika, 0);
    // role requirements: [{ role, count }]
    const seen = new Set();
    this.roles = (Array.isArray(roles) ? roles : [])
      .filter(r => r && ROLES.includes(r.role) && !seen.has(r.role) && (seen.add(r.role), true))
      .map(r => ({ role: r.role, count: toInt(r.count, 1, 1) }));
    // older saves only had "count" -> becomes the "any role" count
    this.anyCount = anyCount != null ? toInt(anyCount, 0) : (this.roles.length ? 0 : toInt(count, 1, 0));
    this.mahlakaUid = mahlakaUid || null;
    this.places = [];   // [{ role, solider|null }] – one per required spot (+ extras)
    this.clear();
  }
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
  // auto-mirrored from the places
  get soliders() { return this.places.filter(p => p.solider).map(p => p.solider); }
  get soliderName() { return this.soliders.map(s => s.name); }
  get soliderId() { return this.soliders.map(s => s.id); }

  clear() { this.places = this.required.map(r => ({ role: r, solider: null })); }
  // rebuild spots after requirements change, keeping placed soldiers where possible
  syncPlaces() {
    const old = this.places.filter(p => p.solider);
    const next = this.required.map(r => ({ role: r, solider: null }));
    next.forEach(p => {
      const i = old.findIndex(o => o.role === p.role);
      if (i >= 0) { p.solider = old[i].solider; old.splice(i, 1); }
    });
    old.forEach(o => next.push({ role: o.role, solider: o.solider }));   // extras beyond requirement
    this.places = next;
  }
  // drop empty extra spots
  prune() {
    const req = this.required.length;
    this.places = this.places.filter((p, i) => i < req || p.solider);
  }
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
function isMismatch(place) {
  const s = place.solider;
  if (!s) return false;
  return place.role ? s.role !== place.role : isCommander(s.role);
}

/* ---------- persistence ---------- */
function save() {
  const data = {
    version: 2,
    kav: {
      kavName: state.kav.kavName,
      mesimot: state.kav.mesimot.map(m => ({
        uid: m.uid, missionName: m.missionName, schika: m.schika,
        roles: m.roles, anyCount: m.anyCount,
        mahlakaUid: m.mahlakaUid,
        places: m.places.map(p => ({ role: p.role, soliderUid: p.solider ? p.solider.uid : null })),
        soliderName: m.soliderName, soliderId: m.soliderId
      }))
    },
    mahlakot: state.mahlakot.map(m => ({
      uid: m.uid, mahlakaName: m.mahlakaName, debug: m.debug,
      soliders: m.soliders.map(s => ({ uid: s.uid, name: s.name, id: s.id, mahlaka: s.mahlaka, schika: s.schika, role: s.role }))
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
    const rawPlaces = Array.isArray(raw.places) ? raw.places
      : (raw.soliderUids || []).map(u => ({ role: ANY_ROLE, soliderUid: u }));   // v1 saves
    m.places = rawPlaces.map(p => {
      let s = byUid.get(p.soliderUid) || null;
      if (s && used.has(s.uid)) s = null;
      if (s) used.add(s.uid);
      return { role: ROLES.includes(p.role) ? p.role : ANY_ROLE, solider: s };
    });
    m.syncPlaces();
    m.prune();
    return m;
  });
  state.kav = new Kav({ kavName: (data.kav && data.kav.kavName) || '', mesimot });
  state.approvedAt = data.approvedAt || null;
}

/* ==========================================================
   Algorithm
   Mesimot are handled from the lowest mesima-schika upward, and every spot
   takes the free soldier of the chosen mahlaka with the HIGHEST schika.
   1. exact role spots (all mesimot)       – commanders only go here
   2. empty לוחם spots ← חובש/נגביסט/קלע/מטוליסט/טילן/פגיון (red)
   3. "any role" spots ← any non-commander
   Remaining empty spots → popup asking for a substitute role.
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
      const mah = findMahlaka(me.mahlakaUid);
      if (!mah) continue;
      me.places.forEach(p => {
        if (!p.solider && slotPred(p.role)) p.solider = take(mah, s => solPred(s, p.role));
      });
    }
  };
  phase(r => r !== ANY_ROLE, (s, r) => s.role === r);
  phase(r => r === 'לוחם', s => LOCHEM_FILL.includes(s.role));
  phase(r => r === ANY_ROLE, s => !isCommander(s.role));

  state.approvedAt = null;
  save();
  render();

  const noMahlaka = mesimot.filter(m => !findMahlaka(m.mahlakaUid) && m.count > 0).length;
  const missing = [];
  mesimot.forEach(me => {
    if (!findMahlaka(me.mahlakaUid)) return;
    me.places.forEach((p, i) => { if (!p.solider) missing.push({ me, i }); });
  });
  if (missing.length) openSubstituteModal(missing);
  else if (noMahlaka) toast(`${noMahlaka} משימות בלי מחלקה – בחר מחלקה ולחץ שוב "שבץ"`);
  else toast('השיבוץ הושלם');
}

// roles offered as a substitute for an empty spot
function substituteRoles(me, slotRole) {
  const mah = findMahlaka(me.mahlakaUid);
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

function openSubstituteModal(missing) {
  const rows = missing.map(({ me, i }) => {
    const slotRole = me.places[i].role;
    const opts = substituteRoles(me, slotRole);
    return `
    <div class="mrow" data-mesima="${me.uid}" data-place="${i}">
      <div><strong>${esc(me.missionName || '(ללא שם)')}</strong> · חסר <span class="slot">${esc(slotLabel(slotRole))}</span></div>
      ${opts.length ? `<select data-sub aria-label="תפקיד חלופי">
        <option value="">השאר ריק</option>
        ${opts.map(o => `<option value="${esc(o.role)}">${esc(o.role)} (${o.n} פנויים)</option>`).join('')}
      </select>` : '<span class="muted">אין חיילים פנויים מתאימים במחלקה</span>'}
    </div>`;
  }).join('');
  openModal(`
    <h2>חסרים חיילים בתפקידים</h2>
    <p class="muted">בחר תפקיד חלופי לכל מקום חסר, או השאר ריק. חייל שלא בתפקידו יסומן באדום.</p>
    <div class="mlist">${rows}</div>
    <div class="btns">
      <button type="button" class="primary" data-action="subApply">אישור</button>
      <button type="button" data-action="closeModal">השאר הכל ריק</button>
    </div>`);
}

function applySubstitutes() {
  let skipped = 0, placed = 0;
  document.querySelectorAll('#modal .mrow').forEach(row => {
    const sel = row.querySelector('select[data-sub]');
    if (!sel || !sel.value) return;
    const me = findMesima(row.dataset.mesima);
    const p = me && me.places[Number(row.dataset.place)];
    const mah = me && findMahlaka(me.mahlakaUid);
    if (!p || p.solider || !mah) return;
    const used = assignedSet();
    const s = mah.soliders.filter(x => !used.has(x.uid) && x.role === sel.value).sort(bySchikaDesc)[0];
    if (s) { p.solider = s; placed++; } else skipped++;
  });
  closeModal();
  save();
  render();
  if (skipped) toast(`${placed} שובצו, ${skipped} לא שובצו – אין מספיק חיילים פנויים בתפקיד שנבחר`);
  else if (placed) toast(`שובצו ${placed} חיילים חלופיים`);
}

function approve() {
  const mesimot = state.kav.mesimot;
  const assigned = mesimot.reduce((n, m) => n + m.soliders.length, 0);
  if (!assigned) { toast('אין חיילים משובצים'); return; }
  const partial = mesimot.filter(m => m.places.some((p, i) => i < m.count && !p.solider)).length;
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

const roleOptions = selected =>
  ROLES.map(r => `<option value="${esc(r)}"${r === selected ? ' selected' : ''}>${esc(r)}</option>`).join('');

/* ---------- page 1: kav & mesimot ---------- */
function totalText(m) { return `סה"כ ${m.count} חיילים`; }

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
        <div class="rhead"><span>תפקידים במשימה</span><span class="total badge">${totalText(m)}</span></div>
        ${roleRows}
        ${avail.length ? `
        <div class="rrow add">
          <select data-role-pick aria-label="בחר תפקיד">${avail.map(r => `<option value="${esc(r)}">${esc(r)}</option>`).join('')}</select>
          <input type="number" inputmode="numeric" min="1" value="1" class="num" data-role-count aria-label="כמות">
          <button type="button" class="icon primary" data-action="addRole" aria-label="הוסף תפקיד">+</button>
        </div>` : ''}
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
      <p class="hint">אחרי ההוספה אפשר להגדיר כמה חיילים מכל תפקיד נדרשים במשימה.</p>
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

// free soldiers of the mesima's mahlaka, best fit for the spot first
function freeOptionsHtml(mah, slotRole, used) {
  if (!mah) return '';
  const fits = s => (slotRole ? s.role === slotRole : !isCommander(s.role)) ? 1 : 0;
  return mah.soliders.filter(s => !used.has(s.uid))
    .sort((a, b) => (fits(b) - fits(a)) || (b.schika - a.schika))
    .map(s => `<option value="${s.uid}">${esc(s.name || '(ללא שם)')} · ${esc(s.role)} · ש׳ ${s.schika}</option>`).join('');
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
  const freeCount = mah => mah.soliders.filter(s => !used.has(s.uid)).length;

  const cards = k.mesimot.map(me => {
    const mah = findMahlaka(me.mahlakaUid);
    const req = me.count;
    const opts = state.mahlakot.map(m =>
      `<option value="${m.uid}"${m.uid === me.mahlakaUid ? ' selected' : ''}>${esc(m.mahlakaName)} (${freeCount(m)} פנויים)</option>`).join('');

    const list = me.places.map((p, i) => {
      const s = p.solider;
      const extra = i >= req;
      const label = `<span class="slot${extra ? ' extra' : ''}">${extra ? 'מעבר לנדרש' : esc(slotLabel(p.role))}</span>`;
      const choices = approved || !mah ? '' : freeOptionsHtml(mah, extra ? s && s.role : p.role, used);
      if (s) {
        return `
        <li data-place="${i}" class="${isMismatch(p) && !extra ? 'mismatch' : ''}">
          <div class="who">${label}<span class="nm">${esc(s.name || '(ללא שם)')}</span><span class="meta">${esc(s.role)} · ${esc(s.id)} · שחיקה ${s.schika}</span></div>
          ${approved ? '' : `
          <select data-action="replace" aria-label="החלף חייל"${choices ? '' : ' disabled'}><option value="">החלף…</option>${choices}</select>
          <button type="button" class="icon danger" data-action="removeFromMesima" aria-label="הוצא מהמשימה">✕</button>`}
        </li>`;
      }
      return `
        <li data-place="${i}" class="empty-slot">
          <div class="who">${label}<span class="nm missing">חסר</span></div>
          ${approved || !mah ? '' : `<select data-action="fillPlace" aria-label="שבץ חייל"${choices ? '' : ' disabled'}><option value="">${choices ? '+ שבץ חייל' : 'אין פנויים'}</option>${choices}</select>`}
        </li>`;
    }).join('');

    const empty = me.places.filter((p, i) => i < req && !p.solider).length;
    const mismatches = me.places.filter((p, i) => i < req && isMismatch(p)).length;
    const extras = me.places.length - req;
    const warns = [];
    if (!req) warns.push('לא הוגדרו חיילים למשימה – הגדר תפקידים בעמוד "קו ומשימות".');
    else if (!mah) warns.push('בחר מחלקה למשימה זו.');
    else if (empty && !approved) warns.push(`חסרים ${empty} חיילים – לחץ "שבץ אוטומטית", בחר מחלקה אחרת או שבץ ידנית.`);
    else if (empty) warns.push(`חסרים ${empty} חיילים.`);
    if (mismatches) warns.push(`${mismatches} חיילים לא בתפקידם (מסומנים באדום).`);
    if (extras > 0) warns.push(`שובצו ${extras} חיילים מעבר לנדרש.`);

    return `
    <section class="card mesima${empty || !mah ? ' short' : ''}" data-mesima="${me.uid}">
      <div class="mhead">
        <h3>${esc(me.missionName || '(ללא שם)')}</h3>
        <span class="badge">שחיקה ${me.schika}</span>
        <span class="badge ${empty ? 'bad' : 'good'}">${req - empty}/${req}</span>
      </div>
      <label>מחלקה<select data-action="pickMahlaka"${approved ? ' disabled' : ''}><option value="">— בחר מחלקה —</option>${opts}</select></label>
      ${warns.map(w => `<div class="warn small">${w}</div>`).join('')}
      ${list ? `<ul class="slist">${list}</ul>` : ''}
    </section>`;
  }).join('');

  const spares = allSoliders().filter(s => !used.has(s.uid))
    .sort((a, b) => a.mahlaka.localeCompare(b.mahlaka, 'he') || byRoleOrder(a.role, b.role) || a.name.localeCompare(b.name, 'he'));
  const sparesHtml = `
  <section class="card">
    <h2>חיילים פנויים <span class="count">${spares.length}</span></h2>
    ${spares.length ? `<table>
      <thead><tr><th>שם</th><th>תפקיד</th><th>מחלקה</th><th>שחיקה</th></tr></thead>
      <tbody>${spares.map(s => `<tr><td>${esc(s.name || '(ללא שם)')}</td><td>${esc(s.role)}</td><td>${esc(s.mahlaka)}</td><td>${s.schika}</td></tr>`).join('')}</tbody>
    </table>` : '<p class="empty">כל החיילים משובצים.</p>'}
  </section>`;

  return `
  <section class="card">
    ${approved ? `<div class="ok-banner">✓ השבצ"ק אושר ב-${esc(formatDate(state.approvedAt))} והשחיקה עודכנה. לשבצ"ק של יום חדש לחץ "שבץ מחדש".</div>` : ''}
    <div class="btns">
      <button type="button" class="primary" data-action="distribute">${approved ? 'שבץ מחדש (יום חדש)' : 'שבץ אוטומטית'}</button>
      <button type="button" data-action="clearAll">נקה שיבוץ</button>
      <button type="button" class="ok" data-action="approve"${approved ? ' disabled' : ''}>אשר שבצ"ק</button>
      <button type="button" data-action="exportExcel">ייצוא לאקסל</button>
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
  const pl = el.closest('[data-place]');
  const rl = el.closest('[data-role]');
  return {
    mesima: meEl ? findMesima(meEl.dataset.mesima) : null,
    mahlaka: mahEl ? findMahlaka(mahEl.dataset.mahlaka) : null,
    solider: sEl ? findSolider(sEl.dataset.solider) : null,
    index: pl ? Number(pl.dataset.place) : -1,
    role: rl ? rl.dataset.role : null
  };
}

function removeSoliderEverywhere(s) {
  state.mahlakot.forEach(m => { m.soliders = m.soliders.filter(x => x !== s); });
  state.kav.mesimot.forEach(m => {
    m.places.forEach(p => { if (p.solider === s) p.solider = null; });
    m.prune();
  });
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
      toast('המשימה נוספה – הגדר את התפקידים הנדרשים');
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
    case 'delMahlaka':
      if (!c.mahlaka) return;
      if (!confirm(`למחוק את המחלקה "${c.mahlaka.mahlakaName}" ואת כל ${c.mahlaka.soliders.length} החיילים שבה?`)) return;
      state.mahlakot = state.mahlakot.filter(m => m !== c.mahlaka);
      state.kav.mesimot.forEach(m => {
        if (m.mahlakaUid === c.mahlaka.uid) m.mahlakaUid = null;
        m.places.forEach(p => { if (p.solider && c.mahlaka.soliders.includes(p.solider)) p.solider = null; });
        m.prune();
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
      if (c.index >= c.mesima.count) c.mesima.places.splice(c.index, 1);
      else c.mesima.places[c.index].solider = null;
      break;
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
    case 'subApply':
      applySubstitutes();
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
  if (t.matches('[data-edit]')) { onEdit(t); return; }
  if (!t.matches('select[data-action]')) return;
  const c = ctx(t);
  if (!c.mesima) return;
  switch (t.dataset.action) {
    case 'pickMahlaka':
      c.mesima.mahlakaUid = t.value || null;
      c.mesima.clear();
      break;
    case 'fillPlace':
    case 'replace': {
      const s = findSolider(t.value);
      const p = c.mesima.places[c.index];
      if (s && p && !assignedSet().has(s.uid)) p.solider = s;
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
    m.places.forEach(p => { if (p.solider && gone.has(p.solider)) p.solider = null; });
    m.prune();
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
      rows: me.places.map(p => p.solider
        ? { name: p.solider.name, role: p.solider.role, id: p.solider.id, mismatch: isMismatch(p) }
        : { name: 'חסר', role: slotLabel(p.role), id: '', missing: true })
    };
  });
  const used = assignedSet();
  const spares = allSoliders().filter(s => !used.has(s.uid))
    .sort((a, b) => a.mahlaka.localeCompare(b.mahlaka, 'he') || byRoleOrder(a.role, b.role));
  if (spares.length) {
    blocks.push({
      title: 'פנויים', color: 'D9D9D9', spare: true,
      rows: spares.map(s => ({ name: s.name, role: s.role, id: s.id, mahlaka: s.mahlaka }))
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
  const PER_ROW = 4, W = 3, GAP = 1;
  const lastCol = PER_ROW * (W + GAP) - GAP;
  for (let b = 0; b < PER_ROW; b++) {
    const c = b * (W + GAP) + 1;
    ws.getColumn(c).width = 18;
    ws.getColumn(c + 1).width = 12;
    ws.getColumn(c + 2).width = 12;
    if (b < PER_ROW - 1) ws.getColumn(c + 3).width = 3;
  }
  const thin = { style: 'thin', color: { argb: 'FF000000' } };
  const border = { top: thin, left: thin, bottom: thin, right: thin };
  const fill = hex => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + hex } });
  const center = { horizontal: 'center', vertical: 'middle' };

  // header: title in the middle, date on the left
  const when = state.approvedAt ? new Date(state.approvedAt) : new Date();
  ws.getRow(2).height = 30;
  ws.mergeCells(2, 4, 2, lastCol - 4);
  const title = ws.getCell(2, 4);
  title.value = `שבצ"ק ${state.kav.kavName || ''}`.trim();
  title.font = { bold: true, size: 20 };
  title.alignment = center;
  for (let c = 4; c <= lastCol - 4; c++) { ws.getCell(2, c).fill = fill('92D050'); ws.getCell(2, c).border = border; }
  ws.mergeCells(2, lastCol - 2, 2, lastCol);
  const dc = ws.getCell(2, lastCol - 2);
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
    const heads = ['שם מלא', blk.spare ? 'תפקיד / מחלקה' : 'תפקיד', 'מ.א'];
    heads.forEach((t, k) => {
      const cell = ws.getCell(r0 + 1, c0 + k);
      cell.value = t; cell.font = { bold: true };
      cell.fill = fill(blk.color); cell.border = border; cell.alignment = center;
    });
    blk.rows.forEach((row, j) => {
      const vals = [row.name, blk.spare ? `${row.role} · ${row.mahlaka}` : row.role, row.id];
      vals.forEach((v, k) => {
        const cell = ws.getCell(r0 + 2 + j, c0 + k);
        cell.value = v;
        cell.border = border;
        cell.alignment = center;
        if (row.missing) cell.font = { color: { argb: 'FFC00000' }, italic: true };
        if (row.mismatch && k === 1) { cell.fill = fill('FFC7CE'); cell.font = { color: { argb: 'FF9C0006' }, bold: true }; }
      });
    });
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
