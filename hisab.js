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


/* Month stats: sale, roz ka kharcha, munafa, daily average, best day. */
function monthStats(entries, month) {
  const inMonth = (entries || []).filter(e => String(e.date || '').startsWith(month));
  let sale = 0, dailyExpense = 0, setupExpense = 0;
  const saleByDay = {};
  inMonth.forEach(e => {
    const amount = Number(e.amount) || 0;
    if (e.type === 'sale') { sale += amount; saleByDay[e.date] = (saleByDay[e.date] || 0) + amount; }
    else if (e.type === 'expense') {
      if (e.category === 'setup') setupExpense += amount; else dailyExpense += amount;
    }
  });
  const saleDays = Object.keys(saleByDay).length;
  let bestDay = '', bestSale = 0;
  Object.keys(saleByDay).forEach(d => { if (saleByDay[d] > bestSale) { bestSale = saleByDay[d]; bestDay = d; } });
  return {
    sale, dailyExpense, setupExpense,
    munafa: sale - dailyExpense,
    saleDays,
    dailyAverage: saleDays ? Math.round(sale / saleDays) : 0,
    bestDay, bestSale
  };
}
/* Last 7 days sale (oldest -> today) for the bar chart. */
function last7DaysSale(entries, today) {
  const out = [];
  const base = new Date(today + 'T00:00:00Z');
  for (let i = 6; i >= 0; i--) {
    const d = new Date(base.getTime() - i * 86400000);
    const key = d.toISOString().slice(0, 10);
    const sale = (entries || []).filter(e => e.type === 'sale' && e.date === key)
      .reduce((t, e) => t + (Number(e.amount) || 0), 0);
    out.push({ date: key, sale, isToday: i === 0 });
  }
  return out;
}
/* One date ka pura hisaab: kitna aaya, kitna kharcha, kya-kya. */
function daySummary(entries, date) {
  const dayEntries = (entries || []).filter(e => e.date === date);
  const saleEntries = dayEntries.filter(e => e.type === 'sale');
  const expenseEntries = dayEntries.filter(e => e.type === 'expense');
  const sale = saleEntries.reduce((t, e) => t + (Number(e.amount) || 0), 0);
  const expense = expenseEntries.reduce((t, e) => t + (Number(e.amount) || 0), 0);
  return { date, entries: dayEntries, saleEntries, expenseEntries,
    sale, expense, net: sale - expense };
}
function shiftMonth(month, delta) {
  const parts = String(month || '').split('-').map(Number);
  const d = new Date(Date.UTC(parts[0], parts[1] - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}
function calendarDays(month) {
  const parts = String(month || '').split('-').map(Number);
  const first = new Date(Date.UTC(parts[0], parts[1] - 1, 1));
  const daysInMonth = new Date(Date.UTC(parts[0], parts[1], 0)).getUTCDate();
  const mondayOffset = (first.getUTCDay() + 6) % 7; // Mon=0 ... Sun=6
  const cells = [];
  for (let i = 0; i < mondayOffset; i++) cells.push('');
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push(month + '-' + String(day).padStart(2, '0'));
  }
  while (cells.length % 7) cells.push('');
  return cells;
}

/* Setup recovery: kul munafa (sale - roz kharcha) vs setup kharcha. */
function setupRecovery(entries) {
  let sale = 0, dailyExpense = 0, setupExpense = 0;
  (entries || []).forEach(e => {
    const amount = Number(e.amount) || 0;
    if (e.type === 'sale') sale += amount;
    else if (e.type === 'expense') {
      if (e.category === 'setup') setupExpense += amount; else dailyExpense += amount;
    }
  });
  const munafa = sale - dailyExpense;
  const pct = setupExpense > 0 ? Math.max(0, Math.min(100, Math.round(munafa / setupExpense * 100))) : 0;
  return { sale, dailyExpense, setupExpense, munafa, pct,
    remaining: Math.max(0, setupExpense - munafa) };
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
    todayIST, isValidDate, computeSummary, monthStats, daySummary, shiftMonth, calendarDays, last7DaysSale, setupRecovery, SEED_ENTRIES };
}
if (typeof document === 'undefined') return;

