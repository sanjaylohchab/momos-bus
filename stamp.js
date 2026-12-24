/* MOMO BUS — loyalty stamps (stamp.html)
   Separate page: the main site files are untouched.
   Plain HTML/CSS/JS + Firebase Auth/Firestore (free tier).
   No Firebase Storage, no paid services, no OTP.
   Data:
   - stampCards/{phone}  {phone, stamps, updatedAt, lastStampAt}
       Public GET by mobile number (customer sees own count), partner
       list/write only. No customer name in this doc.
   - customers/{phone}   {name, phone, stamps, updatedAt, lastStampAt}
       Partner-only mirror for the partner customer list.
   - stampRequests/{id}  {name, phone, status, counted, createdAt}
       Same as the main site; counted:true once the stamp is added to
       the card, so a stamp can never be counted twice.
   - settings/stamp      {goal, rewardText} partner-set reward goal. */
(() => {
'use strict';

/* ================= Pure helpers (also unit-tested with node) ================= */

const SUPER_ADMINS = ['sanjaylohchab@gmail.com', 'lohchabsanjay@gmail.com'];
const DEFAULT_GOAL = 10;

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/* Indian mobile: accepts 9876543210, +91 98765 43210, 09876543210.
   Returns the clean 10-digit number, or '' when invalid. */
function normalizeMobile(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : '';
}

/* Partner login id -> Firebase Auth email (same as the main site).
   A 10-digit mobile maps to <number>@momosbus.local (no SMS/OTP). */
function loginIdToEmail(raw) {
  const value = String(raw || '').trim().toLowerCase();
  const mobile = normalizeMobile(value);
  if (mobile) return mobile + '@momosbus.local';
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? value : '';
}

/* Progress on the current stamp card. Stamps never reset: after a full
   card the next card starts filling, and a just-completed card shows
   full. Returns {goal, filled, remaining, completedCards, goalReached}. */
function stampProgress(stamps, goal) {
  const total = Math.max(0, Math.floor(Number(stamps) || 0));
  let g = Math.floor(Number(goal) || 0);
  if (g < 1) g = DEFAULT_GOAL;
  if (g > 50) g = 50;
  const completedCards = Math.floor(total / g);
  const onCard = total % g;
  const goalReached = total > 0 && onCard === 0;
  const filled = goalReached ? g : onCard;
  return {
    goal: g,
    filled,
    remaining: goalReached ? 0 : g - onCard,
    completedCards,
    goalReached
  };
}

/* Group old approved-but-uncounted requests by phone for the one-time
   legacy import. Input: [{id, name, phone, status, counted}]. */
function groupLegacy(requests) {
  const byPhone = {};
  (requests || []).forEach(r => {
    if (!r || r.status !== 'Approved' || r.counted === true) return;
    const phone = normalizeMobile(r.phone);
    if (!phone) return;
    if (!byPhone[phone]) byPhone[phone] = { phone, name: String(r.name || '').trim(), ids: [] };
    if (!byPhone[phone].name && r.name) byPhone[phone].name = String(r.name).trim();
    byPhone[phone].ids.push(r.id);
  });
  return Object.keys(byPhone).sort().map(phone => byPhone[phone]);
}

const Pure = { esc, normalizeMobile, loginIdToEmail, stampProgress, groupLegacy, DEFAULT_GOAL };
if (typeof module !== 'undefined' && module.exports) module.exports = Pure;
if (typeof document === 'undefined') return; // node test run: stop here

/* ================= Browser app ================= */

const $ = sel => document.querySelector(sel);

let db = null, auth = null;
let stampSettings = { goal: DEFAULT_GOAL, rewardText: '' };
let currentUser = null, isPartnerUser = false;
let pendingRequests = [];
let legacyRequests = [];
let customers = [];
let unsubscribers = [];
let confirmMinusPhone = '';
let confirmMinusTimer = null;

try {
  if (window.MOMO_FIREBASE_CONFIG && typeof firebase !== 'undefined') {
    if (!firebase.apps.length) firebase.initializeApp(window.MOMO_FIREBASE_CONFIG);
    db = firebase.firestore();
    auth = firebase.auth();
  }
} catch (err) { console.warn('Firebase init failed', err); }

function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.remove('hidden');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => el.classList.add('hidden'), 3400);
}
function serverTime() { return firebase.firestore.FieldValue.serverTimestamp(); }
function setMsg(el, text, isError) {
  el.className = 'form-msg' + (isError ? ' error' : '');
  el.textContent = text || '';
}
function formatDate(value) {
  if (!value) return '';
  const d = typeof value.toDate === 'function' ? value.toDate() : new Date(value);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}
