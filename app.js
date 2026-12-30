/* MOMO BUS — Fresh Bites
   Plain HTML/CSS/JS + Firebase Auth/Firestore (free tier).
   No Firebase Storage, no paid services, no OTP, no payment gateway.
   Hosting: GitHub Pages. Photos live in the repo images/ folder. */
(() => {
'use strict';

/* ================= Pure helpers (also unit-tested with node) ================= */

const SUPER_ADMINS = ['sanjaylohchab2749@gmail.com', 'sanjaylohchab@gmail.com', 'lohchabsanjay@gmail.com'];
const ORDER_STATUSES = ['Pending', 'Preparing', 'Ready', 'Completed', 'Cancelled'];

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function money(n) { return '₹' + Math.round(Number(n) || 0); }

/* Indian mobile: accepts 9876543210, +91 98765 43210, 09876543210.
   Returns the clean 10-digit number, or '' when invalid. */
function normalizeMobile(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : '';
}

/* Partner login id -> Firebase Auth email.
   A 10-digit mobile maps to <number>@momosbus.local (no SMS/OTP, zero cost).
   Anything else is treated as an email address. Returns '' when unusable. */
function loginIdToEmail(raw) {
  const value = String(raw || '').trim().toLowerCase();
  const mobile = normalizeMobile(value);
  if (mobile) return mobile + '@momosbus.local';
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? value : '';
}
function isMobileLogin(raw) { return !!normalizeMobile(raw); }

const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O/1/I confusion
function makeOrderCode(random) {
  const rnd = typeof random === 'function' ? random : Math.random;
  let code = 'MB-';
  for (let i = 0; i < 8; i++) code += CODE_CHARS[Math.floor(rnd() * CODE_CHARS.length)];
  return code;
}

function parseTimeToMinutes(value) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value || '').trim());
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}
function formatTime(value) {
  const mins = parseTimeToMinutes(value);
  if (mins == null) return '';
  let h = Math.floor(mins / 60);
  const min = mins % 60;
  const suffix = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return h + ':' + String(min).padStart(2, '0') + ' ' + suffix;
}

/* Open/closed check.
   settings: { openTime:'16:00', closeTime:'23:00', openDays:[0..6] (0=Sunday),
               holidayClosed:bool }
   Overnight hours work: open 18:00, close 02:00 means open past midnight.
   Returns { known:bool, open:bool, label:string } — known=false when no
   timings are set yet, so the badge can stay hidden. */
function shopOpenState(settings, now) {
  const s = settings || {};
  const open = parseTimeToMinutes(s.openTime);
  const close = parseTimeToMinutes(s.closeTime);
  if (open == null || close == null) return { known: false, open: false, label: '' };
  if (s.holidayClosed) return { known: true, open: false, label: 'Closed today' };
  const days = Array.isArray(s.openDays) && s.openDays.length ? s.openDays : [0, 1, 2, 3, 4, 5, 6];
  const date = now instanceof Date ? now : new Date();
  const today = date.getDay();
  const yesterday = (today + 6) % 7;
  const mins = date.getHours() * 60 + date.getMinutes();
  const overnight = close <= open;
  let isOpen = false;
  if (!overnight) {
    isOpen = days.includes(today) && mins >= open && mins < close;
  } else {
    // Evening part belongs to today; after-midnight part belongs to yesterday.
    isOpen = (days.includes(today) && mins >= open) ||
             (days.includes(yesterday) && mins < close);
  }
  return {
    known: true,
    open: isOpen,
    label: isOpen ? 'Open now' : 'Closed • Opens ' + formatTime(s.openTime)
  };
}

/* Bill maths. coupon: {type:'percent'|'flat', value} or {percent}.
   Delivery charge applies only to Delivery; minimum order is checked on the
   discounted subtotal for delivery orders. */
function couponDiscount(subtotal, coupon) {
  if (!coupon) return 0;
  const percent = coupon.type === 'percent' ? Number(coupon.value)
    : (coupon.percent != null ? Number(coupon.percent) : null);
  let discount;
  if (percent != null && isFinite(percent)) discount = subtotal * percent / 100;
  else discount = Number(coupon.value) || 0;
  return Math.max(0, Math.min(subtotal, Math.round(discount)));
}
function computeBill(cart, coupon, fulfilment, settings) {
  const s = settings || {};
  const subtotal = (cart || []).reduce((sum, x) => sum + (Number(x.price) || 0) * (Number(x.qty) || 0), 0);
  const discount = couponDiscount(subtotal, coupon);
  const deliveryCharge = fulfilment === 'Delivery' ? Math.max(0, Number(s.deliveryCharge) || 0) : 0;
  const minOrder = Math.max(0, Number(s.minOrder) || 0);
  const belowMinimum = fulfilment === 'Delivery' && minOrder > 0 && (subtotal - discount) < minOrder;
  return {
    subtotal,
    discount,
    deliveryCharge,
    minOrder,
    belowMinimum,
    total: Math.max(0, subtotal - discount) + deliveryCharge
  };
}

/* Exact date + time with seconds, always in India time (Asia/Kolkata),
   whatever timezone the phone is set to. Accepts a Firestore Timestamp,
   a Date, epoch millis or an ISO string. */
function toMillis(value) {
  if (value == null) return NaN;
  if (typeof value === 'number') return value;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (typeof value.toDate === 'function') return value.toDate().getTime();
  if (value instanceof Date) return value.getTime();
  return new Date(value).getTime();
}
function formatIST(value, withSeconds) {
  const ms = toMillis(value);
  if (!isFinite(ms)) return '';
  const opts = {
    timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric',
    hour: 'numeric', minute: '2-digit', hour12: true
  };
  if (withSeconds !== false) opts.second = '2-digit';
  return new Intl.DateTimeFormat('en-IN', opts).format(new Date(ms)) + ' IST';
}

/* A datetime-local value ("2026-12-24T18:00") read as India wall-clock
   time, converted to epoch millis. Returns NaN when unusable. */
function parseISTDateTimeLocal(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(value || '').trim());
  if (!m) return NaN;
  const utc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  return utc - (5 * 60 + 30) * 60000; // IST is UTC+5:30, no DST
}

/* Scheduled pickup choice from checkout.
   choice: 'asap' | 'in20' | 'in30' | 'custom'; customValue is the
   datetime-local string. A chosen time may be at most 2 minutes in the
   past (clock grace) and at most 24 hours ahead.
   Returns {ok, pickupType, scheduledForMs, error}. */
function validateScheduledPickup(choice, customValue, nowMs) {
  const now = isFinite(nowMs) ? nowMs : Date.now();
  if (choice === 'in20' || choice === 'in30') {
    return { ok: true, pickupType: 'scheduled',
             scheduledForMs: now + (choice === 'in20' ? 20 : 30) * 60000, error: '' };
  }
  if (choice === 'custom') {
    const ms = parseISTDateTimeLocal(customValue);
    if (!isFinite(ms)) {
      return { ok: false, pickupType: 'scheduled', scheduledForMs: null,
               error: 'Please choose the date and time you will reach the cart.' };
    }
    if (ms < now - 2 * 60000) {
      return { ok: false, pickupType: 'scheduled', scheduledForMs: null,
               error: 'That pickup time has already passed. Please choose a time ahead.' };
    }
    if (ms > now + 24 * 3600000) {
      return { ok: false, pickupType: 'scheduled', scheduledForMs: null,
               error: 'Pickup can be scheduled up to 24 hours ahead only.' };
    }
    return { ok: true, pickupType: 'scheduled', scheduledForMs: ms, error: '' };
  }
  return { ok: true, pickupType: 'asap', scheduledForMs: null, error: '' };
}

/* Remove exactly one pending-stamp time (the one being approved or
   rejected) from a list of epoch millis. Returns a new array. */
function removeOnePendingTime(timesMs, targetMs) {
  const list = Array.isArray(timesMs) ? timesMs.slice() : [];
  const idx = list.findIndex(ms => Math.abs(ms - targetMs) < 1000);
  if (idx >= 0) list.splice(idx, 1);
  else if (list.length) list.shift(); // mirror drifted: drop the oldest
  return list;
}

const Pure = {
  SUPER_ADMINS, ORDER_STATUSES, esc, money, normalizeMobile, loginIdToEmail,
  isMobileLogin, makeOrderCode, parseTimeToMinutes, formatTime, shopOpenState,
  couponDiscount, computeBill, toMillis, formatIST, parseISTDateTimeLocal,
  validateScheduledPickup, removeOnePendingTime
};
if (typeof module !== 'undefined' && module.exports) module.exports = Pure;
if (typeof document === 'undefined') return; // node test run: stop here

/* ================= Browser app ================= */

const $ = sel => document.querySelector(sel);
const $$ = sel => Array.from(document.querySelectorAll(sel));

const LOCAL_PHOTOS = [
  [/paneer\s*kurkure/, 'images/paneer-kurkure-momos.jpg'],
  [/kurkure\s*spring/, 'images/kurkure-spring-roll.jpg'],
  [/kurkure/, 'images/kurkure-momos.jpg'],
  [/paneer/, 'images/paneer-momos.jpg'],
  [/veg\s*steam/, 'images/veg-steam-momos.jpg'],
  [/steam\s*momos|momos/, 'images/steam-momos.jpg'],
  [/boiled/, 'images/boiled-egg.jpg'],
  [/bhurji/, 'images/egg-bhurji.jpg'],
  [/omelette|omelet/, 'images/omelette.jpg'],
  [/egg\s*roll/, 'images/egg-roll.jpg'],
  [/chowmein|chow\s*mein|noodle/, 'images/chowmein.jpg'],
  [/burger/, 'images/burger.jpg'],
  [/fries/, 'images/french-fries.jpg'],
  [/spring\s*roll/, 'images/veg-spring-roll.jpg']
];
/* The old site reused one Unsplash photo for several items. When a product
   still carries that (or no photo), fall back to the bundled local photo.
   A custom photo set in the dashboard always wins. */
const REPEATED_OLD_PHOTOS = ['photo-1563245372', 'photo-1525351484163'];
function resolvePhoto(product) {
  const image = String(product.image || '').trim();
  const isOldRepeated = REPEATED_OLD_PHOTOS.some(id => image.includes(id));
  if (image && !isOldRepeated) return image;
  const name = String(product.name || '').toLowerCase();
  for (const [pattern, path] of LOCAL_PHOTOS) if (pattern.test(name)) return path;
  return image;
}

/* Sensible defaults for the known starter items when Firestore fields are
   missing. Editing the item in the dashboard saves real values. */
const KNOWN_DEFAULTS = [
  [/veg\s*steam/, { type: 'veg', description: 'Soft steamed momos with spiced veg filling and fiery chutney.' }],
  [/paneer\s*kurkure/, { type: 'veg', description: 'Crunchy kurkure coating outside, juicy paneer filling inside.' }],
  [/kurkure\s*momos/, { type: 'veg', description: 'Extra crispy coated momos, fried golden and served hot.' }],
  [/paneer\s*momos/, { type: 'veg', description: 'Steamed momos filled with soft spiced paneer.' }],
  [/steam\s*momos/, { type: 'veg', description: 'Classic steamed momos served with spicy red chutney.' }],
  [/boiled/, { type: 'egg', pieces: 1, description: 'Freshly boiled egg with a sprinkle of masala.' }],
  [/bhurji/, { type: 'egg', description: 'Masala egg bhurji tossed with onion, tomato and green chilli.' }],
  [/omelette|omelet/, { type: 'egg', description: 'Fluffy masala omelette made fresh on the tawa.' }],
  [/egg\s*roll/, { type: 'egg', description: 'Paratha roll wrapped around a masala egg layer and crunchy salad.' }],
  [/chowmein|noodle/, { type: 'veg', description: 'Wok-tossed hakka noodles with crunchy vegetables.' }],
  [/burger/, { type: 'veg', description: 'Crispy veg patty burger with tangy sauce and fresh salad.' }],
  [/fries/, { type: 'veg', description: 'Golden crispy french fries with a pinch of peri-peri masala.' }],
  [/spring\s*roll/, { type: 'veg', description: 'Crispy rolls stuffed with seasoned vegetables.' }]
];
function withDefaults(product) {
  const p = Object.assign({}, product);
  const name = String(p.name || '').toLowerCase();
  for (const [pattern, defaults] of KNOWN_DEFAULTS) {
    if (pattern.test(name)) {
      if (!p.type) p.type = defaults.type;
      if (!p.description) p.description = defaults.description;
      if (!p.pieces && defaults.pieces) p.pieces = defaults.pieces;
      break;
    }
  }
  if (!p.pieces) {
    const m = /(\d+)\s*pcs?/i.exec(p.name || '');
    if (m) p.pieces = Number(m[1]);
  }
  p.category = p.category || 'Snacks';
  p.emoji = p.emoji || '🍽️';
  p.active = p.active !== false; // old docs used active; missing means visible
  p.soldOut = p.soldOut === true;
  p.variants = Array.isArray(p.variants)
    ? p.variants.filter(v => v && v.label && Number(v.price) >= 0)
        .map(v => ({ label: String(v.label), price: Number(v.price) || 0, pieces: Number(v.pieces) || 0 }))
    : [];
  return p;
}

