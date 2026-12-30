/* MOMO BUS — Hisab Kitab (partner only)
   Sale, kharcha, galla aur Sanjay/Ismail ka hisaab.
   Login once: Firebase Auth LOCAL persistence keeps the partner
   signed in on that phone until they tap Logout. */
(() => {
'use strict';

/* ================= Pure helpers (also unit-tested with node) ================= */

const SUPER_ADMINS = ['sanjaylohchab2749@gmail.com', 'sanjaylohchab@gmail.com', 'lohchabsanjay@gmail.com'];

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function money(n) {
  const v = Math.round(Number(n) || 0);
  return (v < 0 ? '-₹' : '₹') + Math.abs(v).toLocaleString('en-IN');
}
function normalizeMobile(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : '';
}
function loginIdToEmail(raw) {
  const value = String(raw || '').trim().toLowerCase();
  const mobile = normalizeMobile(value);
  if (mobile) return mobile + '@momosbus.local';
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? value : '';
}
function todayIST(now) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(now || new Date());
  const get = t => parts.find(p => p.type === t).value;
  return get('year') + '-' + get('month') + '-' + get('day');
}
function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const d = new Date(value + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === value;
}

/* Galla logic:
   - sale adds to the galla
   - expense paidBy Galla subtracts from the galla
   - expense paidBy Sanjay/Ismail = personal investment (galla untouched)
   - expense paidBy Purana = old setup, setup total only until edited */
function computeSummary(entries, today) {
  const s = {
    galla: 0, todaySale: 0, todayExpense: 0, totalSale: 0,
    totalExpense: 0, setupExpense: 0, dailyExpense: 0,
    sanjay: 0, ismail: 0, purana: 0
  };
  (entries || []).forEach(e => {
    const amount = Number(e.amount) || 0;
    if (e.type === 'sale') {
      s.galla += amount;
      s.totalSale += amount;
      if (e.date === today) s.todaySale += amount;
    } else if (e.type === 'expense') {
      s.totalExpense += amount;
      if (e.category === 'setup') s.setupExpense += amount;
      else s.dailyExpense += amount;
      if (e.date === today) s.todayExpense += amount;
      if (e.paidBy === 'Galla') s.galla -= amount;
      else if (e.paidBy === 'Sanjay') s.sanjay += amount;
      else if (e.paidBy === 'Ismail') s.ismail += amount;
      else if (e.paidBy === 'Purana') s.purana += amount;
    }
  });
  return s;
}

/* Purana hisaab from Sanjay's Google Sheet (imported exactly once).
   Setup items are paidBy Purana until he edits them to Sanjay/Ismail.
   Day 1 (cart opened 2026-12-29): sale 860, saman 650 from galla,
   so galla = 210 and total kharcha incl. setup = 19823. */
const SEED_ENTRIES = [
  { title: 'Water', amount: 450, date: '2026-12-05', type: 'expense', category: 'setup', paidBy: 'Purana' },
  { title: 'Transport', amount: 900, date: '2026-12-05', type: 'expense', category: 'setup', paidBy: 'Purana' },
  { title: 'V Mart', amount: 1100, date: '2026-12-05', type: 'expense', category: 'setup', paidBy: 'Purana' },
  { title: 'Onion cutter', amount: 500, date: '2026-12-05', type: 'expense', category: 'setup', paidBy: 'Purana' },
  { title: 'V Mart + Vipin', amount: 2784, date: '2026-12-11', type: 'expense', category: 'setup', paidBy: 'Purana' },
  { title: 'Cylinder', amount: 5600, date: '2026-12-13', type: 'expense', category: 'setup', paidBy: 'Purana' },
  { title: 'Neon light', amount: 389, date: '2026-12-18', type: 'expense', category: 'setup', paidBy: 'Purana' },
  { title: 'Disposable item', amount: 1105, date: '2026-12-19', type: 'expense', category: 'setup', paidBy: 'Purana' },
  { title: 'Singhal disposable', amount: 1235, date: '2026-12-20', type: 'expense', category: 'setup', paidBy: 'Purana' },
  { title: 'Menu', amount: 200, date: '2026-12-21', type: 'expense', category: 'setup', paidBy: 'Purana' },
  { title: 'Chula', amount: 1450, date: '2026-12-23', type: 'expense', category: 'setup', paidBy: 'Purana' },
  { title: 'Cart welding', amount: 1700, date: '2026-12-23', type: 'expense', category: 'setup', paidBy: 'Purana' },
  { title: 'Tala', amount: 210, date: '2026-12-25', type: 'expense', category: 'setup', paidBy: 'Purana' },
  { title: 'Bike toachen', amount: 800, date: '2026-12-27', type: 'expense', category: 'setup', paidBy: 'Purana' },
  { title: 'Egg, B, B, R, C, V', amount: 750, date: '2026-12-28', type: 'expense', category: 'setup', paidBy: 'Purana' },
  { title: 'Day 1 sale', amount: 860, date: '2026-12-29', type: 'sale', category: 'daily', paidBy: 'Galla' },
  { title: 'Manish D1 (saman)', amount: 650, date: '2026-12-29', type: 'expense', category: 'daily', paidBy: 'Galla' }
];

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { SUPER_ADMINS, esc, money, normalizeMobile, loginIdToEmail,
    todayIST, isValidDate, computeSummary, SEED_ENTRIES };
}
if (typeof document === 'undefined') return;