function formatDateTime(value) {
  if (!value) return '';
  const d = typeof value.toDate === 'function' ? value.toDate() : new Date(value);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleString('en-IN', {
    day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit'
  });
}

/* ================= Tabs ================= */

function showSection(partner) {
  $('#tabCustomer').classList.toggle('selected', !partner);
  $('#tabPartner').classList.toggle('selected', partner);
  $('#customerSection').classList.toggle('hidden', partner);
  $('#partnerSection').classList.toggle('hidden', !partner);
}

/* ================= Stamp settings (public read) ================= */

async function loadStampSettings() {
  if (!db) return;
  try {
    const doc = await db.collection('settings').doc('stamp').get();
    if (doc.exists) {
      const data = doc.data() || {};
      stampSettings = {
        goal: stampProgress(0, data.goal).goal,
        rewardText: String(data.rewardText || '').trim()
      };
    }
  } catch (err) { console.warn('Stamp settings load failed', err); }
  $('#goalInput').value = stampSettings.goal;
  $('#rewardInput').value = stampSettings.rewardText;
}

/* ================= Customer: my stamps ================= */

function renderStampCard(phone, stamps) {
  const p = stampProgress(stamps, stampSettings.goal);
  $('#cardPhone').textContent = '+91 ' + phone;
  let dots = '';
  for (let i = 0; i < p.goal; i++) {
    dots += '<span class="dot' + (i < p.filled ? ' filled' : '') + '">' +
      (i < p.filled ? '🥟' : '☆') + '</span>';
  }
  $('#stampDots').innerHTML = dots;
  $('#stampCount').textContent = Math.max(0, Math.floor(Number(stamps) || 0));
  $('#stampCountWord').textContent = Number(stamps) === 1 ? 'stamp' : 'stamps';

  let progress;
  if (p.goalReached) {
    progress = '🎉 Goal complete! Show this card at the cart to claim your reward.';
  } else if (Number(stamps) > 0) {
    progress = p.remaining + ' more ' + (p.remaining === 1 ? 'stamp' : 'stamps') +
      ' to reach ' + p.goal + ' and unlock your reward.';
  } else {
    progress = 'No stamps yet. Order at the cart and request your first stamp below!';
  }
  if (p.completedCards > 1 || (p.completedCards === 1 && !p.goalReached)) {
    progress += ' (' + p.completedCards + ' full ' +
      (p.completedCards === 1 ? 'card' : 'cards') + ' completed)';
  }
  $('#stampProgress').textContent = progress;

  const reward = $('#stampReward');
  if (stampSettings.rewardText) {
    reward.textContent = '🎁 Reward: ' + stampSettings.rewardText;
    reward.classList.remove('hidden');
  } else {
    reward.classList.add('hidden');
  }
  $('#stampCard').classList.remove('hidden');
}

async function checkStamps(phone) {
  const message = $('#checkMessage');
  const button = $('#checkBtn');
  setMsg(message, '', false);
  if (!phone) { setMsg(message, 'Please write a correct 10-digit mobile number.', true); return; }
  if (!db) { setMsg(message, 'Could not load your stamps. Try again.', true); return; }
  button.disabled = true;
  button.textContent = 'Checking…';
  try {
    const doc = await db.collection('stampCards').doc(phone).get();
    const stamps = doc.exists ? Number(doc.data().stamps) || 0 : 0;
    renderStampCard(phone, stamps);
    try { localStorage.setItem('momoStampPhone', phone); } catch (err) { /* private mode */ }
    $('#requestPhone').value = phone;
  } catch (err) {
    console.warn('Stamp check failed', err);
    setMsg(message, 'Could not load your stamps. Check your internet and try again.', true);
  }
  button.disabled = false;
  button.textContent = 'Show my stamps';
}