/* Starter menu used by the one-tap "Add starter menu" button in the
   dashboard when the products collection is empty. Prices match the
   menu the site launched with. */
const STARTER_MENU = [
  { name: 'Veg Steam Momos', category: 'Momos', emoji: '🥟', type: 'veg', price: 60,
    image: 'images/veg-steam-momos.jpg',
    description: 'Soft steamed momos with spiced veg filling and fiery chutney.',
    variants: [{ label: 'Half Plate', price: 60, pieces: 5 }, { label: 'Full Plate', price: 120, pieces: 10 }] },
  { name: 'Steam Momos', category: 'Momos', emoji: '🥟', type: 'veg', price: 100,
    image: 'images/steam-momos.jpg', description: 'Classic steamed momos served with spicy red chutney.' },
  { name: 'Paneer Momos', category: 'Momos', emoji: '🥟', type: 'veg', price: 130,
    image: 'images/paneer-momos.jpg', description: 'Steamed momos filled with soft spiced paneer.' },
  { name: 'Kurkure Momos', category: 'Momos', emoji: '🥟', type: 'veg', price: 120,
    image: 'images/kurkure-momos.jpg', description: 'Extra crispy coated momos, fried golden and served hot.' },
  { name: 'Paneer Kurkure Momos', category: 'Momos', emoji: '🥟', type: 'veg', price: 150,
    image: 'images/paneer-kurkure-momos.jpg', description: 'Crunchy kurkure coating outside, juicy paneer filling inside.' },
  { name: 'Egg Boiled', category: 'Eggs', emoji: '🥚', type: 'egg', price: 30, pieces: 1,
    image: 'images/boiled-egg.jpg', description: 'Freshly boiled egg with a sprinkle of masala.' },
  { name: 'Egg Bhurji', category: 'Eggs', emoji: '🍳', type: 'egg', price: 60,
    image: 'images/egg-bhurji.jpg', description: 'Masala egg bhurji tossed with onion, tomato and green chilli.' },
  { name: 'Egg Omelette', category: 'Eggs', emoji: '🍳', type: 'egg', price: 40,
    image: 'images/omelette.jpg', description: 'Fluffy masala omelette made fresh on the tawa.' },
  { name: 'Egg Roll', category: 'Rolls', emoji: '🌯', type: 'egg', price: 70,
    image: 'images/egg-roll.jpg', description: 'Paratha roll wrapped around a masala egg layer and crunchy salad.' },
  { name: 'Chowmein', category: 'Snacks', emoji: '🍜', type: 'veg', price: 80,
    image: 'images/chowmein.jpg', description: 'Wok-tossed hakka noodles with crunchy vegetables.' },
  { name: 'Burger', category: 'Snacks', emoji: '🍔', type: 'veg', price: 70,
    image: 'images/burger.jpg', description: 'Crispy veg patty burger with tangy sauce and fresh salad.' },
  { name: 'French Fries', category: 'Snacks', emoji: '🍟', type: 'veg', price: 60,
    image: 'images/french-fries.jpg', description: 'Golden crispy french fries with a pinch of peri-peri masala.' },
  { name: 'Veg Spring Roll', category: 'Snacks', emoji: '🥢', type: 'veg', price: 70,
    image: 'images/veg-spring-roll.jpg', description: 'Crispy rolls stuffed with seasoned vegetables.' },
  { name: 'Kurkure Spring Roll', category: 'Snacks', emoji: '🥢', type: 'veg', price: 80,
    image: 'images/kurkure-spring-roll.jpg', description: 'Extra crunchy spring rolls with seasoned vegetable filling.' }
];

const DEFAULT_SETTINGS = {
  shopName: '', address: '', landmark: '', mapsUrl: '', phone: '', whatsapp: '',
  openTime: '', closeTime: '', openDays: [0, 1, 2, 3, 4, 5, 6], holidayClosed: false,
  deliveryEnabled: false, deliveryCharge: 0, minOrder: 0, prepMinutes: 20, upiId: ''
};

let db = null, auth = null;
let settings = Object.assign({}, DEFAULT_SETTINGS);
let products = [];
let menuLoaded = false, menuError = false;
let selectedCategory = 'All';
let selectedVariants = {}; // productId -> variant index
let cart = [];             // {key, productId, name, variantLabel, price, qty}
let coupon = null;         // {code, type, value}
let currentUser = null, isPartnerUser = false, isSuperAdminUser = false;
let ordersUnsubscribe = null, ordersFirstLoad = true, knownOrderIds = new Set();
let soundOn = true, audioCtx = null;
let activeTab = 'overview';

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
  toast._timer = setTimeout(() => el.classList.add('hidden'), 3200);
}
function serverTime() { return firebase.firestore.FieldValue.serverTimestamp(); }
async function sha256Hex(text) {
  try {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  } catch (err) {
    // Fallback only so tracking still works in odd browsers; not for security.
    let h1 = 0x811c9dc5, h2 = 0x01000193;
    for (let i = 0; i < text.length; i++) {
      h1 = Math.imul(h1 ^ text.charCodeAt(i), 0x01000193) >>> 0;
      h2 = Math.imul(h2 + text.charCodeAt(i), 31) >>> 0;
    }
    return 'fallback-' + h1.toString(16) + h2.toString(16) + text.length;
  }
}
function safeExternalUrl(url) {
  const value = String(url || '').trim();
  return /^https?:\/\//i.test(value) ? value : '';
}

/* ================= Shop settings (public side) ================= */

function applySettings() {
  const s = settings;
  if (s.shopName) {
    $('#brandName').textContent = s.shopName;
    $('#footName').textContent = s.shopName;
    document.title = s.shopName + ' — Fresh Bites';
  }
  const state = shopOpenState(s, new Date());
  const bits = [];
  if (state.known) {
    bits.push('<span class="open-badge ' + (state.open ? 'open' : 'closed') + '">' + esc(state.label) + '</span>');
  }
  if (s.openTime && s.closeTime) {
    bits.push('<span>🕐 ' + esc(formatTime(s.openTime)) + ' – ' + esc(formatTime(s.closeTime)) + '</span>');
  }
  const place = [s.address, s.landmark].filter(Boolean).join(', ');
  if (place) bits.push('<span>📍 ' + esc(place) + '</span>');
  const maps = safeExternalUrl(s.mapsUrl);
  if (maps) bits.push('<a href="' + esc(maps) + '" target="_blank" rel="noopener">Get directions</a>');
  const phone = normalizeMobile(s.phone);
  if (phone) bits.push('<a href="tel:+91' + phone + '">📞 ' + esc(phone) + '</a>');

  const strip = $('#shopStrip');
  if (bits.length) {
    strip.innerHTML = '<div class="shop-strip-inner">' + bits.join('') + '</div>';
    strip.classList.remove('hidden');
  } else {
    strip.classList.add('hidden');
    strip.innerHTML = '';
  }
  $('#footInfo').textContent = place || 'Freshly prepared. Happily served.';

  // One compact floating WhatsApp button (bottom-right, above the mobile
  // bottom nav). Call/directions already live in the shop strip above.
  const actions = [];
  const wa = normalizeMobile(s.whatsapp);
  if (wa) actions.push('<a class="wa" href="https://wa.me/91' + wa + '" target="_blank" rel="noopener" aria-label="Chat on WhatsApp">' +
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3.5a8.5 8.5 0 0 0-7.3 12.8L3.5 20.5l4.3-1.1A8.5 8.5 0 1 0 12 3.5Z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/>' +
    '<path d="M9.2 8.6c.2-.5.5-.5.8-.5h.6c.3 0 .5.2.6.5l.3 1.4c0 .3 0 .5-.2.8l-.5.6a6.4 6.4 0 0 0 2.8 2.8l.6-.5c.3-.2.5-.2.8-.2l1.4.4c.3.1.5.3.5.6v.6c0 .9-.7 1.5-1.6 1.4-4.4-.4-7.9-3.9-8.3-8.3-.1-.9.5-1.6 1.4-1.6h.8Z" fill="currentColor"/></svg></a>');
  $('#floatActions').innerHTML = actions.join('');

  // Delivery option follows the shop setting.
  const deliveryOption = $('#deliveryOption');
  deliveryOption.classList.toggle('hidden', !s.deliveryEnabled);
  if (!s.deliveryEnabled) {
    const pickup = document.querySelector('input[name="fulfilment"][value="Pickup"]');
    if (pickup && !pickup.checked) { pickup.checked = true; onFulfilmentChange(); }
  }
  const upiHint = $('#upiHint');
  if (s.upiId) {
    upiHint.textContent = 'UPI ID: ' + s.upiId + ' (pay at the cart)';
    upiHint.classList.remove('hidden');
  } else upiHint.classList.add('hidden');
  renderBill();
}

function loadSettings() {
  if (!db) { applySettings(); return; }
  db.collection('settings').doc('shop').onSnapshot(doc => {
    settings = Object.assign({}, DEFAULT_SETTINGS, doc.exists ? doc.data() : {});
    applySettings();
  }, err => { console.warn('Settings load failed', err); applySettings(); });
}

/* ================= Menu (public side) ================= */

function visibleProducts() { return products.filter(p => p.active); }

function renderCategories() {
  const cats = ['All'].concat(Array.from(new Set(visibleProducts().map(p => p.category))));
  if (!cats.includes(selectedCategory)) selectedCategory = 'All';
  $('#categories').innerHTML = cats.map(c =>
    '<button type="button" class="chip' + (c === selectedCategory ? ' selected' : '') +
    '" data-cat="' + esc(c) + '">' + esc(c) + '</button>').join('');
  $$('#categories [data-cat]').forEach(btn => {
    btn.onclick = () => { selectedCategory = btn.dataset.cat; renderCategories(); renderMenu(); };
  });
}

function typeDot(type) {
  if (!type) return '';
  const label = type === 'veg' ? 'Veg' : type === 'egg' ? 'Contains egg' : 'Non-veg';
  return '<span class="type-dot ' + esc(type) + '" title="' + label + '" aria-label="' + label + '"></span>';
}