/* ================= App ================= */

const $ = sel => document.querySelector(sel);
const $$ = sel => Array.from(document.querySelectorAll(sel));

let db = null, auth = null, currentUser = null;
let entries = [];
let formType = 'sale';        // 'sale' | 'expense'
let editingId = null;
let selectedDate = todayIST();
let calendarMonth = selectedDate.slice(0, 7);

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
  $('#fabBtn').classList.toggle('hidden', !show);
  if (!show) closeSheet();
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
  renderCalendar();
  renderSummary();
  renderMonthFilter();
  renderEntries();
  const hasSeed = entries.some(e => e.seedKey);
  $('#seedBox').classList.toggle('hidden', hasSeed);
}

function monthLabel(month) {
  return new Date(month + '-15T00:00:00Z')
    .toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

function renderSummary() {
  const today = todayIST();
  const s = computeSummary(entries, today);
  $('#gallaAmount').textContent = money(s.galla);
  $('#todaySale').textContent = money(s.todaySale);
  $('#todayExpense').textContent = money(s.todayExpense);

  const month = calendarMonth;
  const ms = monthStats(entries, month);
  $('#monthTitle').textContent = monthLabel(month) + ' ka hisaab';
  const stats = [
    ['sale', 'Mahine ki sale', ms.sale],
    ['expense', 'Roz ka kharcha', ms.dailyExpense],
    [ms.munafa >= 0 ? 'sale' : 'expense', 'Mahine ka munafa', ms.munafa],
    ['', 'Roz ki average sale', ms.dailyAverage],
    ['sale', 'Sabse achha din' + (ms.bestDay ? ' (' + prettyDate(ms.bestDay) + ')' : ''), ms.bestSale],
    ['', 'Kul sale (ab tak)', s.totalSale]
  ];
  $('#monthStats').innerHTML = stats.map(c =>
    '<div class="stat ' + c[0] + '"><small>' + esc(c[1]) + '</small>' +
    '<b>' + esc(money(c[2])) + '</b></div>').join('');

  const week = last7DaysSale(entries, today);
  const maxSale = Math.max.apply(null, week.map(d => d.sale).concat([1]));
  $('#weekChart').innerHTML = week.map(d => {
    const dayName = new Date(d.date + 'T00:00:00Z')
      .toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' });
    const pct = Math.round(d.sale / maxSale * 100);
    return '<div class="bar-col' + (d.isToday ? ' today' : '') + '">' +
      '<span class="bar-amt">' + (d.sale ? esc(money(d.sale)) : '') + '</span>' +
      '<div class="bar-track"><div class="bar-fill" style="height:' + pct + '%"></div></div>' +
      '<span class="bar-day">' + esc(d.isToday ? 'Aaj' : dayName) + '</span></div>';
  }).join('');

  const rec = setupRecovery(entries);
  $('#recoveryPct').textContent = rec.pct + '%';
  $('#recoveryFill').style.width = rec.pct + '%';
  $('#recoveryText').textContent = rec.setupExpense
    ? 'Setup kharcha ' + money(rec.setupExpense) + ' • Kul munafa ' + money(rec.munafa) +
      (rec.remaining > 0 ? ' • Wasooli baki ' + money(rec.remaining) : ' • Setup paisa pura wasool!')
    : 'Setup kharcha abhi add nahi hua.';

  const partners = [
    ['sanjay', 'S', 'Sanjay ne lagaya', s.sanjay],
    ['ismail', 'I', 'Ismail ne lagaya', s.ismail]
  ];
  if (s.purana > 0) partners.push(['purana', 'P', 'Purana (assign karna baki)', s.purana]);
  $('#partnerGrid').innerHTML = partners.map(p =>
    '<div class="partner-card ' + p[0] + '"><span class="avatar">' + p[1] + '</span>' +
    '<small>' + esc(p[2]) + '</small><b>' + esc(money(p[3])) + '</b></div>').join('');
}


function entryRowHtml(e) {
  const meta = e.type === 'sale' ? 'Sale aayi'
    : 'Kharcha • ' + (e.paidBy === 'Galla' ? 'Galle se'
      : e.paidBy === 'Purana' ? 'Purana hisaab' : e.paidBy + ' ne diya') +
      (e.category === 'setup' ? ' • Setup kharcha' : ' • Roz ka kharcha');
  return '<div class="entry ' + esc(e.type) + '">' +
    '<span class="icon">' + (e.type === 'sale' ? '↑' : '↓') + '</span>' +
    '<span class="entry-main"><b>' + esc(e.title) + '</b>' +
    '<small>' + esc(meta) + (e.note ? ' • ' + esc(e.note) : '') + '</small></span>' +
    '<span class="entry-amount">' + (e.type === 'sale' ? '+' : '−') +
      esc(money(e.amount)) + '</span>' +
    '<span class="entry-actions">' +
      '<button type="button" class="icon-btn" data-edit="' + esc(e.id) + '">Badlo</button>' +
      '<button type="button" class="icon-btn" data-delete="' + esc(e.id) + '">Hatao</button>' +
    '</span></div>';
}
function bindEntryButtons(scope) {
  $$(scope + ' [data-edit]').forEach(btn =>
    btn.onclick = () => startEdit(btn.dataset.edit));
  $$(scope + ' [data-delete]').forEach(btn =>
    btn.onclick = () => deleteEntry(btn.dataset.delete));
}

function renderCalendar() {
  const today = todayIST();
  $('#calendarTitle').textContent = monthLabel(calendarMonth);
  $('#calendarGrid').innerHTML = calendarDays(calendarMonth).map(date => {
    if (!date) return '<span class="cal-day empty" aria-hidden="true"></span>';
    const day = daySummary(entries, date);
    const classes = ['cal-day'];
    if (day.entries.length) classes.push('has-entry');
    if (date === today) classes.push('today');
    if (date === selectedDate) classes.push('selected');
    const label = prettyDate(date) + ': sale ' + money(day.sale) +
      ', kharcha ' + money(day.expense);
    return '<button type="button" class="' + classes.join(' ') + '" data-date="' +
      esc(date) + '" aria-label="' + esc(label) + '" aria-pressed="' +
      (date === selectedDate) + '">' +
      '<span class="cal-num">' + Number(date.slice(8, 10)) + '</span>' +
      (day.sale ? '<span class="cal-sale">+' + esc(money(day.sale)) + '</span>' : '') +
      (day.expense ? '<span class="cal-expense">−' + esc(money(day.expense)) + '</span>' : '') +
      '</button>';
  }).join('');
  $$('#calendarGrid [data-date]').forEach(btn => {
    btn.onclick = () => selectDate(btn.dataset.date, true);
  });
  renderDayDetail();
}

function renderDayDetail() {
  const day = daySummary(entries, selectedDate);
  const netLabel = day.net >= 0 ? 'Us din bacha' : 'Us din ghata';
  let html =
    '<div class="day-detail-head"><div><h3>' + esc(prettyDate(selectedDate)) + '</h3>' +
    '<p>' + (selectedDate === todayIST() ? 'Aaj ka hisaab' : 'Is date ka pura hisaab') + '</p></div>' +
    '<button type="button" class="day-add-btn" id="dayAddBtn">+ Entry</button></div>' +
    '<div class="day-total-grid">' +
      '<div class="day-total sale"><small>Kitne aaye</small><b>' + esc(money(day.sale)) + '</b></div>' +
      '<div class="day-total expense"><small>Kitna kharcha</small><b>' + esc(money(day.expense)) + '</b></div>' +
      '<div class="day-total net ' + (day.net >= 0 ? 'positive' : 'negative') + '">' +
        '<small>' + netLabel + '</small><b>' + esc(money(day.net)) + '</b></div>' +
    '</div>';
  if (!day.entries.length) {
    html += '<div class="day-empty">Is date par koi sale ya kharcha add nahi hai.<br>' +
      'Upar + Entry dabakar isi date ki entry add kar sakte ho.</div>';
  } else {
    if (day.saleEntries.length) {
      html += '<h4 class="day-section-title">Sale kahan se aayi</h4>' +
        day.saleEntries.map(entryRowHtml).join('');
    }
    if (day.expenseEntries.length) {
      html += '<h4 class="day-section-title">Kya-kya kharcha hua</h4>' +
        day.expenseEntries.map(entryRowHtml).join('');
    }
  }
  $('#dayDetail').innerHTML = html;
  $('#dayAddBtn').onclick = () => {
    resetForm();
    $('#dateInput').value = selectedDate;
    openSheet();
  };
  bindEntryButtons('#dayDetail');
}

function selectDate(date, scrollToDetail) {
  if (!isValidDate(date)) return;
  selectedDate = date;
  calendarMonth = date.slice(0, 7);
  renderCalendar();
  renderSummary();
  if (scrollToDetail) {
    $('#dayDetail').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}
function changeCalendarMonth(delta) {
  calendarMonth = shiftMonth(calendarMonth, delta);
  selectedDate = calendarMonth === todayIST().slice(0, 7)
    ? todayIST() : calendarMonth + '-01';
  renderCalendar();
  renderSummary();
}

function renderMonthFilter() {
  const select = $('#monthFilter');
  const current = select.value;
  const months = Array.from(new Set(entries.map(e => String(e.date || '').slice(0, 7))))
    .filter(m => /^\d{4}-\d{2}$/.test(m)).sort().reverse();
  select.innerHTML = '<option value="">Saare mahine</option>' + months.map(m =>
    '<option value="' + esc(m) + '">' + esc(monthLabel(m)) + '</option>').join('');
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
    box.innerHTML = '<p class="muted">Koi entry nahi mili. Neeche + button se pehli entry add karo.</p>';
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
    const rows = dayEntries.map(entryRowHtml).join('');
    return '<div class="day-head"><b>' + esc(prettyDate(date)) + '</b>' +
      '<span>Sale ' + esc(money(daySale)) + ' • Kharcha ' + esc(money(dayExpense)) + '</span></div>' + rows;
  }).join('');
  bindEntryButtons('#entriesBox');
}