/* ================= App ================= */

const $ = sel => document.querySelector(sel);
const $$ = sel => Array.from(document.querySelectorAll(sel));
const TITLE_CHIPS = ['Saman', 'Sabzi', 'Egg', 'Gas/Cylinder', 'Disposable',
  'Transport', 'Paneer', 'Maida', 'Tel', 'Day sale', 'Other'];

let db = null, auth = null, currentUser = null;
let entries = [];
let formType = 'sale';        // 'sale' | 'expense'
let formPaidBy = 'Galla';     // expense only
let formCategory = 'daily';   // 'daily' | 'setup'
let editingId = null;

function initFirebase() {
  if (typeof firebase === 'undefined' || !window.MOMO_FIREBASE_CONFIG) return false;
  if (!firebase.apps.length) firebase.initializeApp(window.MOMO_FIREBASE_CONFIG);
  db = firebase.firestore();
  auth = firebase.auth();
  return true;
}
function serverTime() { return firebase.firestore.FieldValue.serverTimestamp(); }

function friendlyAuthError(err) {
  const code = err && err.code ? err.code : '';
  if (code.includes('wrong-password') || code.includes('invalid-credential') ||
      code.includes('invalid-login-credentials')) return 'Password galat hai. Phir se check karo.';
  if (code.includes('user-not-found')) return 'Ye account bana hi nahi hai. Main partner se Firebase me banwao.';
  if (code.includes('invalid-email')) return 'Sahi email ya 10-digit mobile number likho.';
  if (code.includes('too-many-requests')) return 'Bahut baar try ho gaya. Kuch minute ruko.';
  if (code.includes('network')) return 'Internet nahi chal raha. Check karke phir try karo.';
  return 'Login nahi hua. Phir se try karo.';
}

async function checkPartnerAccess(user) {
  const email = String(user.email || '').toLowerCase();
  if (SUPER_ADMINS.includes(email)) return true;
  try {
    const doc = await db.collection('partners').doc(email).get();
    return doc.exists && doc.data().active !== false;
  } catch (err) {
    console.warn('Partner check failed', err);
    return false;
  }
}

async function handleLogin(event) {
  event.preventDefault();
  const form = event.target;
  const message = $('#loginMessage');
  const button = $('#loginBtn');
  const email = loginIdToEmail(form.loginId.value);
  const password = form.password.value;
  message.className = 'form-msg error';
  message.textContent = '';
  if (!email) { message.textContent = 'Sahi email ya 10-digit mobile number likho.'; return; }
  if (!password) { message.textContent = 'Password likho.'; return; }
  if (!auth) { message.textContent = 'Login abhi connected nahi hai.'; return; }
  button.disabled = true;
  button.textContent = 'Login ho raha hai…';
  try {
    // Login once, stay logged in on this phone.
    await auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL);
    await auth.signInWithEmailAndPassword(email, password);
    // onAuthStateChanged partner check karke hisab khol dega.
  } catch (err) {
    message.textContent = friendlyAuthError(err);
  }
  button.disabled = false;
  button.textContent = 'Login karo';
}

function showHisab(show) {
  $('#loginSection').classList.toggle('hidden', show);
  $('#hisabSection').classList.toggle('hidden', !show);
  if (show && currentUser) {
    $('#userLabel').textContent = 'Login: ' + currentUser.email;
  }
}