function renderMenu() {
  const grid = $('#menuGrid');
  const stateBox = $('#menuState');
  if (!menuLoaded) {
    grid.innerHTML = '';
    stateBox.innerHTML = '<p>Loading fresh menu…</p>';
    stateBox.classList.remove('hidden');
    return;
  }
  if (menuError || !visibleProducts().length) {
    grid.innerHTML = '';
    const phone = normalizeMobile(settings.phone);
    stateBox.innerHTML =
      '<p><b>Menu is being updated.</b><br>Please try again in a little while' +
      (phone ? ', or call us to order.' : '.') + '</p>' +
      '<button type="button" class="cta" id="menuRetry">Retry</button>' +
      (phone ? ' <a class="cta ghost" href="tel:+91' + phone + '">Call ' + esc(phone) + '</a>' : '');
    stateBox.classList.remove('hidden');
    const retry = $('#menuRetry');
    if (retry) retry.onclick = () => { menuLoaded = false; menuError = false; renderMenu(); loadMenu(); };
    return;
  }
  stateBox.classList.add('hidden');

  const query = $('#search').value.trim().toLowerCase();
  const list = visibleProducts().filter(p =>
    (selectedCategory === 'All' || p.category === selectedCategory) &&
    (!query || p.name.toLowerCase().includes(query) ||
     String(p.description || '').toLowerCase().includes(query)));

  grid.innerHTML = list.map(p => {
    const photo = resolvePhoto(p);
    const variantIndex = Math.min(selectedVariants[p.id] || 0, Math.max(0, p.variants.length - 1));
    const variant = p.variants[variantIndex];
    const price = variant ? variant.price : Number(p.price) || 0;
    const pieces = variant && variant.pieces ? variant.pieces : p.pieces;
    const variantRow = p.variants.length
      ? '<div class="variant-row">' + p.variants.map((v, i) =>
          '<button type="button" class="variant-chip' + (i === variantIndex ? ' selected' : '') +
          '" data-variant="' + esc(p.id) + ':' + i + '">' + esc(v.label) +
          (v.pieces ? ' • ' + v.pieces + ' pcs' : '') + '</button>').join('') + '</div>'
      : '';
    return '<article class="food">' +
      '<div class="foodpic">' +
        (photo
          ? '<img src="' + esc(photo) + '" alt="' + esc(p.name) + '" loading="lazy" width="800" height="600" ' +
            'onerror="this.outerHTML=\'<span class=&quot;emoji-tile&quot;>' + esc(p.emoji) + '</span>\'">'
          : '<span class="emoji-tile">' + esc(p.emoji) + '</span>') +
        (p.soldOut ? '<span class="soldout-tag">SOLD OUT</span>' : '') +
      '</div>' +
      '<div class="foodinfo">' +
        '<span class="cat">' + esc(p.category) + '</span>' +
        '<h3>' + typeDot(p.type) + '<span>' + esc(p.name) + '</span></h3>' +
        (p.description ? '<p class="food-desc">' + esc(p.description) + '</p>' : '') +
        (pieces && !p.variants.length ? '<span class="food-pieces">' + pieces + ' pcs</span>' : '') +
        variantRow +
        '<div class="foodfoot"><b class="price">' + money(price) + '</b>' +
        '<button type="button" class="add-btn" data-add="' + esc(p.id) + '"' +
        (p.soldOut ? ' disabled>Sold out' : '>Add +') + '</button></div>' +
      '</div></article>';
  }).join('') || '<p class="cart-empty">No items match your search.</p>';

  $$('#menuGrid [data-add]').forEach(btn => { btn.onclick = () => addToCart(btn.dataset.add); });
  $$('#menuGrid [data-variant]').forEach(btn => {
    btn.onclick = () => {
      const [id, index] = btn.dataset.variant.split(':');
      selectedVariants[id] = Number(index);
      renderMenu();
    };
  });
}

let menuUnsubscribe = null;
function loadMenu() {
  if (!db) { menuLoaded = true; menuError = true; renderCategories(); renderMenu(); return; }
  if (menuUnsubscribe) menuUnsubscribe();
  // One listener for the whole menu; sorting happens on the phone so old
  // product documents without sortOrder still appear.
  menuUnsubscribe = db.collection('products').limit(200).onSnapshot(snapshot => {
    products = snapshot.docs.map(doc => withDefaults(Object.assign({ id: doc.id }, doc.data())));
    products.sort((a, b) => {
      const orderA = a.sortOrder != null ? Number(a.sortOrder) : 9999;
      const orderB = b.sortOrder != null ? Number(b.sortOrder) : 9999;
      if (orderA !== orderB) return orderA - orderB;
      const timeA = a.createdAt && a.createdAt.toMillis ? a.createdAt.toMillis() : 0;
      const timeB = b.createdAt && b.createdAt.toMillis ? b.createdAt.toMillis() : 0;
      return timeA - timeB;
    });
    menuLoaded = true;
    menuError = false;
    renderCategories();
    renderMenu();
    // Refresh the admin list, but never wipe a form the partner is typing in.
    const typingInPanel = document.activeElement &&
      document.activeElement.closest && document.activeElement.closest('#panel');
    if (isPartnerUser && activeTab === 'menuAdmin' && !typingInPanel) renderMenuAdmin();
  }, err => {
    console.warn('Menu load failed', err);
    menuLoaded = true;
    menuError = true;
    renderCategories();
    renderMenu();
  });
}

/* ================= Cart & ordering ================= */

function currentFulfilment() {
  const checked = document.querySelector('input[name="fulfilment"]:checked');
  return checked ? checked.value : 'Pickup';
}
function addToCart(productId) {
  const product = products.find(p => p.id === productId);
  if (!product || product.soldOut) return;
  const variantIndex = Math.min(selectedVariants[productId] || 0, Math.max(0, product.variants.length - 1));
  const variant = product.variants[variantIndex];
  const key = productId + '|' + (variant ? variant.label : '');
  const existing = cart.find(x => x.key === key);
  if (existing) existing.qty++;
  else cart.push({
    key, productId,
    name: product.name,
    variantLabel: variant ? variant.label : '',
    price: variant ? variant.price : Number(product.price) || 0,
    qty: 1
  });
  renderCart();
  toast(product.name + (variant ? ' (' + variant.label + ')' : '') + ' added to cart');
}
function cartCount() { return cart.reduce((sum, x) => sum + x.qty, 0); }

function renderCart() {
  const count = cartCount();
  $('#cartCount').textContent = count;
  const navBadge = $('#cartCountNav');
  if (navBadge) {
    navBadge.textContent = count;
    navBadge.classList.toggle('hidden', count === 0);
  }
  $('#cartItems').innerHTML = cart.length ? cart.map(x =>
    '<div class="cartrow"><span>' + esc(x.name) +
    (x.variantLabel ? ' <small>(' + esc(x.variantLabel) + ')</small>' : '') +
    '<small>' + money(x.price) + ' × ' + x.qty + ' = ' + money(x.price * x.qty) + '</small></span>' +
    '<span class="qty-ctrl"><button type="button" data-dec="' + esc(x.key) + '" aria-label="Decrease quantity">−</button>' +
    '<b>' + x.qty + '</b>' +
    '<button type="button" data-inc="' + esc(x.key) + '" aria-label="Increase quantity">+</button></span></div>'
  ).join('') : '<p class="cart-empty">Your cart is empty.<br>Add something tasty from the menu.</p>';

  $$('#cartItems [data-inc]').forEach(btn => {
    btn.onclick = () => { cart.find(x => x.key === btn.dataset.inc).qty++; renderCart(); };
  });
  $$('#cartItems [data-dec]').forEach(btn => {
    btn.onclick = () => {
      const item = cart.find(x => x.key === btn.dataset.dec);
      item.qty--;
      if (item.qty <= 0) cart = cart.filter(x => x !== item);
      renderCart();
    };
  });
  renderBill();
}

function renderBill() {
  const box = $('#billBox');
  if (!box) return;
  const bill = computeBill(cart, coupon, currentFulfilment(), settings);
  const rows = ['<div class="bill-row"><span>Subtotal</span><span>' + money(bill.subtotal) + '</span></div>'];
  if (bill.discount) {
    rows.push('<div class="bill-row discount"><span>Promo ' + esc(coupon.code) + '</span><span>−' + money(bill.discount) + '</span></div>');
  }
  if (currentFulfilment() === 'Delivery') {
    rows.push('<div class="bill-row"><span>Delivery charge</span><span>' +
      (bill.deliveryCharge ? money(bill.deliveryCharge) : 'Free') + '</span></div>');
    if (bill.belowMinimum) {
      rows.push('<div class="bill-row" style="color:#b3261e"><span>Minimum delivery order</span><span>' +
        money(bill.minOrder) + '</span></div>');
    }
  }
  rows.push('<div class="bill-row grand"><span>Total</span><span>' + money(bill.total) + '</span></div>');
  box.innerHTML = rows.join('');
}

function openCart(show) {
  $('#cartDrawer').classList.toggle('open', show);
  $('#shade').classList.toggle('show', show);
}
function onFulfilmentChange() {
  const delivery = currentFulfilment() === 'Delivery';
  $('#deliveryFields').classList.toggle('hidden', !delivery);
  // Scheduled time is a pickup feature; delivery stays as-soon-as-possible.
  const pickupChoice = $('#pickupTimeChoice');
  if (pickupChoice) pickupChoice.classList.toggle('hidden', delivery);
  renderBill();
}

/* Current scheduled-pickup selection from checkout (pickup orders only). */
function currentPickupSchedule() {
  if (currentFulfilment() === 'Delivery') {
    return { ok: true, pickupType: 'asap', scheduledForMs: null, error: '' };
  }
  const checked = document.querySelector('input[name="pickupWhen"]:checked');
  const choice = checked ? checked.value : 'asap';
  const custom = $('#pickupDateTime') ? $('#pickupDateTime').value : '';
  return validateScheduledPickup(choice, custom, Date.now());
}
function onPickupWhenChange() {
  const checked = document.querySelector('input[name="pickupWhen"]:checked');
  const choice = checked ? checked.value : 'asap';
  const input = $('#pickupDateTime');
  const hint = $('#pickupHint');
  if (input) input.classList.toggle('hidden', choice !== 'custom');
  if (!hint) return;
  const schedule = currentPickupSchedule();
  if (schedule.pickupType === 'scheduled' && schedule.ok) {
    hint.textContent = '⏰ Your order will be kept ready for pickup at ' +
      formatIST(schedule.scheduledForMs, false) + '.';
    hint.classList.remove('hidden');
  } else if (choice === 'custom' && input && input.value && !schedule.ok) {
    hint.textContent = schedule.error;
    hint.classList.remove('hidden');
  } else {
    hint.classList.add('hidden');
  }
}

async function applyCoupon() {
  const code = $('#couponCode').value.trim().toUpperCase();
  const message = $('#couponMessage');
  message.className = 'form-msg';
  if (!code) { message.textContent = 'Type a promo code first.'; return; }
  if (!db) { message.textContent = 'Could not check the code. Try again.'; return; }
  try {
    const snapshot = await db.collection('coupons')
      .where('code', '==', code).where('active', '==', true).limit(1).get();
    if (snapshot.empty) {
      coupon = null;
      message.className = 'form-msg error';
      message.textContent = 'This promo code is not valid.';
    } else {
      const data = snapshot.docs[0].data();
      coupon = { code, type: data.type, value: data.value, percent: data.percent };
      message.textContent = 'Promo applied 🎉';
    }
  } catch (err) {
    coupon = null;
    message.className = 'form-msg error';
    message.textContent = 'Could not check the code. Try again.';
  }
  renderCart();
}

function orderWhatsAppLink(order) {
  const wa = normalizeMobile(settings.whatsapp);
  if (!wa) return '';
  const lines = [
    'Hello MOMO BUS! My order ' + order.orderCode + ':',
    ...order.items.map(i => '• ' + i.name + (i.variantLabel ? ' (' + i.variantLabel + ')' : '') +
      ' × ' + i.qty + ' — ' + money(i.price * i.qty)),
    'Total: ' + money(order.total) + ' (' + order.payment + ')',
    order.fulfilment === 'Delivery'
      ? 'Delivery to: ' + order.address + (order.landmark ? ', ' + order.landmark : '')
      : (order.pickupType === 'scheduled' && order.scheduledFor
          ? 'Scheduled pickup at ' + formatIST(order.scheduledFor, false) + ' — please keep it ready'
          : 'Pickup from cart'),
    'Name: ' + order.name + ', Mobile: ' + order.phone
  ];
  return 'https://wa.me/91' + wa + '?text=' + encodeURIComponent(lines.join('\n'));
}