/* ================= Entry form ================= */

function openSheet() {
  $('#sheetBackdrop').classList.remove('hidden');
  $('#entrySheet').classList.remove('hidden');
}
function closeSheet() {
  const backdrop = $('#sheetBackdrop'), sheet = $('#entrySheet');
  if (backdrop) backdrop.classList.add('hidden');
  if (sheet) sheet.classList.add('hidden');
}

function setFormType(type) {
  formType = type;
  $('#typeSale').className = 'seg-btn' + (type === 'sale' ? ' selected-sale' : '');
  $('#typeExpense').className = 'seg-btn' + (type === 'expense' ? ' selected-expense' : '');
  $('#paidByBox').classList.toggle('hidden', type !== 'expense');
  $('#categoryBox').classList.toggle('hidden', type !== 'expense');
}

function resetForm() {
  editingId = null;
  $('#entryForm').reset();
  $('#dateInput').value = todayIST();
  $('#formTitle').textContent = 'Nayi entry';
  $('#saveBtn').textContent = 'Entry save karo';
  $('#entryMessage').textContent = '';
  // Dropdown defaults: Galle se + Roz ka kharcha pehle se selected.
  $('#paidByPuranaOption').classList.add('hidden');
  $('#paidBySelect').value = 'Galla';
  $('#categorySelect').value = 'daily';
  setFormType('sale');
}