/* ================= Customer: request a stamp ================= */

async function requestStamp(event) {
  event.preventDefault();
  const message = $('#requestMessage');
  const button = $('#requestBtn');
  const name = $('#requestName').value.trim();
  const phone = normalizeMobile($('#requestPhone').value);
  if (name.length < 2) { setMsg(message, 'Please write your name.', true); return; }
  if (!phone) { setMsg(message, 'Please write a correct 10-digit mobile number.', true); return; }
  if (!db) { setMsg(message, 'Could not send the request. Try again.', true); return; }
  button.disabled = true;
  button.textContent = 'Sending…';
  try {
    await db.collection('stampRequests').add({
      name, phone, status: 'Pending', createdAt: serverTime()
    });
    setMsg(message, 'Stamp request sent! 🎉 The partner will approve it — then check your card above.', false);
    $('#requestName').value = '';
    $('#checkPhone').value = phone;
    try { localStorage.setItem('momoStampPhone', phone); } catch (err) { /* ignore */ }
  } catch (err) {
    console.warn('Stamp request failed', err);
    setMsg(message, 'Could not send the request. Check your internet and try again.', true);
  }
  button.disabled = false;
  button.textContent = 'Request stamp';
}

/* ================= Partner auth (same as the main site) ================= */

function friendlyAuthError(err) {
  const code = err && err.code ? err.code : '';
  if (code.includes('wrong-password') || code.includes('invalid-credential') ||
      code.includes('invalid-login-credentials')) {
    return 'Wrong password. Please check and try again.';
  }
  if (code.includes('user-not-found')) {
    return 'This account does not exist yet. Ask the main partner to create it in Firebase.';
  }
  if (code.includes('invalid-email')) return 'Please write a correct email or 10-digit mobile number.';
  if (code.includes('too-many-requests')) return 'Too many tries. Wait a few minutes and try again.';
  if (code.includes('network')) return 'No internet connection. Check and try again.';
  return 'Sign in failed. Please try again.';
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
  const message = $('#loginMessage');
  const button = $('#loginBtn');
  const email = loginIdToEmail($('#loginId').value);
  const password = $('#loginPassword').value;
  setMsg(message, '', false);
  if (!email) { setMsg(message, 'Please write a correct email or 10-digit mobile number.', true); return; }
  if (!password) { setMsg(message, 'Please write your password.', true); return; }
  if (!auth) { setMsg(message, 'Login is not connected right now.', true); return; }
  button.disabled = true;
  button.textContent = 'Signing in…';
  try {
    await auth.signInWithEmailAndPassword(email, password);
    // onAuthStateChanged checks partner access and opens the dashboard.
  } catch (err) {
    setMsg(message, friendlyAuthError(err), true);
  }
  button.disabled = false;
  button.textContent = 'Sign in';
}

function stopPartnerListeners() {
  unsubscribers.forEach(fn => { try { fn(); } catch (err) { /* ignore */ } });
  unsubscribers = [];
}

function showPartnerDash(show) {
  $('#loginCard').classList.toggle('hidden', show);
  $('#partnerDash').classList.toggle('hidden', !show);
  if (show) {
    $('#dashUser').textContent = 'Signed in as ' + (currentUser ? currentUser.email : '');
    startPartnerListeners();
  } else {
    stopPartnerListeners();
  }
}