function showOrderSuccess(order) {
  $('#cartBody').classList.add('hidden');
  const box = $('#orderSuccess');
  const prep = Math.max(0, Number(settings.prepMinutes) || 0);
  const waLink = orderWhatsAppLink(order);
  box.innerHTML =
    '<div class="success-box">' +
      '<div class="success-tick">✓</div>' +
      '<h3>Order placed!</h3>' +
      '<p class="muted">Show this code at the cart. We may call you to confirm.</p>' +
      '<div class="order-code">' + esc(order.orderCode) + '</div>' +
      '<div class="bill success-summary">' +
        order.items.map(i => '<div class="bill-row"><span>' + esc(i.name) +
          (i.variantLabel ? ' (' + esc(i.variantLabel) + ')' : '') + ' × ' + i.qty +
          '</span><span>' + money(i.price * i.qty) + '</span></div>').join('') +
        (order.discount ? '<div class="bill-row discount"><span>Promo</span><span>−' + money(order.discount) + '</span></div>' : '') +
        (order.deliveryCharge ? '<div class="bill-row"><span>Delivery</span><span>' + money(order.deliveryCharge) + '</span></div>' : '') +
        '<div class="bill-row grand"><span>Total (' + esc(order.payment) + ')</span><span>' + money(order.total) + '</span></div>' +
      '</div>' +
      '<p class="muted">' + esc(order.fulfilment) +
        (order.pickupType === 'scheduled' && order.scheduledFor
          ? ' • ⏰ Pickup at ' + esc(formatIST(order.scheduledFor, false))
          : (prep ? ' • Ready in about ' + prep + ' minutes' : '')) + '</p>' +
      '<div class="success-actions">' +
        (waLink ? '<a class="wa-btn" target="_blank" rel="noopener" href="' + esc(waLink) + '">Send order on WhatsApp</a>' : '') +
        '<button type="button" class="cta ghost" id="successTrack">Track this order</button>' +
        '<button type="button" class="cta" id="successDone">Done</button>' +
      '</div>' +
    '</div>';
  box.classList.remove('hidden');
  $('#successDone').onclick = () => {
    box.classList.add('hidden');
    $('#cartBody').classList.remove('hidden');
    openCart(false);
  };
  $('#successTrack').onclick = () => {
    box.classList.add('hidden');
    $('#cartBody').classList.remove('hidden');
    openCart(false);
    openTrack(order.orderCode, order.phone);
  };
}

async function placeOrder(event) {
  event.preventDefault();
  const form = event.target;
  const message = $('#orderMessage');
  const button = $('#placeOrderBtn');
  message.textContent = '';
  const data = new FormData(form);
  const name = String(data.get('name') || '').trim();
  const phone = normalizeMobile(data.get('phone'));
  const fulfilment = currentFulfilment();
  const address = String(data.get('address') || '').trim();
  const landmark = String(data.get('landmark') || '').trim();
  const payment = String(data.get('payment') || 'Cash');
  const note = String(data.get('note') || '').trim();

  if (!cart.length) { message.textContent = 'Your cart is empty. Add items first.'; return; }
  if (name.length < 2) { message.textContent = 'Please write your name.'; return; }
  if (!phone) { message.textContent = 'Please write a correct 10-digit mobile number.'; return; }
  if (fulfilment === 'Delivery' && !settings.deliveryEnabled) {
    message.textContent = 'Delivery is not available right now. Please choose Pickup.'; return;
  }
  if (fulfilment === 'Delivery' && address.length < 8) {
    message.textContent = 'Please write your full delivery address.'; return;
  }
  const schedule = currentPickupSchedule();
  if (!schedule.ok) { message.textContent = schedule.error; return; }
  const bill = computeBill(cart, coupon, fulfilment, settings);
  if (bill.belowMinimum) {
    message.textContent = 'Minimum delivery order is ' + money(bill.minOrder) + '. Please add a little more.';
    return;
  }
  if (!db) { message.textContent = 'Ordering is not connected right now. Please call the cart.'; return; }

  button.disabled = true;
  button.textContent = 'Placing order…';
  const phoneHash = await sha256Hex(phone);
  const items = cart.map(x => ({
    productId: x.productId, name: x.name, variantLabel: x.variantLabel,
    price: x.price, qty: x.qty
  }));

  // Order + public status doc are written together. If the random code
  // collides with an existing one, retry with a fresh code.
  let placed = null;
  for (let attempt = 0; attempt < 3 && !placed; attempt++) {
    const orderCode = makeOrderCode();
    const order = {
      orderCode, name, phone, note, items,
      subtotal: bill.subtotal, discount: bill.discount,
      deliveryCharge: bill.deliveryCharge, total: bill.total,
      coupon: coupon ? coupon.code : null,
      fulfilment, address: fulfilment === 'Delivery' ? address : '',
      landmark: fulfilment === 'Delivery' ? landmark : '',
      pickupType: schedule.pickupType,
      scheduledFor: schedule.scheduledForMs ? new Date(schedule.scheduledForMs) : null,
      payment, status: 'Pending', source: 'website', createdAt: serverTime()
    };
    try {
      const batch = db.batch();
      batch.set(db.collection('orders').doc(), order);
      batch.set(db.collection('orderStatus').doc(orderCode), {
        status: 'Pending', total: bill.total, phoneHash,
        pickupType: schedule.pickupType,
        scheduledFor: schedule.scheduledForMs ? new Date(schedule.scheduledForMs) : null,
        createdAt: serverTime(), updatedAt: serverTime()
      });
      await batch.commit();
      placed = order;
    } catch (err) {
      console.warn('Order attempt failed', err);
    }
  }
  button.disabled = false;
  button.textContent = 'Place order';

  if (!placed) {
    message.textContent = 'Order could not be sent. Check your internet and try again.';
    return;
  }
  cart = [];
  coupon = null;
  $('#couponCode').value = '';
  $('#couponMessage').textContent = '';
  form.reset();
  onFulfilmentChange();
  onPickupWhenChange();
  renderCart();
  showOrderSuccess(placed);
}

/* ================= Order tracking ================= */

function openTrack(code, phone) {
  $('#trackModal').classList.remove('hidden');
  if (code) $('#trackForm').code.value = code;
  if (phone) $('#trackForm').phone.value = phone;
  if (code && phone) checkTracking();
}
function closeTrack() { $('#trackModal').classList.add('hidden'); }

async function checkTracking() {
  const form = $('#trackForm');
  const message = $('#trackMessage');
  const result = $('#trackResult');
  const code = String(form.code.value || '').trim().toUpperCase();
  const phone = normalizeMobile(form.phone.value);
  message.className = 'form-msg error';
  result.innerHTML = '';
  if (!/^MB-[A-Z0-9]{8}$/.test(code)) { message.textContent = 'Please write the full order code, like MB-AB12CD34.'; return; }
  if (!phone) { message.textContent = 'Please write the 10-digit mobile number used in the order.'; return; }
  if (!db) { message.textContent = 'Tracking is not connected right now.'; return; }
  message.className = 'form-msg';
  message.textContent = 'Checking…';
  try {
    const doc = await db.collection('orderStatus').doc(code).get();
    if (!doc.exists) { message.className = 'form-msg error'; message.textContent = 'No order found with this code.'; return; }
    const data = doc.data();
    const phoneHash = await sha256Hex(phone);
    if (data.phoneHash !== phoneHash) {
      message.className = 'form-msg error';
      message.textContent = 'This mobile number does not match the order.';
      return;
    }
    message.textContent = '';
    if (data.status === 'Cancelled') {
      result.innerHTML = '<div class="track-cancelled">This order was cancelled.<br>' +
        '<span style="font-weight:600">Please call the cart if this looks wrong.</span></div>';
      return;
    }
    const steps = ['Pending', 'Preparing', 'Ready', 'Completed'];
    const icons = ['🧾', '👨‍🍳', '🛎️', '✅'];
    const current = Math.max(0, steps.indexOf(data.status));
    result.innerHTML =
      '<p style="text-align:center"><b>' + esc(code) + '</b> • Total ' + money(data.total) + '</p>' +
      (data.pickupType === 'scheduled' && data.scheduledFor
        ? '<p class="scheduled-line">⏰ Pickup at ' + esc(formatIST(data.scheduledFor, false)) + '</p>'
        : '') +
      '<div class="track-steps">' + steps.map((step, i) =>
        '<div class="track-step' + (i <= current ? ' done' : '') + '"><i>' + icons[i] + '</i>' + step + '</div>'
      ).join('') + '</div>' +
      '<p class="muted" style="text-align:center">' +
      (data.status === 'Ready' ? 'Your order is ready. Please collect it from the cart.' :
       data.status === 'Completed' ? 'Order completed. Thank you, visit again!' :
       'We are on it. This page shows the latest status when you check again.') + '</p>';
  } catch (err) {
    message.className = 'form-msg error';
    message.textContent = 'Could not check status. Try again.';
  }
}

/* ================= Loyalty stamp (public) ================= */

async function requestStamp(event) {
  event.preventDefault();
  const form = event.target;
  const message = $('#stampMessage');
  const data = new FormData(form);
  const name = String(data.get('name') || '').trim();
  const phone = normalizeMobile(data.get('phone'));
  message.className = 'form-msg error';
  if (name.length < 2) { message.textContent = 'Please write your name.'; return; }
  if (!phone) { message.textContent = 'Please write a correct 10-digit mobile number.'; return; }
  if (!db) { message.textContent = 'Could not send the request. Try again.'; return; }
  try {
    // Request + pending mirror on the customer's stamp card are written
    // together, so the customer can see this pending stamp (with its
    // exact IST time) on stamp.html straight away.
    const now = new Date();
    await db.runTransaction(async tx => {
      const cardRef = db.collection('stampCards').doc(phone);
      const cardSnap = await tx.get(cardRef);
      const card = cardSnap.exists ? cardSnap.data() : {};
      const pendingTimes = Array.isArray(card.pendingTimes) ? card.pendingTimes.slice() : [];
      const pendingCount = (Number.isInteger(card.pendingCount)
        ? card.pendingCount : pendingTimes.length) + 1;
      if (pendingCount > 50) throw new Error('too-many-pending');
      pendingTimes.push(now);
      tx.set(db.collection('stampRequests').doc(), {
        name, phone, status: 'Pending', createdAt: now
      });
      tx.set(cardRef, {
        phone,
        stamps: Math.max(0, Math.floor(Number(card.stamps) || 0)),
        pendingCount, pendingTimes, updatedAt: now
      }, { merge: true });
    });
    message.className = 'form-msg';
    message.textContent = 'Stamp request sent! 🎉 It is now pending approval — see it under My Stamps.';
    form.reset();
  } catch (err) {
    message.textContent = err && err.message === 'too-many-pending'
      ? 'Many stamp requests are already pending for this number. Please wait for approval.'
      : 'Could not send the request. Try again.';
  }
}

/* ================= Partner auth ================= */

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
  isSuperAdminUser = SUPER_ADMINS.includes(email);
  if (isSuperAdminUser) return true;
  try {
    const doc = await db.collection('partners').doc(email).get();
    return doc.exists && doc.data().active !== false;
  } catch (err) {
    console.warn('Partner check failed', err);
    return false;
  }
}

function showDashboard(show) {
  $('#loginBox').classList.toggle('hidden', show);
  $('#dashboard').classList.toggle('hidden', !show);
  // Hisab bottom-nav item: partner-only, customers never see it.
  const hisabNav = $('#hisabNav');
  if (hisabNav) hisabNav.classList.toggle('hidden', !show);
  if (show) {
    $('#partnersTabBtn').classList.toggle('hidden', !isSuperAdminUser);
    $('#dashUser').textContent = 'Signed in as ' + (currentUser ? currentUser.email : '') +
      (isSuperAdminUser ? ' (main partner)' : '');
    startOrdersListener();
    showTab(activeTab === 'partners' && !isSuperAdminUser ? 'overview' : activeTab);
  } else {
    stopOrdersListener();
  }
}