function startEdit(id) {
  const entry = entries.find(e => e.id === id);
  if (!entry) return;
  editingId = id;
  setFormType(entry.type === 'expense' ? 'expense' : 'sale');
  const paidBy = entry.paidBy || 'Galla';
  $('#paidByPuranaOption').classList.toggle('hidden', paidBy !== 'Purana');
  $('#paidBySelect').value = paidBy;
  $('#categorySelect').value = entry.category === 'setup' ? 'setup' : 'daily';
  $('#amountInput').value = entry.amount;
  $('#titleInput').value = entry.title || '';
  $('#dateInput').value = entry.date || todayIST();
  $('#noteInput').value = entry.note || '';
  $('#formTitle').textContent = 'Entry badlo';
  $('#saveBtn').textContent = 'Badlav save karo';
  $('#entryMessage').textContent = '';
  openSheet();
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
    category: formType === 'sale' ? 'daily' : $('#categorySelect').value,
    amount,
    title: title.slice(0, 80),
    paidBy: formType === 'sale' ? 'Galla' : $('#paidBySelect').value,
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
    selectedDate = date;
    calendarMonth = date.slice(0, 7);
    resetForm();
    closeSheet();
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
    if (editingId === id) { resetForm(); closeSheet(); }
    loadEntries();
  } catch (err) {
    console.warn('Hisab delete failed', err);
    window.alert('Entry hati nahi. Phir se try karo.');
  }
}