function initAuth() {
  if (!auth) return;
  auth.onAuthStateChanged(async user => {
    currentUser = user;
    if (!user) { isPartnerUser = false; showPartnerDash(false); return; }
    isPartnerUser = await checkPartnerAccess(user);
    if (!isPartnerUser) {
      setMsg($('#loginMessage'),
        'This account is not approved as a partner yet. Ask the main partner to add you in the Partners tab on the main site, then sign in again.',
        true);
      showPartnerDash(false);
      auth.signOut().catch(() => {}); // fail closed
      return;
    }
    setMsg($('#loginMessage'), '', false);
    showPartnerDash(true);
  });
}

/* ================= Partner data listeners ================= */

function startPartnerListeners() {
  stopPartnerListeners();
  unsubscribers.push(
    db.collection('stampRequests')
      .where('status', '==', 'Pending')
      .onSnapshot(snapshot => {
        pendingRequests = snapshot.docs
          .map(doc => Object.assign({ id: doc.id }, doc.data()))
          .sort((a, b) => timeValue(b.createdAt) - timeValue(a.createdAt));
        renderPending();
      }, err => {
        console.warn('Pending requests listener failed', err);
        $('#pendingList').innerHTML = '<p class="form-msg error">Could not load requests. Refresh the page.</p>';
      })
  );
  unsubscribers.push(
    db.collection('stampRequests')
      .where('status', '==', 'Approved')
      .onSnapshot(snapshot => {
        legacyRequests = snapshot.docs
          .map(doc => Object.assign({ id: doc.id }, doc.data()))
          .filter(r => r.counted !== true);
        renderLegacyBanner();
      }, err => console.warn('Legacy requests listener failed', err))
  );
  unsubscribers.push(
    db.collection('customers')
      .onSnapshot(snapshot => {
        customers = snapshot.docs.map(doc => Object.assign({ id: doc.id }, doc.data()));
        renderCustomers();
      }, err => {
        console.warn('Customers listener failed', err);
        $('#customerList').innerHTML = '<p class="form-msg error">Could not load customers. Refresh the page.</p>';
      })
  );
}

function timeValue(value) {
  if (!value) return 0;
  const d = typeof value.toDate === 'function' ? value.toDate() : new Date(value);
  return isNaN(d.getTime()) ? 0 : d.getTime();
}

/* ================= Stamp counting (transactions) =================
   Every count change writes stampCards/{phone} and the partner-only
   customers/{phone} mirror together, so both sides always agree. */

function cardRef(phone) { return db.collection('stampCards').doc(phone); }
function customerRef(phone) { return db.collection('customers').doc(phone); }

function writeCount(tx, phone, name, newStamps, touchLastStamp) {
  const card = { phone, stamps: newStamps, updatedAt: serverTime() };
  const customer = { phone, stamps: newStamps, updatedAt: serverTime() };
  if (name) customer.name = name;
  if (touchLastStamp) {
    card.lastStampAt = serverTime();
    customer.lastStampAt = serverTime();
  }
  tx.set(cardRef(phone), card, { merge: true });
  tx.set(customerRef(phone), customer, { merge: true });
}

/* +1 (or -1 correction) for one customer. Returns the new count. */
async function changeStamps(phone, name, delta) {
  return db.runTransaction(async tx => {
    const cardSnap = await tx.get(cardRef(phone));
    const custSnap = await tx.get(customerRef(phone));
    const current = cardSnap.exists
      ? Number(cardSnap.data().stamps) || 0
      : (custSnap.exists ? Number(custSnap.data().stamps) || 0 : 0);
    const next = Math.max(0, current + delta);
    const bestName = name ||
      (custSnap.exists ? String(custSnap.data().name || '').trim() : '');
    writeCount(tx, phone, bestName, next, delta > 0);
    return next;
  });
}