async function handleLogin(event) {
  event.preventDefault();
  const form = event.target;
  const message = $('#loginMessage');
  const button = $('#loginBtn');
  const email = loginIdToEmail(form.loginId.value);
  const password = form.password.value;
  message.textContent = '';
  if (!email) { message.textContent = 'Please write a correct email or 10-digit mobile number.'; return; }
  if (!password) { message.textContent = 'Please write your password.'; return; }
  if (!auth) { message.textContent = 'Login is not connected right now.'; return; }
  button.disabled = true;
  button.textContent = 'Signing in…';
  try {
    // Login once, stay logged in on this phone (Hisab Kitab ask).
    await auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL);
    await auth.signInWithEmailAndPassword(email, password);
    // onAuthStateChanged checks partner access and opens the dashboard.
  } catch (err) {
    message.textContent = friendlyAuthError(err);
  }
  button.disabled = false;
  button.textContent = 'Sign in';
}

async function handleForgotPassword() {
  const form = $('#loginForm');
  const message = $('#loginMessage');
  const raw = form.loginId.value;
  message.className = 'form-msg error';
  if (isMobileLogin(raw)) {
    message.textContent = 'Mobile-number logins cannot reset by email. Ask the main partner to set a new password in Firebase.';
    return;
  }
  const email = loginIdToEmail(raw);
  if (!email) { message.textContent = 'Write your partner email above first, then tap Forgot password.'; return; }
  try {
    await auth.sendPasswordResetEmail(email);
    message.className = 'form-msg';
    message.textContent = 'Password reset email sent to ' + email + '. Check your inbox.';
  } catch (err) {
    message.textContent = friendlyAuthError(err);
  }
}

function initAuth() {
  if (!auth) return;
  auth.onAuthStateChanged(async user => {
    currentUser = user;
    if (!user) {
      isPartnerUser = false;
      isSuperAdminUser = false;
      showDashboard(false);
      return;
    }
    isPartnerUser = await checkPartnerAccess(user);
    if (!isPartnerUser) {
      $('#loginMessage').className = 'form-msg error';
      $('#loginMessage').textContent =
        'This account is not approved as a partner yet. Ask the main partner to add you in the Partners tab, then sign in again.';
      showDashboard(false);
      auth.signOut().catch(() => {}); // fail closed; fresh sign-in after approval
      return;
    }
    $('#loginMessage').textContent = '';
    showDashboard(true);
  });
}

/* ================= Dashboard shell ================= */

function showTab(tab) {
  activeTab = tab;
  $$('#dashTabs button').forEach(btn => btn.classList.toggle('selected', btn.dataset.tab === tab));
  const panel = $('#panel');
  if (tab === 'overview') renderOverview(panel);
  else if (tab === 'orders') renderOrders(panel);
  else if (tab === 'menuAdmin') renderMenuAdmin();
  else if (tab === 'coupons') renderCouponsAdmin(panel);
  else if (tab === 'loyaltyAdmin') renderLoyaltyAdmin(panel);
  else if (tab === 'accounting') renderAccounting(panel);
  else if (tab === 'shopSettings') renderShopSettings(panel);
  else if (tab === 'partners') renderPartnersAdmin(panel);
}

function renderOverview(panel) {
  const state = shopOpenState(settings, new Date());
  panel.innerHTML =
    '<div class="panel-card"><h3>Welcome to MOMO BUS 👋</h3>' +
    '<p class="muted">Manage customer orders, menu, coupons, loyalty stamps, accounting and shop settings from the tabs above.</p>' +
    '<p><a class="cta" style="display:inline-block;text-decoration:none" href="hisab.html">Hisab Kitab kholo</a></p>' +
    '<div class="stats">' +
      '<div>Shop status<b>' + (state.known ? esc(state.label) : 'Timing not set') + '</b></div>' +
      '<div>Menu items<b>' + visibleProducts().length + ' visible</b></div>' +
      '<div>Delivery<b>' + (settings.deliveryEnabled ? 'On' : 'Off') + '</b></div>' +
    '</div>' +
    (!settings.address && !settings.phone
      ? '<p class="form-msg error">First-time setup: open <b>Shop Settings</b> and fill address, timing, phone and WhatsApp. ' +
        'If the menu is empty, open <b>Menu</b> and tap “Add starter menu”.</p>'
      : '') +
    '</div>';
}

/* ================= Dashboard: orders ================= */

let latestOrders = [];

function beepNewOrder() {
  if (!soundOn) return;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    [880, 1174].forEach((freq, i) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.frequency.value = freq;
      osc.type = 'sine';
      gain.gain.setValueAtTime(0.001, audioCtx.currentTime + i * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.22, audioCtx.currentTime + i * 0.16 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + i * 0.16 + 0.15);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(audioCtx.currentTime + i * 0.16);
      osc.stop(audioCtx.currentTime + i * 0.16 + 0.16);
    });
  } catch (err) { /* sound is a bonus; never break ordering */ }
}

function startOrdersListener() {
  if (!db || ordersUnsubscribe) return;
  ordersFirstLoad = true;
  knownOrderIds = new Set();
  ordersUnsubscribe = db.collection('orders')
    .orderBy('createdAt', 'desc').limit(50)
    .onSnapshot(snapshot => {
      latestOrders = snapshot.docs.map(doc => Object.assign({ id: doc.id }, doc.data()));
      const pending = latestOrders.filter(o => o.status === 'Pending').length;
      const badge = $('#pendingBadge');
      badge.textContent = pending;
      badge.classList.toggle('hidden', pending === 0);

      const freshIds = latestOrders.map(o => o.id).filter(id => !knownOrderIds.has(id));
      if (!ordersFirstLoad && freshIds.length) {
        beepNewOrder();
        toast('🔔 New order received!');
        freshIds.forEach(id => knownOrderIds.add(id));
        if (activeTab === 'orders') renderOrders($('#panel'), freshIds);
      } else {
        freshIds.forEach(id => knownOrderIds.add(id));
        if (activeTab === 'orders') renderOrders($('#panel'));
      }
      ordersFirstLoad = false;
    }, err => console.warn('Orders listener failed', err));
}
function stopOrdersListener() {
  if (ordersUnsubscribe) { ordersUnsubscribe(); ordersUnsubscribe = null; }
  latestOrders = [];
}

function formatOrderTime(order) {
  return order.createdAt ? formatIST(order.createdAt) : '';
}
function isScheduledOrder(order) {
  return order.pickupType === 'scheduled' && isFinite(toMillis(order.scheduledFor));
}

function renderOrders(panel, highlightIds) {
  const highlight = new Set(highlightIds || []);
  if (!latestOrders.length) {
    panel.innerHTML = '<div class="panel-card"><h3>Customer orders</h3>' +
      '<p class="muted">No orders yet. New orders will appear here automatically with a sound.</p></div>';
    return;
  }
  // Active scheduled pickups first (earliest pickup first) so a
  // "ready by 6 PM" order is never buried; everything else newest first.
  const sortedOrders = latestOrders.slice().sort((a, b) => {
    const aSched = isScheduledOrder(a) && ['Pending', 'Preparing'].includes(a.status);
    const bSched = isScheduledOrder(b) && ['Pending', 'Preparing'].includes(b.status);
    if (aSched && bSched) return toMillis(a.scheduledFor) - toMillis(b.scheduledFor);
    if (aSched) return -1;
    if (bSched) return 1;
    return toMillis(b.createdAt) - toMillis(a.createdAt);
  });
  panel.innerHTML = '<div class="panel-card"><h3>Customer orders</h3>' +
    '<p class="muted">Latest 50 orders. Scheduled pickups come first. Change the status and the customer can see it in Track Order.</p></div>' +
    sortedOrders.map(order => {
      const phone = normalizeMobile(order.phone);
      const items = (order.items || []).map(i =>
        esc(i.name) + (i.variantLabel ? ' (' + esc(i.variantLabel) + ')' : '') +
        ' × ' + (Number(i.qty) || 0)).join(', ');
      return '<article class="order-card' + (highlight.has(order.id) ? ' new-order' : '') +
        (isScheduledOrder(order) ? ' scheduled-order' : '') + '">' +
        '<div class="order-top"><b>' + esc(order.name || 'Customer') + '</b>' +
        '<span class="status-pill ' + esc(order.status || 'Pending') + '">' + esc(order.status || 'Pending') + '</span></div>' +
        (isScheduledOrder(order)
          ? '<p class="scheduled-badge">⏰ Scheduled pickup ' +
            esc(formatIST(order.scheduledFor, false)) + '</p>'
          : '') +
        '<p class="order-items">' + items + '</p>' +
        '<div class="order-meta">' +
          (order.orderCode ? '<span>Code: <b>' + esc(order.orderCode) + '</b></span>' : '') +
          '<span>' + esc(order.fulfilment || 'Pickup') + ' • ' + esc(order.payment || 'Cash') +
            ' • Total <b>' + money(order.total) + '</b>' +
            (order.discount ? ' (promo −' + money(order.discount) + ')' : '') +
            (order.deliveryCharge ? ' (delivery ' + money(order.deliveryCharge) + ')' : '') + '</span>' +
          (order.address ? '<span>📍 ' + esc(order.address) + (order.landmark ? ', ' + esc(order.landmark) : '') + '</span>' : '') +
          (order.note ? '<span>📝 ' + esc(order.note) + '</span>' : '') +
          '<span>' + esc(formatOrderTime(order)) + '</span>' +
        '</div>' +
        '<div class="order-actions">' +
          '<select data-order-status="' + esc(order.id) + '" aria-label="Order status">' +
            ORDER_STATUSES.map(status =>
              '<option' + (order.status === status ? ' selected' : '') + '>' + status + '</option>').join('') +
          '</select>' +
          (phone ? '<a class="small-btn" href="tel:+91' + phone + '">📞 Call</a>' +
                   '<a class="small-btn" target="_blank" rel="noopener" href="https://wa.me/91' + phone +
                   '?text=' + encodeURIComponent('Hello ' + (order.name || '') + ', this is MOMO BUS about your order ' +
                     (order.orderCode || '') + '.') + '">💬 WhatsApp</a>' : '') +
        '</div></article>';
    }).join('');

  $$('#panel [data-order-status]').forEach(select => {
    select.onchange = async () => {
      const order = latestOrders.find(o => o.id === select.dataset.orderStatus);
      const status = select.value;
      try {
        await db.collection('orders').doc(order.id).update({ status });
        if (order.orderCode) {
          const phoneHash = await sha256Hex(normalizeMobile(order.phone) || String(order.phone || ''));
          await db.collection('orderStatus').doc(order.orderCode).set({
            status, total: Number(order.total) || 0, phoneHash, updatedAt: serverTime()
          }, { merge: true });
        }
        toast('Order marked ' + status);
      } catch (err) {
        toast('Could not update status. Try again.');
        renderOrders(panel);
      }
    };
  });
}

/* ================= Dashboard: menu manager ================= */

let editingProductId = null; // null = adding a new item