function initAuth() {
  if (!auth) {
    $('#loginMessage').className = 'form-msg error';
    $('#loginMessage').textContent = 'Login abhi connected nahi hai.';
    return;
  }
  auth.onAuthStateChanged(async user => {
    currentUser = user;
    if (!user) { entries = []; showHisab(false); return; }
    const isPartner = await checkPartnerAccess(user);
    if (!isPartner) {
      $('#loginMessage').className = 'form-msg error';
      $('#loginMessage').textContent =
        'Ye account partner approved nahi hai. Main partner se Partners tab me add karwao, phir login karo.';
      showHisab(false);
      auth.signOut().catch(() => {}); // fail closed
      return;
    }
    $('#loginMessage').textContent = '';
    showHisab(true); // already signed in -> hisab seedha khul jata hai
    loadEntries();
  });
}

/* ================= Entries ================= */

async function loadEntries() {
  const box = $('#entriesBox');
  try {
    const snapshot = await db.collection('hisabEntries')
      .orderBy('date', 'desc').limit(1000).get();
    entries = snapshot.docs.map(doc => Object.assign({ id: doc.id }, doc.data()));
    renderAll();
  } catch (err) {
    console.warn('Hisab load failed', err);
    box.innerHTML = '<p class="form-msg error">Hisaab load nahi hua. ' +
      'Pehle nayi Firestore rules publish karo, phir page refresh karo.</p>';
  }
}

function renderAll() {
  renderSummary();
  renderMonthFilter();
  renderEntries();
  const hasSeed = entries.some(e => e.seedKey);
  $('#seedBox').classList.toggle('hidden', hasSeed);
}

function renderSummary() {
  const s = computeSummary(entries, todayIST());
  $('#gallaAmount').textContent = money(s.galla);
  const cards = [
    ['sale', 'Aaj ki sale', s.todaySale],
    ['expense', 'Aaj ka kharcha', s.todayExpense],
    ['sale', 'Kul sale', s.totalSale],
    ['expense', 'Kul kharcha', s.totalExpense],
    ['', 'Sanjay ne lagaya', s.sanjay],
    ['', 'Ismail ne lagaya', s.ismail],
    ['expense', 'Setup kharcha', s.setupExpense],
    ['', 'Purana (assign karna baki)', s.purana]
  ];
  $('#summaryGrid').innerHTML = cards.map(c =>
    '<div class="summary-card ' + c[0] + '"><span>' + esc(c[1]) + '</span>' +
    '<b>' + esc(money(c[2])) + '</b></div>').join('');
}

function renderMonthFilter() {
  const select = $('#monthFilter');
  const current = select.value;
  const months = Array.from(new Set(entries.map(e => String(e.date || '').slice(0, 7))))
    .filter(m => /^\d{4}-\d{2}$/.test(m)).sort().reverse();
  select.innerHTML = '<option value="">Saare mahine</option>' + months.map(m => {
    const label = new Date(m + '-15T00:00:00Z')
      .toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    return '<option value="' + esc(m) + '">' + esc(label) + '</option>';
  }).join('');
  select.value = months.includes(current) ? current : '';
}