/* ================= Report: CSV + WhatsApp ================= */

function reportMonth() {
  return calendarMonth;
}
function downloadCsv() {
  const month = reportMonth();
  const rows = entries.filter(e => String(e.date || '').startsWith(month))
    .slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const cell = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const lines = [['Date', 'Type', 'Naam', 'Amount', 'Paisa kisne diya', 'Kharcha type', 'Note'].join(',')];
  rows.forEach(e => lines.push([
    e.date, e.type === 'sale' ? 'Sale' : 'Kharcha', e.title, e.amount,
    e.paidBy || '', e.category === 'setup' ? 'Setup' : 'Roz ka', e.note || ''
  ].map(cell).join(',')));
  const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'momo-bus-hisab-' + month + '.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function shareWhatsAppReport() {
  const month = reportMonth();
  const ms = monthStats(entries, month);
  const s = computeSummary(entries, todayIST());
  const text = [
    '*MOMO BUS — Hisab Report*',
    monthLabel(month),
    'Sale: ' + money(ms.sale),
    'Roz ka kharcha: ' + money(ms.dailyExpense),
    'Munafa: ' + money(ms.munafa),
    'Roz ki average sale: ' + money(ms.dailyAverage),
    'Galle me bacha: ' + money(s.galla),
    'Sanjay ne lagaya: ' + money(s.sanjay),
    'Ismail ne lagaya: ' + money(s.ismail)
  ].join('\n');
  window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank');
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
  $('#seedBtn').onclick = importSeed;
  $('#typeSale').onclick = () => setFormType('sale');
  $('#typeExpense').onclick = () => setFormType('expense');
  $('#fabBtn').onclick = () => { resetForm(); openSheet(); };
  $('#sheetCloseBtn').onclick = () => { resetForm(); closeSheet(); };
  $('#sheetBackdrop').onclick = () => { resetForm(); closeSheet(); };
  $('#csvBtn').onclick = downloadCsv;
  $('#waBtn').onclick = shareWhatsAppReport;
  $('#monthFilter').onchange = renderEntries;
  $('#calPrevBtn').onclick = () => changeCalendarMonth(-1);
  $('#calNextBtn').onclick = () => changeCalendarMonth(1);
  $('#calTodayBtn').onclick = () => selectDate(todayIST(), false);
  $('#searchInput').oninput = renderEntries;
  resetForm();
  initAuth();
});
})();