function productFormHtml(p) {
  const v1 = p.variants[0] || { label: '', price: '', pieces: '' };
  const v2 = p.variants[1] || { label: '', price: '', pieces: '' };
  return '<form id="productForm" class="adminform">' +
    '<label>Item name<input name="name" required value="' + esc(p.name) + '" placeholder="e.g. Veg Steam Momos"></label>' +
    '<label>Price ₹<input name="price" type="number" min="0" step="1" required value="' + esc(p.price) + '"></label>' +
    '<label>Category<input name="category" required value="' + esc(p.category) + '" placeholder="Momos / Eggs / Rolls / Snacks / new name"></label>' +
    '<label>Type<select name="type">' +
      '<option value=""' + (!p.type ? ' selected' : '') + '>Not marked</option>' +
      '<option value="veg"' + (p.type === 'veg' ? ' selected' : '') + '>🟢 Veg</option>' +
      '<option value="egg"' + (p.type === 'egg' ? ' selected' : '') + '>🟠 Contains egg</option>' +
      '<option value="nonveg"' + (p.type === 'nonveg' ? ' selected' : '') + '>🔴 Non-veg</option>' +
    '</select></label>' +
    '<label class="wide">Description<input name="description" value="' + esc(p.description || '') + '" placeholder="One tasty line about this item"></label>' +
    '<label>Pieces (optional)<input name="pieces" type="number" min="0" step="1" value="' + esc(p.pieces || '') + '"></label>' +
    '<label>Emoji (photo fallback)<input name="emoji" value="' + esc(p.emoji || '🍽️') + '" maxlength="4"></label>' +
    '<label class="wide">Photo URL or repo path<input name="image" value="' + esc(p.image || '') + '" placeholder="images/veg-steam-momos.jpg or https://…"></label>' +
    '<p class="muted wide" style="margin:0">Photos bundled with the site live in the repo <b>images/</b> folder — ' +
      'write the path like <b>images/burger.jpg</b>. A full https photo link also works. Leave empty to auto-pick a bundled photo by item name.</p>' +
    '<label class="check wide"><input type="checkbox" name="useVariants"' + (p.variants.length ? ' checked' : '') + '> This item has half / full variants</label>' +
    '<label>Variant 1 label<input name="v1label" value="' + esc(v1.label) + '" placeholder="Half Plate"></label>' +
    '<label>Variant 1 price ₹ / pieces<span style="display:flex;gap:6px">' +
      '<input name="v1price" type="number" min="0" value="' + esc(v1.price) + '" placeholder="60">' +
      '<input name="v1pieces" type="number" min="0" value="' + esc(v1.pieces) + '" placeholder="5 pcs"></span></label>' +
    '<label>Variant 2 label<input name="v2label" value="' + esc(v2.label) + '" placeholder="Full Plate"></label>' +
    '<label>Variant 2 price ₹ / pieces<span style="display:flex;gap:6px">' +
      '<input name="v2price" type="number" min="0" value="' + esc(v2.price) + '" placeholder="120">' +
      '<input name="v2pieces" type="number" min="0" value="' + esc(v2.pieces) + '" placeholder="10 pcs"></span></label>' +
    '<label class="check"><input type="checkbox" name="active"' + (p.active ? ' checked' : '') + '> Visible on menu</label>' +
    '<label class="check"><input type="checkbox" name="soldOut"' + (p.soldOut ? ' checked' : '') + '> Sold out (shown, cannot order)</label>' +
    '<div class="wide" style="display:flex;gap:8px;flex-wrap:wrap">' +
      '<button class="cta" type="submit">' + (editingProductId ? 'Save changes' : 'Add item') + '</button>' +
      (editingProductId ? '<button class="small-btn" type="button" id="cancelEdit">Cancel edit</button>' : '') +
    '</div>' +
    '<p id="productMessage" class="form-msg wide" aria-live="polite"></p>' +
  '</form>';
}

function renderMenuAdmin() {
  if (activeTab !== 'menuAdmin') return;
  const panel = $('#panel');
  const editing = editingProductId ? products.find(p => p.id === editingProductId) : null;
  const blank = withDefaults({ name: '', price: '', category: 'Momos', image: '', emoji: '🥟', active: true });
  const missingStarters = STARTER_MENU.filter(item =>
    !products.some(p => p.name.toLowerCase() === item.name.toLowerCase()));

  panel.innerHTML =
    '<div class="panel-card"><h3>' + (editing ? 'Edit item' : 'Add menu item') + '</h3>' +
      productFormHtml(editing || blank) + '</div>' +
    (missingStarters.length
      ? '<div class="panel-card"><h3>Starter menu</h3>' +
        '<p class="muted">' + missingStarters.length + ' starter items are not in the menu yet. ' +
        'Add them in one tap with photos, descriptions and half/full variants. Prices can be edited after.</p>' +
        '<button class="cta" type="button" id="seedMenu">Add starter menu (' + missingStarters.length + ' items)</button></div>'
      : '') +
    '<div class="panel-card"><h3>All items (' + products.length + ')</h3>' +
      (products.length ? products.map((p, index) => {
        const photo = resolvePhoto(p);
        return '<div class="admin-row"><div class="row-main">' +
          (photo ? '<img src="' + esc(photo) + '" alt="" loading="lazy" onerror="this.remove()">' : '') +
          '<span><b>' + esc(p.name) + '</b>' +
          '<small>' + esc(p.category) + ' • ' +
            (p.variants.length
              ? p.variants.map(v => esc(v.label) + ' ' + money(v.price)).join(' / ')
              : money(p.price)) +
            (!p.active ? ' • Hidden' : '') + (p.soldOut ? ' • Sold out' : '') + '</small></span></div>' +
          '<div class="row-btns">' +
            '<button type="button" data-move="' + esc(p.id) + ':-1" ' + (index === 0 ? 'disabled' : '') + '>↑</button>' +
            '<button type="button" data-move="' + esc(p.id) + ':1" ' + (index === products.length - 1 ? 'disabled' : '') + '>↓</button>' +
            '<button type="button" data-edit="' + esc(p.id) + '">Edit</button>' +
            '<button type="button" class="danger" data-delete="' + esc(p.id) + '">Delete</button>' +
          '</div></div>';
      }).join('') : '<p class="muted">No items in Firestore yet. Use “Add starter menu” above.</p>') +
    '</div>';

  $('#productForm').onsubmit = saveProduct;
  const cancel = $('#cancelEdit');
  if (cancel) cancel.onclick = () => { editingProductId = null; renderMenuAdmin(); };
  const seed = $('#seedMenu');
  if (seed) seed.onclick = () => seedStarterMenu(missingStarters, seed);

  $$('#panel [data-edit]').forEach(btn => {
    btn.onclick = () => {
      editingProductId = btn.dataset.edit;
      renderMenuAdmin();
      $('#panel').scrollIntoView({ behavior: 'smooth' });
    };
  });
  $$('#panel [data-delete]').forEach(btn => {
    btn.onclick = async () => {
      if (btn.dataset.armed !== 'yes') {
        btn.dataset.armed = 'yes';
        btn.textContent = 'Tap again to delete';
        setTimeout(() => { btn.dataset.armed = ''; btn.textContent = 'Delete'; }, 3500);
        return;
      }
      try {
        await db.collection('products').doc(btn.dataset.delete).delete();
        if (editingProductId === btn.dataset.delete) editingProductId = null;
        toast('Item deleted');
      } catch (err) { toast('Could not delete. Try again.'); }
    };
  });
  $$('#panel [data-move]').forEach(btn => {
    btn.onclick = async () => {
      const [id, deltaRaw] = btn.dataset.move.split(':');
      const index = products.findIndex(p => p.id === id);
      const other = index + Number(deltaRaw);
      if (index < 0 || other < 0 || other >= products.length) return;
      // Rewrite sortOrder for the whole list so old docs get a stable order.
      const reordered = products.slice();
      const [moved] = reordered.splice(index, 1);
      reordered.splice(other, 0, moved);
      try {
        const batch = db.batch();
        reordered.forEach((p, i) => {
          if (Number(p.sortOrder) !== i) {
            batch.update(db.collection('products').doc(p.id), { sortOrder: i });
          }
        });
        await batch.commit();
      } catch (err) { toast('Could not reorder. Try again.'); }
    };
  });
}

async function seedStarterMenu(missing, button) {
  button.disabled = true;
  button.textContent = 'Adding…';
  try {
    const batch = db.batch();
    missing.forEach((item, i) => {
      const ref = db.collection('products').doc();
      batch.set(ref, Object.assign({}, item, {
        active: true, soldOut: false,
        sortOrder: products.length + i,
        createdAt: serverTime()
      }));
    });
    await batch.commit();
    toast('Starter menu added 🎉');
  } catch (err) {
    button.disabled = false;
    button.textContent = 'Add starter menu';
    toast('Could not add starter menu. Check partner access.');
  }
}

async function saveProduct(event) {
  event.preventDefault();
  const form = event.target;
  const message = $('#productMessage');
  const data = new FormData(form);
  const variants = [];
  if (data.get('useVariants')) {
    [['v1label', 'v1price', 'v1pieces'], ['v2label', 'v2price', 'v2pieces']].forEach(([l, p, pcs]) => {
      const label = String(data.get(l) || '').trim();
      if (label) variants.push({
        label,
        price: Math.max(0, Number(data.get(p)) || 0),
        pieces: Math.max(0, Number(data.get(pcs)) || 0)
      });
    });
  }
  const product = {
    name: String(data.get('name') || '').trim(),
    price: variants.length ? variants[0].price : Math.max(0, Number(data.get('price')) || 0),
    category: String(data.get('category') || 'Snacks').trim() || 'Snacks',
    type: String(data.get('type') || ''),
    description: String(data.get('description') || '').trim(),
    pieces: Math.max(0, Number(data.get('pieces')) || 0),
    emoji: String(data.get('emoji') || '🍽️').trim() || '🍽️',
    image: String(data.get('image') || '').trim(),
    variants,
    active: !!data.get('active'),
    soldOut: !!data.get('soldOut')
  };
  if (product.name.length < 2) {
    message.className = 'form-msg error wide';
    message.textContent = 'Please write the item name.';
    return;
  }
  try {
    if (editingProductId) {
      await db.collection('products').doc(editingProductId).update(product);
      toast('Item saved');
      editingProductId = null;
    } else {
      await db.collection('products').add(Object.assign({}, product, {
        sortOrder: products.length, createdAt: serverTime()
      }));
      toast('Item added to menu 🎉');
      form.reset();
    }
    renderMenuAdmin();
  } catch (err) {
    message.className = 'form-msg error wide';
    message.textContent = 'Could not save. Check partner access and try again.';
  }
}

/* ================= Dashboard: coupons ================= */

let editingCouponId = null;