async function approveRequest(id, button) {
  button.disabled = true;
  try {
    const result = await db.runTransaction(async tx => {
      const reqRef = db.collection('stampRequests').doc(id);
      const reqSnap = await tx.get(reqRef);
      if (!reqSnap.exists) throw new Error('missing');
      const req = reqSnap.data();
      if (req.status !== 'Pending') throw new Error('already-handled');
      const phone = normalizeMobile(req.phone);
      if (!phone) throw new Error('bad-phone');
      const cardSnap = await tx.get(cardRef(phone));
      const custSnap = await tx.get(customerRef(phone));
      const current = cardSnap.exists
        ? Number(cardSnap.data().stamps) || 0
        : (custSnap.exists ? Number(custSnap.data().stamps) || 0 : 0);
      const next = current + 1;
      tx.update(reqRef, { status: 'Approved', counted: true, approvedAt: serverTime() });
      writeCount(tx, phone, String(req.name || '').trim(), next, true);
      return { name: String(req.name || '').trim(), next };
    });
    toast('Stamp added for ' + (result.name || 'customer') + ' — now ' + result.next + ' 🎉');
  } catch (err) {
    console.warn('Approve failed', err);
    toast(err && err.message === 'already-handled'
      ? 'This request was already handled.'
      : 'Could not approve. Check your internet and try again.');
    button.disabled = false;
  }
}

async function rejectRequest(id, button) {
  button.disabled = true;
  try {
    await db.collection('stampRequests').doc(id)
      .update({ status: 'Rejected', counted: false });
    toast('Request rejected.');
  } catch (err) {
    console.warn('Reject failed', err);
    toast('Could not reject. Try again.');
    button.disabled = false;
  }
}

/* One-time import of stamps approved under the old system. Each
   request is re-checked inside the transaction and marked
   counted:true, so nothing can ever be counted twice. */
async function importLegacy(button) {
  const groups = groupLegacy(legacyRequests);
  if (!groups.length) { renderLegacyBanner(); return; }
  button.disabled = true;
  button.textContent = 'Adding…';
  try {
    const added = await db.runTransaction(async tx => {
      let total = 0;
      const plans = [];
      for (const group of groups) {
        const freshIds = [];
        for (const id of group.ids) {
          const snap = await tx.get(db.collection('stampRequests').doc(id));
          if (snap.exists && snap.data().status === 'Approved' &&
              snap.data().counted !== true) {
            freshIds.push(id);
          }
        }
        if (!freshIds.length) continue;
        const cardSnap = await tx.get(cardRef(group.phone));
        const custSnap = await tx.get(customerRef(group.phone));
        const current = cardSnap.exists
          ? Number(cardSnap.data().stamps) || 0
          : (custSnap.exists ? Number(custSnap.data().stamps) || 0 : 0);
        const bestName = group.name ||
          (custSnap.exists ? String(custSnap.data().name || '').trim() : '');
        plans.push({ phone: group.phone, name: bestName, ids: freshIds, next: current + freshIds.length });
        total += freshIds.length;
      }
      plans.forEach(plan => {
        plan.ids.forEach(id => {
          tx.update(db.collection('stampRequests').doc(id), { counted: true });
        });
        writeCount(tx, plan.phone, plan.name, plan.next, true);
      });
      return total;
    });
    toast(added > 0
      ? added + ' old ' + (added === 1 ? 'stamp' : 'stamps') + ' added to customer cards 🎉'
      : 'No old stamps left to add.');
  } catch (err) {
    console.warn('Legacy import failed', err);
    toast('Could not add old stamps. Check your internet and try again.');
  }
  button.disabled = false;
  renderLegacyBanner();
}

/* ================= Partner rendering ================= */

function renderLegacyBanner() {
  const banner = $('#legacyBanner');
  const groups = groupLegacy(legacyRequests);
  const total = groups.reduce((sum, g) => sum + g.ids.length, 0);
  if (!total) { banner.classList.add('hidden'); return; }
  $('#legacyText').textContent =
    total + ' old approved ' + (total === 1 ? 'stamp' : 'stamps') + ' found for ' +
    groups.length + ' ' + (groups.length === 1 ? 'customer' : 'customers') + '.';
  const btn = $('#legacyBtn');
  btn.textContent = 'Add old approved stamps (' + total + ')';
  banner.classList.remove('hidden');
}