function prettyDate(dateStr) {
  const d = new Date(dateStr + 'T00:00:00Z');
  if (isNaN(d)) return dateStr;
  return d.toLocaleDateString('en-IN',
    { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function renderEntries() {
  const box = $('#entriesBox');
  const month = $('#monthFilter').value;
  const query = $('#searchInput').value.trim().toLowerCase();
  const shown = entries.filter(e =>
    (!month || String(e.date || '').startsWith(month)) &&
    (!query || String(e.title || '').toLowerCase().includes(query)));
  if (!shown.length) {
    box.innerHTML = '<p class="muted">Koi entry nahi mili. Upar se pehli entry add karo.</p>';
    return;
  }
  const byDay = new Map();
  shown.forEach(e => {
    if (!byDay.has(e.date)) byDay.set(e.date, []);
    byDay.get(e.date).push(e);
  });
  box.innerHTML = Array.from(byDay.entries()).map(([date, dayEntries]) => {
    const daySale = dayEntries.filter(e => e.type === 'sale')
      .reduce((t, e) => t + (Number(e.amount) || 0), 0);
    const dayExpense = dayEntries.filter(e => e.type === 'expense')
      .reduce((t, e) => t + (Number(e.amount) || 0), 0);
    const rows = dayEntries.map(e => {
      const meta = e.type === 'sale' ? 'Sale'
        : 'Kharcha • ' + (e.paidBy === 'Galla' ? 'Galle se'
          : e.paidBy === 'Purana' ? 'Purana hisaab' : e.paidBy + ' ne diya') +
          (e.category === 'setup' ? ' • Setup' : '');
      return '<div class="entry ' + esc(e.type) + '">' +
        '<span class="dot">' + (e.type === 'sale' ? '+' : '−') + '</span>' +
        '<span class="entry-main"><b>' + esc(e.title) + '</b>' +
        '<small>' + esc(meta) + (e.note ? ' • ' + esc(e.note) : '') + '</small></span>' +
        '<span class="entry-amount">' + (e.type === 'sale' ? '+' : '−') +
          esc(money(e.amount)) + '</span>' +
        '<span class="entry-actions">' +
          '<button type="button" class="icon-btn" data-edit="' + esc(e.id) + '">Badlo</button>' +
          '<button type="button" class="icon-btn" data-delete="' + esc(e.id) + '">Hatao</button>' +
        '</span></div>';
    }).join('');
    return '<div class="day-head"><b>' + esc(prettyDate(date)) + '</b>' +
      '<span>Sale ' + esc(money(daySale)) + ' • Kharcha ' + esc(money(dayExpense)) + '</span></div>' + rows;
  }).join('');
  $$('#entriesBox [data-edit]').forEach(btn =>
    btn.onclick = () => startEdit(btn.dataset.edit));
  $$('#entriesBox [data-delete]').forEach(btn =>
    btn.onclick = () => deleteEntry(btn.dataset.delete));
}

/* ================= Entry form ================= */

function renderPaidByChips(includePurana) {
  const people = includePurana
    ? ['Sanjay', 'Ismail', 'Galla', 'Purana']
    : ['Sanjay', 'Ismail', 'Galla'];
  $('#paidByChips').innerHTML = people.map(p =>
    '<button type="button" class="chip' + (formPaidBy === p ? ' selected' : '') +
    '" data-paidby="' + esc(p) + '">' +
    esc(p === 'Galla' ? 'Galle se' : p === 'Purana' ? 'Purana hisaab' : p + ' ne diya') +
    '</button>').join('');
  $$('#paidByChips .chip').forEach(chip => chip.onclick = () => {
    formPaidBy = chip.dataset.paidby;
    renderPaidByChips(includePurana);
  });
}

function setFormType(type) {
  formType = type;
  $('#typeSale').className = 'toggle-btn' + (type === 'sale' ? ' selected-sale' : '');
  $('#typeExpense').className = 'toggle-btn' + (type === 'expense' ? ' selected-expense' : '');
  $('#paidByBox').classList.toggle('hidden', type !== 'expense');
  if (type === 'sale') $('#titleInput').placeholder = 'Jaise Day sale';
  else $('#titleInput').placeholder = 'Jaise Saman, Sabzi, Egg';
}
function setFormCategory(category) {
  formCategory = category;
  $$('#categoryChips .chip').forEach(chip =>
    chip.classList.toggle('selected', chip.dataset.category === category));
}

function resetForm() {
  editingId = null;
  $('#entryForm').reset();
  $('#dateInput').value = todayIST();
  $('#formTitle').textContent = 'Nayi entry';
  $('#saveBtn').textContent = 'Entry save karo';
  $('#cancelEditBtn').classList.add('hidden');
  setFormType('sale');
  setFormCategory('daily');
  formPaidBy = 'Galla';
  renderPaidByChips(false);
}

function startEdit(id) {
  const entry = entries.find(e => e.id === id);
  if (!entry) return;
  editingId = id;
  setFormType(entry.type === 'expense' ? 'expense' : 'sale');
  setFormCategory(entry.category === 'setup' ? 'setup' : 'daily');
  formPaidBy = entry.paidBy || 'Galla';
  renderPaidByChips(formPaidBy === 'Purana');
  $('#amountInput').value = entry.amount;
  $('#titleInput').value = entry.title || '';
  $('#dateInput').value = entry.date || todayIST();
  $('#noteInput').value = entry.note || '';
  $('#formTitle').textContent = 'Entry badlo';
  $('#saveBtn').textContent = 'Badlav save karo';
  $('#cancelEditBtn').classList.remove('hidden');
  $('#entryForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function handleSave(event) {
  event.preventDefault();
  const message = $('#entryMessage');
  const button = $('#saveBtn');
  const amount = Math.round(Number($('#amountInput').value) || 0);
  const title = $('#titleInput').value.trim();
  const date = $('#dateInput').value;
  const note = $('#noteInput').value.trim();
  message.className = 'form-msg error';
  if (!(amount > 0)) { message.textContent = 'Amount 0 se zyada likho.'; return; }
  if (!title) { message.textContent = 'Kis cheez ka hai, wo likho.'; return; }
  if (!isValidDate(date)) { message.textContent = 'Sahi date chuno.'; return; }
  const data = {
    type: formType,
    category: formType === 'sale' ? 'daily' : formCategory,
    amount,
    title: title.slice(0, 80),
    paidBy: formType === 'sale' ? 'Galla' : formPaidBy,
    date,
    note: note.slice(0, 200),
    updatedBy: String(currentUser.email || '').toLowerCase(),
    updatedAt: serverTime()
  };
  button.disabled = true;
  try {
    if (editingId) {
      const existing = entries.find(e => e.id === editingId) || {};
      data.createdBy = existing.createdBy || data.updatedBy;
      data.createdAt = existing.createdAt || serverTime();
      if (existing.seedKey) data.seedKey = existing.seedKey;
      await db.collection('hisabEntries').doc(editingId).set(data);
      message.className = 'form-msg';
      message.textContent = 'Entry badal gayi.';
    } else {
      data.createdBy = data.updatedBy;
      data.createdAt = serverTime();
      await db.collection('hisabEntries').add(data);
      message.className = 'form-msg';
      message.textContent = 'Entry save ho gayi.';
    }
    resetForm();
    loadEntries();
  } catch (err) {
    console.warn('Hisab save failed', err);
    message.textContent = 'Save nahi hua. Nayi Firestore rules publish hui hain ya nahi, check karo.';
  }
  button.disabled = false;
}

async function deleteEntry(id) {
  const entry = entries.find(e => e.id === id);
  if (!entry) return;
  const ok = window.confirm('Ye entry hata dein?\n' +
    entry.title + ' — ' + money(entry.amount) + ' (' + entry.date + ')');
  if (!ok) return;
  try {
    await db.collection('hisabEntries').doc(id).delete();
    if (editingId === id) resetForm();
    loadEntries();
  } catch (err) {
    console.warn('Hisab delete failed', err);
    window.alert('Entry hati nahi. Phir se try karo.');
  }
}

/* ================= Purana hisaab seed (exactly once) ================= */

async function importSeed() {
  const button = $('#seedBtn');
  const message = $('#seedMessage');
  button.disabled = true;
  button.textContent = 'Add ho raha hai…';
  message.className = 'form-msg error';
  try {
    const first = await db.collection('hisabEntries').doc('seed-01').get();
    if (first.exists) {
      message.textContent = 'Purana hisaab pehle hi add ho chuka hai, dobara nahi judega.';
      loadEntries();
      return;
    }
    const batch = db.batch();
    SEED_ENTRIES.forEach((entry, i) => {
      const id = 'seed-' + String(i + 1).padStart(2, '0');
      batch.set(db.collection('hisabEntries').doc(id), Object.assign({}, entry, {
        note: '',
        seedKey: id,
        createdBy: String(currentUser.email || '').toLowerCase(),
        updatedBy: String(currentUser.email || '').toLowerCase(),
        createdAt: serverTime(),
        updatedAt: serverTime()
      }));
    });
    await batch.commit();
    message.className = 'form-msg';
    message.textContent = 'Purana hisaab add ho gaya. Setup wali entries ko Badlo karke Sanjay/Ismail assign kar sakte ho.';
    loadEntries();
  } catch (err) {
    console.warn('Seed import failed', err);
    message.textContent = 'Purana hisaab add nahi hua. Nayi Firestore rules publish karke phir try karo.';
    button.disabled = false;
    button.textContent = 'Purana hisaab add karo';
  }
}

/* ================= Init ================= */

document.addEventListener('DOMContentLoaded', () => {
  initFirebase();
  $('#loginForm').onsubmit = handleLogin;
  $('#logoutBtn').onclick = () => { if (auth) auth.signOut().catch(() => {}); };
  $('#entryForm').onsubmit = handleSave;
  $('#cancelEditBtn').onclick = resetForm;
  $('#seedBtn').onclick = importSeed;
  $('#typeSale').onclick = () => setFormType('sale');
  $('#typeExpense').onclick = () => setFormType('expense');
  $$('#categoryChips .chip').forEach(chip =>
    chip.onclick = () => setFormCategory(chip.dataset.category));
  $('#titleChips').innerHTML = TITLE_CHIPS.map(t =>
    '<button type="button" class="chip" data-title="' + esc(t) + '">' + esc(t) + '</button>').join('');
  $$('#titleChips .chip').forEach(chip => chip.onclick = () => {
    $('#titleInput').value = chip.dataset.title === 'Other' ? '' : chip.dataset.title;
    $('#titleInput').focus();
  });
  $('#monthFilter').onchange = renderEntries;
  $('#searchInput').oninput = renderEntries;
  resetForm();
  initAuth();
});
})();