async function renderCouponsAdmin(panel) {
  panel.innerHTML = '<div class="panel-card"><h3>Coupons</h3><p class="muted">Loading…</p></div>';
  let coupons = [];
  try {
    const snapshot = await db.collection('coupons').limit(100).get();
    coupons = snapshot.docs.map(doc => Object.assign({ id: doc.id }, doc.data()));
  } catch (err) {
    panel.innerHTML = '<div class="panel-card"><h3>Coupons</h3>' +
      '<p class="form-msg error">Could not load coupons. Publish the new Firestore rules first.</p></div>';
    return;
  }
  const editing = editingCouponId ? coupons.find(c => c.id === editingCouponId) : null;
  panel.innerHTML =
    '<div class="panel-card"><h3>' + (editing ? 'Edit coupon' : 'Add coupon') + '</h3>' +
      '<form id="couponForm" class="adminform">' +
        '<label>Code<input name="code" required value="' + esc(editing ? editing.code : '') + '" placeholder="WELCOME10" style="text-transform:uppercase"></label>' +
        '<label>Discount type<select name="type">' +
          '<option value="percent"' + (!editing || editing.type !== 'flat' ? ' selected' : '') + '>Percent %</option>' +
          '<option value="flat"' + (editing && editing.type === 'flat' ? ' selected' : '') + '>Flat ₹ off</option>' +
        '</select></label>' +
        '<label>Value<input name="value" type="number" min="1" required value="' +
          esc(editing ? (editing.value != null ? editing.value : editing.percent) : '') + '" placeholder="10"></label>' +
        '<label class="check"><input type="checkbox" name="active"' + (!editing || editing.active ? ' checked' : '') + '> Active</label>' +
        '<div class="wide" style="display:flex;gap:8px">' +
          '<button class="cta" type="submit">' + (editing ? 'Save coupon' : 'Add coupon') + '</button>' +
          (editing ? '<button class="small-btn" type="button" id="cancelCouponEdit">Cancel</button>' : '') +
        '</div>' +
        '<p id="couponAdminMessage" class="form-msg wide"></p>' +
      '</form></div>' +
    '<div class="panel-card"><h3>All coupons (' + coupons.length + ')</h3>' +
      (coupons.length ? coupons.map(c =>
        '<div class="admin-row"><span><b>' + esc(c.code) + '</b><small>' +
          (c.type === 'flat' ? money(c.value) + ' off' : (c.value != null ? c.value : c.percent) + '% off') +
          ' • ' + (c.active ? 'Active' : 'Off') + '</small></span>' +
          '<div class="row-btns">' +
            '<button type="button" data-coupon-toggle="' + esc(c.id) + '">' + (c.active ? 'Turn off' : 'Turn on') + '</button>' +
            '<button type="button" data-coupon-edit="' + esc(c.id) + '">Edit</button>' +
            '<button type="button" class="danger" data-coupon-delete="' + esc(c.id) + '">Delete</button>' +
          '</div></div>').join('')
        : '<p class="muted">No coupons yet. Add your first promo code above.</p>') +
    '</div>';

  $('#couponForm').onsubmit = async event => {
    event.preventDefault();
    const data = new FormData(event.target);
    const type = String(data.get('type'));
    const value = Math.max(0, Number(data.get('value')) || 0);
    const couponDoc = {
      code: String(data.get('code') || '').trim().toUpperCase(),
      type, value,
      percent: type === 'percent' ? value : null,
      active: !!data.get('active')
    };
    if (!couponDoc.code || !value) {
      $('#couponAdminMessage').className = 'form-msg error wide';
      $('#couponAdminMessage').textContent = 'Write a code and a discount value.';
      return;
    }
    try {
      if (editingCouponId) await db.collection('coupons').doc(editingCouponId).update(couponDoc);
      else await db.collection('coupons').add(Object.assign({ createdAt: serverTime() }, couponDoc));
      editingCouponId = null;
      toast('Coupon saved');
      renderCouponsAdmin(panel);
    } catch (err) {
      $('#couponAdminMessage').className = 'form-msg error wide';
      $('#couponAdminMessage').textContent = 'Could not save coupon. Try again.';
    }
  };
  const cancel = $('#cancelCouponEdit');
  if (cancel) cancel.onclick = () => { editingCouponId = null; renderCouponsAdmin(panel); };
  $$('#panel [data-coupon-edit]').forEach(btn => {
    btn.onclick = () => { editingCouponId = btn.dataset.couponEdit; renderCouponsAdmin(panel); };
  });
  $$('#panel [data-coupon-toggle]').forEach(btn => {
    btn.onclick = async () => {
      const target = coupons.find(c => c.id === btn.dataset.couponToggle);
      try {
        await db.collection('coupons').doc(target.id).update({ active: !target.active });
        renderCouponsAdmin(panel);
      } catch (err) { toast('Could not update coupon.'); }
    };
  });
  $$('#panel [data-coupon-delete]').forEach(btn => {
    btn.onclick = async () => {
      if (btn.dataset.armed !== 'yes') {
        btn.dataset.armed = 'yes';
        btn.textContent = 'Tap again to delete';
        setTimeout(() => { btn.dataset.armed = ''; btn.textContent = 'Delete'; }, 3500);
        return;
      }
      try {
        await db.collection('coupons').doc(btn.dataset.couponDelete).delete();
        toast('Coupon deleted');
        renderCouponsAdmin(panel);
      } catch (err) { toast('Could not delete coupon.'); }
    };
  });
}

/* ================= Dashboard: loyalty ================= */

/* Approve/reject from the main dashboard does exactly what stamp.html
   does: pending mirror goes down, approved stamp count goes up, and a
   history entry with the exact time is written. One transaction. */
async function handleStampDecisionMain(id, status) {
  await db.runTransaction(async tx => {
    const reqRef = db.collection('stampRequests').doc(id);
    const reqSnap = await tx.get(reqRef);
    if (!reqSnap.exists) throw new Error('missing');
    const req = reqSnap.data();
    if (req.status !== 'Pending') throw new Error('already-handled');
    const phone = normalizeMobile(req.phone);
    if (!phone) throw new Error('bad-phone');
    const cardRef = db.collection('stampCards').doc(phone);
    const custRef = db.collection('customers').doc(phone);
    const cardSnap = await tx.get(cardRef);
    const custSnap = await tx.get(custRef);
    const card = cardSnap.exists ? cardSnap.data() : {};
    const current = cardSnap.exists
      ? Math.max(0, Math.floor(Number(card.stamps) || 0))
      : (custSnap.exists ? Math.max(0, Math.floor(Number(custSnap.data().stamps) || 0)) : 0);
    const pendingMs = (Array.isArray(card.pendingTimes) ? card.pendingTimes : [])
      .map(toMillis).filter(isFinite);
    const nextPendingMs = removeOnePendingTime(pendingMs, toMillis(req.createdAt));
    const approved = status === 'Approved';
    const next = approved ? current + 1 : current;

    tx.update(reqRef, approved
      ? { status, counted: true, approvedAt: serverTime() }
      : { status, counted: false });
    const cardWrite = {
      phone, stamps: next,
      pendingCount: nextPendingMs.length,
      pendingTimes: nextPendingMs.map(ms => new Date(ms)),
      updatedAt: serverTime()
    };
    if (approved) cardWrite.lastStampAt = serverTime();
    tx.set(cardRef, cardWrite, { merge: true });
    const custWrite = { phone, stamps: next, updatedAt: serverTime() };
    if (String(req.name || '').trim()) custWrite.name = String(req.name).trim();
    if (approved) custWrite.lastStampAt = serverTime();
    tx.set(custRef, custWrite, { merge: true });
    if (approved) {
      tx.set(cardRef.collection('history').doc(), {
        at: serverTime(), delta: 1, type: 'approved',
        requestedAt: req.createdAt || null
      });
    }
  });
}

async function renderLoyaltyAdmin(panel) {
  panel.innerHTML = '<div class="panel-card"><h3>Loyalty stamp requests</h3><p class="muted">Loading…</p></div>';
  let requests = [];
  try {
    const snapshot = await db.collection('stampRequests')
      .orderBy('createdAt', 'desc').limit(50).get();
    requests = snapshot.docs.map(doc => Object.assign({ id: doc.id }, doc.data()));
  } catch (err) {
    panel.innerHTML = '<div class="panel-card"><h3>Loyalty stamp requests</h3>' +
      '<p class="form-msg error">Could not load requests. Check partner access.</p></div>';
    return;
  }
  panel.innerHTML = '<div class="panel-card"><h3>Loyalty stamp requests</h3>' +
    '<p class="muted">Approving here adds the stamp to the customer card. Full stamp list: <a href="stamp.html">open stamp page</a>.</p>' +
    (requests.length ? requests.map(r => {
      const phone = normalizeMobile(r.phone);
      return '<div class="admin-row"><span><b>' + esc(r.name) + '</b>' +
        '<small>' + esc(r.phone) + ' • ' + esc(r.status || 'Pending') +
        (r.createdAt ? ' • Requested ' + esc(formatIST(r.createdAt)) : '') +
        '</small></span>' +
        '<div class="row-btns">' +
          (phone ? '<a class="small-btn" style="text-decoration:none" href="tel:+91' + phone + '">📞 Call</a>' : '') +
          (r.status === 'Pending'
            ? '<button type="button" data-stamp-approve="' + esc(r.id) + '">Approve ✓</button>' +
              '<button type="button" class="danger" data-stamp-reject="' + esc(r.id) + '">Reject</button>'
            : '') +
        '</div></div>';
    }).join('') : '<p class="muted">No stamp requests yet.</p>') +
    '</div>';

  const setStatus = async (id, status) => {
    try {
      await handleStampDecisionMain(id, status);
      toast(status === 'Approved' ? 'Stamp added to customer card 🎉' : 'Stamp request rejected');
      renderLoyaltyAdmin(panel);
    } catch (err) {
      toast(err && err.message === 'already-handled'
        ? 'This request was already handled.'
        : 'Could not update. Try again.');
    }
  };
  $$('#panel [data-stamp-approve]').forEach(btn => { btn.onclick = () => setStatus(btn.dataset.stampApprove, 'Approved'); });
  $$('#panel [data-stamp-reject]').forEach(btn => { btn.onclick = () => setStatus(btn.dataset.stampReject, 'Rejected'); });
}

/* ================= Dashboard: accounting (ledger) ================= */

async function renderAccounting(panel) {
  panel.innerHTML =
    '<div class="panel-card"><h3>Hisab Kitab</h3>' +
      '<p class="muted">Sale, kharcha aur galle ka naya hisaab yahan hai. Ek baar login ke baad is phone me login yaad rahega.</p>' +
      '<p><a class="cta" style="display:inline-block;text-decoration:none" href="hisab.html">Hisab Kitab kholo</a></p></div>' +
    '<div class="panel-card"><h3>Daily accounting</h3>' +
      '<form id="ledgerForm" class="adminform">' +
        '<label>Entry type<select name="type">' +
          '<option value="income">Shop money received</option>' +
          '<option value="expense">Shop expense / supplies</option>' +
          '<option value="withdrawal">Partner personal withdrawal</option>' +
        '</select></label>' +
        '<label>Partner name (if withdrawal)<input name="partner" placeholder="Partner name"></label>' +
        '<label>Amount ₹<input name="amount" type="number" min="1" required placeholder="Amount ₹"></label>' +
        '<label>Description<input name="note" required placeholder="Description"></label>' +
        '<div class="wide"><button class="cta" type="submit">Save entry</button></div>' +
        '<p id="ledgerMessage" class="form-msg wide"></p>' +
      '</form></div>' +
    '<div class="panel-card"><h3>Report</h3><div id="ledgerReport"><p class="muted">Loading…</p></div></div>';

  $('#ledgerForm').onsubmit = async event => {
    event.preventDefault();
    const data = new FormData(event.target);
    try {
      await db.collection('ledger').add({
        type: String(data.get('type')),
        partner: String(data.get('partner') || '').trim(),
        amount: Math.max(0, Number(data.get('amount')) || 0),
        note: String(data.get('note') || '').trim(),
        createdAt: serverTime()
      });
      event.target.reset();
      toast('Entry saved');
      loadLedger();
    } catch (err) {
      $('#ledgerMessage').className = 'form-msg error wide';
      $('#ledgerMessage').textContent = 'Could not save entry. Check partner access.';
    }
  };
  loadLedger();
}

async function loadLedger() {
  const el = $('#ledgerReport');
  if (!el) return;
  try {
    const snapshot = await db.collection('ledger')
      .orderBy('createdAt', 'desc').limit(300).get();
    const rows = snapshot.docs.map(doc => doc.data());
    const sum = type => rows.filter(x => x.type === type)
      .reduce((total, x) => total + (Number(x.amount) || 0), 0);
    const income = sum('income'), expense = sum('expense'), withdraw = sum('withdrawal');
    const profit = income - expense;
    el.innerHTML =
      '<div class="stats">' +
        '<div>Received<b>' + money(income) + '</b></div>' +
        '<div>Shop expenses<b>' + money(expense) + '</b></div>' +
        '<div>Withdrawals<b>' + money(withdraw) + '</b></div>' +
        '<div>Net before partner split<b>' + money(profit) + '</b></div>' +
        '<div>Partner A share (50%)<b>' + money(Math.max(0, profit) * 0.5) + '</b></div>' +
        '<div>Partner B share (50%)<b>' + money(Math.max(0, profit) * 0.5) + '</b></div>' +
      '</div>' +
      '<h4 style="margin:18px 0 6px">Entries</h4>' +
      (rows.length ? rows.map(x =>
        '<div class="admin-row"><span>' + esc(x.note) +
        '<small>' + esc(x.type) + (x.partner ? ' • ' + esc(x.partner) : '') +
        (x.createdAt && x.createdAt.toDate ? ' • ' + esc(x.createdAt.toDate().toLocaleDateString('en-IN')) : '') +
        '</small></span><b>' + money(x.amount) + '</b></div>').join('')
        : '<p class="muted">No entries yet.</p>');
  } catch (err) {
    el.innerHTML = '<p class="form-msg error">Ledger could not load. Publish the new Firestore rules first.</p>';
  }
}