function renderPending() {
  const box = $('#pendingList');
  if (!pendingRequests.length) {
    box.innerHTML = '<p class="muted">No pending requests. New requests will appear here.</p>';
    return;
  }
  box.innerHTML = pendingRequests.map(r =>
    '<div class="list-row">' +
      '<div class="list-main"><b>' + esc(r.name || 'Customer') + '</b>' +
      '<small>+91 ' + esc(normalizeMobile(r.phone) || r.phone || '') +
      (r.createdAt ? ' • ' + esc(formatDateTime(r.createdAt)) : '') + '</small></div>' +
      '<div class="row-actions">' +
        '<button type="button" class="small-btn approve" data-approve="' + esc(r.id) + '">Approve ✓ +1</button>' +
        '<button type="button" class="small-btn danger" data-reject="' + esc(r.id) + '">Reject</button>' +
      '</div>' +
    '</div>'
  ).join('');
  box.querySelectorAll('[data-approve]').forEach(btn => {
    btn.onclick = () => approveRequest(btn.dataset.approve, btn);
  });
  box.querySelectorAll('[data-reject]').forEach(btn => {
    btn.onclick = () => rejectRequest(btn.dataset.reject, btn);
  });
}

function renderCustomers() {
  const box = $('#customerList');
  const query = $('#customerSearch').value.trim().toLowerCase();
  const rows = customers
    .map(c => ({
      phone: normalizeMobile(c.phone || c.id),
      name: String(c.name || '').trim(),
      stamps: Math.max(0, Math.floor(Number(c.stamps) || 0)),
      lastStampAt: c.lastStampAt || c.updatedAt || null
    }))
    .filter(c => c.phone)
    .filter(c => !query ||
      c.name.toLowerCase().includes(query) || c.phone.includes(query))
    .sort((a, b) => (b.stamps - a.stamps) ||
      (timeValue(b.lastStampAt) - timeValue(a.lastStampAt)));

  if (!rows.length) {
    box.innerHTML = '<p class="muted">' +
      (query ? 'No customer matches this search.'
             : 'No customers yet. Approve a request or add a stamp directly above.') +
      '</p>';
    return;
  }
  box.innerHTML = rows.map(c =>
    '<div class="list-row">' +
      '<div class="list-main"><b>' + esc(c.name || 'Customer') + '</b>' +
      '<small>+91 ' + esc(c.phone) +
      (c.lastStampAt ? ' • Last stamp ' + esc(formatDate(c.lastStampAt)) : '') +
      '</small></div>' +
      '<div class="stamp-badge">' + c.stamps + '<small>STAMPS</small></div>' +
      '<div class="row-actions">' +
        '<button type="button" class="small-btn approve" data-plus="' + esc(c.phone) +
          '" data-name="' + esc(c.name) + '">+1</button>' +
        '<button type="button" class="small-btn danger" data-minus="' + esc(c.phone) +
          '" data-name="' + esc(c.name) + '">' +
          (confirmMinusPhone === c.phone ? 'Sure? −1' : '−1') + '</button>' +
        '<a class="small-btn" href="tel:+91' + esc(c.phone) + '">Call</a>' +
        '<a class="small-btn" href="https://wa.me/91' + esc(c.phone) +
          '" target="_blank" rel="noopener">WhatsApp</a>' +
      '</div>' +
    '</div>'
  ).join('');

  box.querySelectorAll('[data-plus]').forEach(btn => {
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        const next = await changeStamps(btn.dataset.plus, btn.dataset.name, +1);
        toast('Stamp added — now ' + next + ' 🎉');
      } catch (err) {
        console.warn('Add stamp failed', err);
        toast('Could not add the stamp. Try again.');
        btn.disabled = false;
      }
    };
  });
  box.querySelectorAll('[data-minus]').forEach(btn => {
    btn.onclick = async () => {
      const phone = btn.dataset.minus;
      if (confirmMinusPhone !== phone) {
        confirmMinusPhone = phone;
        renderCustomers();
        clearTimeout(confirmMinusTimer);
        confirmMinusTimer = setTimeout(() => {
          confirmMinusPhone = '';
          renderCustomers();
        }, 4000);
        return;
      }
      clearTimeout(confirmMinusTimer);
      confirmMinusPhone = '';
      btn.disabled = true;
      try {
        const next = await changeStamps(phone, btn.dataset.name, -1);
        toast('One stamp removed — now ' + next + '.');
      } catch (err) {
        console.warn('Remove stamp failed', err);
        toast('Could not remove the stamp. Try again.');
      }
      renderCustomers();
    };
  });
}