/* ================= Dashboard: shop settings ================= */

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function renderShopSettings(panel) {
  const s = settings;
  panel.innerHTML =
    '<div class="panel-card"><h3>Shop settings</h3>' +
    '<p class="muted">These details show on the website. Empty fields stay hidden — fill only what you want customers to see.</p>' +
    '<form id="settingsForm" class="adminform">' +
      '<label>Shop name<input name="shopName" value="' + esc(s.shopName) + '" placeholder="MOMO BUS"></label>' +
      '<label>Phone number<input name="phone" inputmode="tel" value="' + esc(s.phone) + '" placeholder="10-digit mobile"></label>' +
      '<label>WhatsApp number<input name="whatsapp" inputmode="tel" value="' + esc(s.whatsapp) + '" placeholder="10-digit mobile"></label>' +
      '<label>UPI ID (optional)<input name="upiId" value="' + esc(s.upiId) + '" placeholder="yourname@okbank"></label>' +
      '<label class="wide">Cart address<input name="address" value="' + esc(s.address) + '" placeholder="Shop / street / area"></label>' +
      '<label class="wide">Landmark<input name="landmark" value="' + esc(s.landmark) + '" placeholder="Near …"></label>' +
      '<label class="wide">Google Maps link<input name="mapsUrl" value="' + esc(s.mapsUrl) + '" placeholder="https://maps.app.goo.gl/…"></label>' +
      '<label>Opening time<input name="openTime" type="time" value="' + esc(s.openTime) + '"></label>' +
      '<label>Closing time<input name="closeTime" type="time" value="' + esc(s.closeTime) + '"></label>' +
      '<div class="wide"><span style="font-size:12px;font-weight:800;color:#8a8175">OPEN DAYS</span>' +
        '<div class="days-row" style="margin-top:6px">' + DAY_NAMES.map((day, i) =>
          '<label><input type="checkbox" name="openDay" value="' + i + '"' +
          ((s.openDays || []).includes(i) ? ' checked' : '') + '> ' + day + '</label>').join('') +
        '</div></div>' +
      '<label class="check wide"><input type="checkbox" name="holidayClosed"' + (s.holidayClosed ? ' checked' : '') + '> Closed today (holiday)</label>' +
      '<label class="check wide"><input type="checkbox" name="deliveryEnabled"' + (s.deliveryEnabled ? ' checked' : '') + '> Home delivery available</label>' +
      '<label>Delivery charge ₹<input name="deliveryCharge" type="number" min="0" value="' + esc(s.deliveryCharge) + '"></label>' +
      '<label>Minimum delivery order ₹<input name="minOrder" type="number" min="0" value="' + esc(s.minOrder) + '"></label>' +
      '<label>Preparation time (minutes)<input name="prepMinutes" type="number" min="0" value="' + esc(s.prepMinutes) + '"></label>' +
      '<div class="wide"><button class="cta" type="submit">Save settings</button></div>' +
      '<p id="settingsMessage" class="form-msg wide"></p>' +
    '</form></div>';

  $('#settingsForm').onsubmit = async event => {
    event.preventDefault();
    const data = new FormData(event.target);
    const message = $('#settingsMessage');
    const phone = String(data.get('phone') || '').trim();
    const whatsapp = String(data.get('whatsapp') || '').trim();
    if (phone && !normalizeMobile(phone)) {
      message.className = 'form-msg error wide';
      message.textContent = 'Phone number should be a correct 10-digit mobile.';
      return;
    }
    if (whatsapp && !normalizeMobile(whatsapp)) {
      message.className = 'form-msg error wide';
      message.textContent = 'WhatsApp number should be a correct 10-digit mobile.';
      return;
    }
    const updated = {
      shopName: String(data.get('shopName') || '').trim(),
      phone: normalizeMobile(phone) || '',
      whatsapp: normalizeMobile(whatsapp) || '',
      upiId: String(data.get('upiId') || '').trim(),
      address: String(data.get('address') || '').trim(),
      landmark: String(data.get('landmark') || '').trim(),
      mapsUrl: safeExternalUrl(data.get('mapsUrl')),
      openTime: String(data.get('openTime') || ''),
      closeTime: String(data.get('closeTime') || ''),
      openDays: data.getAll('openDay').map(Number),
      holidayClosed: !!data.get('holidayClosed'),
      deliveryEnabled: !!data.get('deliveryEnabled'),
      deliveryCharge: Math.max(0, Number(data.get('deliveryCharge')) || 0),
      minOrder: Math.max(0, Number(data.get('minOrder')) || 0),
      prepMinutes: Math.max(0, Number(data.get('prepMinutes')) || 0)
    };
    try {
      await db.collection('settings').doc('shop').set(updated, { merge: true });
      message.className = 'form-msg wide';
      message.textContent = 'Settings saved. The website is updated. 🎉';
      toast('Shop settings saved');
    } catch (err) {
      message.className = 'form-msg error wide';
      message.textContent = 'Could not save settings. Check partner access.';
    }
  };
}

/* ================= Dashboard: partners (main partner only) ================= */

async function renderPartnersAdmin(panel) {
  if (!isSuperAdminUser) {
    panel.innerHTML = '<div class="panel-card"><h3>Partners</h3>' +
      '<p class="muted">Only the main partner can manage partner accounts.</p></div>';
    return;
  }
  panel.innerHTML = '<div class="panel-card"><h3>Partners</h3><p class="muted">Loading…</p></div>';
  let partners = [];
  try {
    const snapshot = await db.collection('partners').limit(50).get();
    partners = snapshot.docs.map(doc => Object.assign({ id: doc.id }, doc.data()));
  } catch (err) {
    panel.innerHTML = '<div class="panel-card"><h3>Partners</h3>' +
      '<p class="form-msg error">Could not load partners. Publish the new Firestore rules first.</p></div>';
    return;
  }
  panel.innerHTML =
    '<div class="panel-card"><h3>Add partner</h3>' +
      '<p class="muted">Up to 10 partners can sign in with email or mobile number + password. ' +
      'Two steps for each partner: <b>1)</b> create their account in Firebase Console → Authentication → Add user, ' +
      'using the login email shown after adding here (mobile numbers become <b>number@momosbus.local</b>), ' +
      'with a password you choose. <b>2)</b> Add them below so the dashboard opens for them.</p>' +
      '<form id="partnerForm" class="adminform">' +
        '<label>Partner name<input name="name" required placeholder="Partner name"></label>' +
        '<label>Email or mobile number<input name="loginId" required placeholder="partner@email.com or 9876543210"></label>' +
        '<div class="wide"><button class="cta" type="submit">Add partner</button></div>' +
        '<p id="partnerAdminMessage" class="form-msg wide"></p>' +
      '</form></div>' +
    '<div class="panel-card"><h3>Main partners (always allowed)</h3>' +
      SUPER_ADMINS.map(email =>
        '<div class="admin-row"><span><b>' + esc(email) + '</b><small>Main partner</small></span></div>').join('') +
    '</div>' +
    '<div class="panel-card"><h3>Partners (' + partners.length + ' / 10)</h3>' +
      (partners.length ? partners.map(p =>
        '<div class="admin-row"><span><b>' + esc(p.name || p.loginId || p.id) + '</b>' +
        '<small>Login: ' + esc(p.loginId || p.id) + ' • Firebase email: ' + esc(p.id) +
        ' • ' + (p.active === false ? 'Off' : 'Active') + '</small></span>' +
        '<div class="row-btns">' +
          '<button type="button" data-partner-toggle="' + esc(p.id) + '">' + (p.active === false ? 'Turn on' : 'Turn off') + '</button>' +
          '<button type="button" class="danger" data-partner-remove="' + esc(p.id) + '">Remove</button>' +
        '</div></div>').join('')
        : '<p class="muted">No extra partners yet.</p>') +
    '</div>';

  $('#partnerForm').onsubmit = async event => {
    event.preventDefault();
    const data = new FormData(event.target);
    const message = $('#partnerAdminMessage');
    const name = String(data.get('name') || '').trim();
    const loginId = String(data.get('loginId') || '').trim();
    const email = loginIdToEmail(loginId);
    message.className = 'form-msg error wide';
    if (!email) { message.textContent = 'Write a correct email or 10-digit mobile number.'; return; }
    if (SUPER_ADMINS.includes(email)) { message.textContent = 'This is already a main partner.'; return; }
    if (partners.length >= 10 && !partners.some(p => p.id === email)) {
      message.textContent = 'Partner limit reached (10). Remove someone first.';
      return;
    }
    try {
      await db.collection('partners').doc(email).set({
        name, loginId, active: true, createdAt: serverTime()
      }, { merge: true });
      toast('Partner added');
      renderPartnersAdmin(panel);
    } catch (err) {
      message.textContent = 'Could not add partner. Publish the new Firestore rules first.';
    }
  };
  $$('#panel [data-partner-toggle]').forEach(btn => {
    btn.onclick = async () => {
      const target = partners.find(p => p.id === btn.dataset.partnerToggle);
      try {
        await db.collection('partners').doc(target.id).update({ active: target.active === false });
        renderPartnersAdmin(panel);
      } catch (err) { toast('Could not update partner.'); }
    };
  });
  $$('#panel [data-partner-remove]').forEach(btn => {
    btn.onclick = async () => {
      if (btn.dataset.armed !== 'yes') {
        btn.dataset.armed = 'yes';
        btn.textContent = 'Tap again to remove';
        setTimeout(() => { btn.dataset.armed = ''; btn.textContent = 'Remove'; }, 3500);
        return;
      }
      try {
        await db.collection('partners').doc(btn.dataset.partnerRemove).delete();
        toast('Partner removed');
        renderPartnersAdmin(panel);
      } catch (err) { toast('Could not remove partner.'); }
    };
  });
}

/* ================= Wire up ================= */

function init() {
  $('#cartOpen').onclick = () => openCart(true);
  if ($('#cartOpenNav')) $('#cartOpenNav').onclick = () => openCart(true);
  $('#cartClose').onclick = () => openCart(false);
  $('#shade').onclick = () => openCart(false);
  $('#search').addEventListener('input', renderMenu);
  $('#applyCoupon').onclick = applyCoupon;
  $('#orderForm').onsubmit = placeOrder;
  $$('input[name="fulfilment"]').forEach(radio => { radio.onchange = onFulfilmentChange; });
  $$('input[name="pickupWhen"]').forEach(radio => { radio.onchange = onPickupWhenChange; });
  if ($('#pickupDateTime')) $('#pickupDateTime').onchange = onPickupWhenChange;
  $('#stampForm').onsubmit = requestStamp;

  $('#trackOpen').onclick = () => openTrack();
  $('#trackOpenFoot').onclick = () => openTrack();
  if ($('#trackOpenNav')) $('#trackOpenNav').onclick = () => openTrack();
  $('#trackClose').onclick = closeTrack;
  $('#trackModal').addEventListener('click', event => {
    if (event.target === $('#trackModal')) closeTrack();
  });
  $('#trackForm').onsubmit = event => { event.preventDefault(); checkTracking(); };

  $('#partnerOpen').onclick = () => {
    $('#partner').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  };
  $('#partnerClose').onclick = () => {
    $('#partner').classList.add('hidden');
    document.body.style.overflow = '';
  };
  $('#loginForm').onsubmit = handleLogin;
  $('#forgotPassword').onclick = handleForgotPassword;
  $$('#dashTabs button').forEach(btn => { btn.onclick = () => showTab(btn.dataset.tab); });
  $('#logout').onclick = async () => {
    try { await auth.signOut(); } catch (err) { /* session clears anyway */ }
    toast('Signed out');
  };
  $('#soundToggle').onclick = () => {
    soundOn = !soundOn;
    $('#soundToggle').textContent = soundOn ? '🔔 Order sound: On' : '🔕 Order sound: Off';
    if (soundOn) beepNewOrder(); // also unlocks audio after this tap
  };
  // Browsers allow sound only after a tap; unlock audio on first dashboard tap.
  $('#partner').addEventListener('pointerdown', () => {
    if (!audioCtx) {
      try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (err) {}
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  }, { once: true });

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') { openCart(false); closeTrack(); }
  });

  renderCart();
  onFulfilmentChange();
  loadSettings();
  loadMenu();
  initAuth();
  // Refresh the Open/Closed badge every minute.
  setInterval(applySettings, 60000);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
})();