/* ================= Partner forms ================= */

async function handleDirectAdd(event) {
  event.preventDefault();
  const message = $('#directMessage');
  const button = $('#directBtn');
  const name = $('#directName').value.trim();
  const phone = normalizeMobile($('#directPhone').value);
  if (name.length < 2) { setMsg(message, 'Please write the customer name.', true); return; }
  if (!phone) { setMsg(message, 'Please write a correct 10-digit mobile number.', true); return; }
  button.disabled = true;
  button.textContent = 'Adding…';
  try {
    const next = await changeStamps(phone, name, +1);
    setMsg(message, 'Stamp added for ' + name + ' — now ' + next + ' ' +
      (next === 1 ? 'stamp' : 'stamps') + '. 🎉', false);
    $('#directName').value = '';
    $('#directPhone').value = '';
  } catch (err) {
    console.warn('Direct add failed', err);
    setMsg(message, 'Could not add the stamp. Check your internet and try again.', true);
  }
  button.disabled = false;
  button.textContent = 'Add 1 stamp';
}

async function handleSettings(event) {
  event.preventDefault();
  const message = $('#settingsMessage');
  const button = $('#settingsBtn');
  const goal = Math.floor(Number($('#goalInput').value) || 0);
  const rewardText = $('#rewardInput').value.trim();
  if (goal < 1 || goal > 50) {
    setMsg(message, 'Stamps needed must be between 1 and 50.', true);
    return;
  }
  button.disabled = true;
  button.textContent = 'Saving…';
  try {
    await db.collection('settings').doc('stamp').set(
      { goal, rewardText, updatedAt: serverTime() }, { merge: true });
    stampSettings = { goal, rewardText };
    setMsg(message, 'Saved. Customers will see this on their stamp card.', false);
    toast('Stamp settings saved ✓');
  } catch (err) {
    console.warn('Settings save failed', err);
    setMsg(message, 'Could not save. Check your internet and try again.', true);
  }
  button.disabled = false;
  button.textContent = 'Save settings';
}

/* ================= Init ================= */

function init() {
  $('#tabCustomer').onclick = () => showSection(false);
  $('#tabPartner').onclick = () => showSection(true);
  $('#checkForm').onsubmit = event => {
    event.preventDefault();
    checkStamps(normalizeMobile($('#checkPhone').value));
  };
  $('#forgetPhone').onclick = () => {
    try { localStorage.removeItem('momoStampPhone'); } catch (err) { /* ignore */ }
    $('#stampCard').classList.add('hidden');
    $('#checkPhone').value = '';
    $('#checkPhone').focus();
  };
  $('#requestForm').onsubmit = requestStamp;
  $('#loginForm').onsubmit = handleLogin;
  $('#logoutBtn').onclick = () => { if (auth) auth.signOut().catch(() => {}); };
  $('#legacyBtn').onclick = event => importLegacy(event.currentTarget);
  $('#directForm').onsubmit = handleDirectAdd;
  $('#settingsForm').onsubmit = handleSettings;
  $('#customerSearch').oninput = renderCustomers;

  loadStampSettings().then(() => {
    let saved = '';
    try { saved = normalizeMobile(localStorage.getItem('momoStampPhone')); } catch (err) { /* ignore */ }
    if (saved) {
      $('#checkPhone').value = saved;
      checkStamps(saved);
    }
  });
  initAuth();
}

init();
})();
