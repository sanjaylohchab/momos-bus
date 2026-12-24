/* MOMO BUS - Upgraded with Full Settings (Menu, Photo, Rate Edit, Stamp Card) */
(() => {
const $ = id => document.getElementById(id);
const cfg = window.MOMO_FIREBASE_CONFIG || {};
const configured = cfg.apiKey && !cfg.apiKey.startsWith("PASTE_") && cfg.projectId && !cfg.projectId.startsWith("PASTE_");
let auth, db, user, cart = [], products = [];
let settings = {
  shopName: "MOMO BUS",
  cardTitle: "Loyalty Stamp Card",
  stampsRequired: 8,
  rewardDescription: "1 Free Veg Steam Momos",
  cardColor: "#dc2626"
};
const qs = new URLSearchParams(location.search), customerMode = qs.get("page") === "stamp";
const money = n => "₹" + Number(n || 0).toFixed(0);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const date = ts => ts?.toDate ? ts.toDate().toLocaleString() : "—";
const show = (id, on = true) => $(id).classList.toggle("hidden", !on);

const DEFAULT_MENU = [
  {name:"Veg Steam Momos",category:"Momos",price:60,fullPrice:100,image:"",active:true},
  {name:"Paneer Steam Momos",category:"Momos",price:70,fullPrice:120,image:"",active:true},
  {name:"Veg Fried Momos",category:"Momos",price:70,fullPrice:120,image:"",active:true},
  {name:"Paneer Fried Momos",category:"Momos",price:80,fullPrice:140,image:"",active:true},
  {name:"Veg Kurkure Momos",category:"Momos",price:80,fullPrice:140,image:"",active:true},
  {name:"Paneer Kurkure Momos",category:"Momos",price:90,fullPrice:160,image:"",active:true},
  {name:"Veg Spring Roll",category:"Rolls & Fries",price:100,fullPrice:0,image:"",active:true},
  {name:"Kurkure Spring Roll",category:"Rolls & Fries",price:130,fullPrice:0,image:"",active:true},
  {name:"French Fries",category:"Rolls & Fries",price:40,fullPrice:70,image:"",active:true},
  {name:"Boil Egg (2 pc)",category:"Egg Specials",price:25,fullPrice:0,image:"",active:true},
  {name:"2 Egg Omelet",category:"Egg Specials",price:40,fullPrice:0,image:"",active:true},
  {name:"3 Egg Omelet",category:"Egg Specials",price:50,fullPrice:0,image:"",active:true},
  {name:"Bread Omelet",category:"Egg Specials",price:60,fullPrice:0,image:"",active:true},
  {name:"Egg Roll",category:"Egg Specials",price:70,fullPrice:0,image:"",active:true},
  {name:"3 Egg Bhurji",category:"Egg Specials",price:50,fullPrice:0,image:"",active:true}
];

function renderStampCard(targetId, s) {
  const el = $(targetId); if (!el) return;
  const count = Math.min(20, Math.max(1, Number(s.stampsRequired) || 8));
  el.style.background = s.cardColor || "#dc2626";
  let dots = "";
  for (let i = 1; i <= count; i++) dots += `<span class="stamp-dot">${i === count ? "🎁" : i}</span>`;
  el.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center"><b>${esc(s.cardTitle || "Loyalty Card")}</b><small>${esc(s.shopName || "MOMO BUS")}</small></div><p style="margin:6px 0 0;font-size:13px;opacity:.92">Collect ${count} stamps → Get: <b>${esc(s.rewardDescription || "Free item")}</b></p><div class="stamp-dots">${dots}</div>`;
}

function init() {
  if (customerMode) {
    show("loginView", false); show("customerView");
    if (!configured) { $("customerMessage").textContent = "Shop setup is not complete yet."; return; }
    firebase.initializeApp(cfg); db = firebase.firestore();
    loadSettings(true); loadCustomerMenu(); return;
  }
  if (!configured) { show("setupNotice"); return; }
  firebase.initializeApp(cfg); auth = firebase.auth(); db = firebase.firestore();
  auth.onAuthStateChanged(async u => {
    user = u; show("loginView", !u); show("appView", !!u); show("logoutBtn", !!u);
    if (u) {
      $("partnerEmail").textContent = u.email;
      try { await ensurePartner(); await loadSettings(false); await refreshAll(); makeQr(); }
      catch (e) { alert("Could not load shop data: " + e.message); }
    }
  });
}

async function ensurePartner() {
  const p = await db.collection("partners").doc(user.email.toLowerCase()).get();
  if (!p.exists) throw new Error("This email is not an approved partner. Add it to partners collection.");
}

$("loginBtn").onclick = async () => {
  try { $("loginError").textContent = ""; await auth.signInWithEmailAndPassword($("email").value.trim(), $("password").value); }
  catch (e) { $("loginError").textContent = e.message; }
};
$("logoutBtn").onclick = () => auth.signOut();
$("tabs").onclick = e => {
  const b = e.target.closest("button[data-tab]"); if (!b) return;
  document.querySelectorAll("#tabs button").forEach(x => x.classList.toggle("active", x === b));
  document.querySelectorAll(".tab").forEach(x => x.classList.add("hidden"));
  show("tab-" + b.dataset.tab);
};

async function loadSettings(isCustomer) {
  const d = await db.collection("settings").doc("shop").get();
  if (d.exists) settings = { ...settings, ...d.data() };
  if ($("headerBrand")) $("headerBrand").textContent = settings.shopName;
  if ($("ovShopName")) $("ovShopName").textContent = settings.shopName;
  if (isCustomer) {
    if ($("custShopName")) $("custShopName").textContent = settings.shopName;
    renderStampCard("customerStampCard", settings);
    return;
  }
  $("shopName").value = settings.shopName;
  $("cardTitle").value = settings.cardTitle || "Loyalty Stamp Card";
  $("stampsRequired").value = settings.stampsRequired;
  $("cardColor").value = settings.cardColor || "#dc2626";
  $("rewardDescription").value = settings.rewardDescription;
  renderStampCard("adminCardPreview", settings);
}

["shopName","cardTitle","stampsRequired","cardColor","rewardDescription"].forEach(id => {
  const el = $(id); if (!el) return;
  el.oninput = () => renderStampCard("adminCardPreview", {
    shopName: $("shopName").value, cardTitle: $("cardTitle").value,
    stampsRequired: $("stampsRequired").value, cardColor: $("cardColor").value,
    rewardDescription: $("rewardDescription").value
  });
});

$("saveSettings").onclick = async () => {
  try {
    settings = {
      shopName: $("shopName").value.trim() || "MOMO BUS",
      cardTitle: $("cardTitle").value.trim() || "Loyalty Stamp Card",
      stampsRequired: Math.max(1, Number($("stampsRequired").value) || 8),
      cardColor: $("cardColor").value || "#dc2626",
      rewardDescription: $("rewardDescription").value.trim() || "Free item"
    };
    await db.collection("settings").doc("shop").set(settings, { merge: true });
    $("headerBrand").textContent = settings.shopName;
    $("ovShopName").textContent = settings.shopName;
    $("settingsMessage").textContent = "Settings saved!";
    makeQr();
  } catch (e) { $("settingsMessage").textContent = e.message; }
};

function makeQr() {
  const url = location.origin + location.pathname + "?page=stamp";
  $("shopQr").innerHTML = "";
  new QRCode($("shopQr"), { text: url, width: 170, height: 170 });
  $("qrUrl").textContent = url;
}
$("copyQr").onclick = () => navigator.clipboard?.writeText($("qrUrl").textContent);

async function refreshAll() { await Promise.all([loadOrders(), loadStampRequests(), loadCustomers(), loadBills(), loadProducts()]); }

async function loadOrders() {
  const s = await db.collection("orders").orderBy("createdAt", "desc").limit(60).get();
  $("pendingOrders").textContent = s.docs.filter(d => d.data().status === "Pending").length;
  $("ordersList").innerHTML = s.empty ? "<p>No orders yet.</p>" : s.docs.map(d => {
    const x = d.data();
    return `<div class="row-card"><div><b>Order ${esc(d.id.slice(0,7))} · ${esc(x.name)}</b><p>${esc(x.phone)} · ${date(x.createdAt)}</p><p>${(x.items||[]).map(i=>`${esc(i.name)} × ${i.qty}`).join(", ")}</p><b>${money(x.total)}</b> <span class="pill">${esc(x.status)}</span></div><div class="actions">${x.status==="Pending"?`<button class="approve" data-order="${d.id}" data-status="Accepted">Accept</button><button class="reject" data-order="${d.id}" data-status="Rejected">Reject</button>`:""}</div></div>`;
  }).join("");
}
$("ordersList").onclick = async e => {
  const b = e.target.closest("[data-order]"); if (!b) return;
  await db.collection("orders").doc(b.dataset.order).update({ status: b.dataset.status, handledBy: user.email, handledAt: firebase.firestore.FieldValue.serverTimestamp() });
  loadOrders();
};
$("refreshOrders").onclick = loadOrders;

async function loadStampRequests() {
  const s = await db.collection("stampRequests").orderBy("createdAt", "desc").limit(100).get();
  $("pendingStamps").textContent = s.docs.filter(d => d.data().status === "Pending").length;
  $("stampRequests").innerHTML = s.empty ? "<p>No stamp requests.</p>" : s.docs.map(d => {
    const x = d.data();
    return `<div class="row-card"><div><b>${esc(x.name)}</b><p>${esc(x.phone)} · ${date(x.createdAt)}</p><span class="pill">${esc(x.status)}</span></div><div class="actions">${x.status==="Pending"?`<button class="approve" data-stamp="${d.id}" data-action="approve">Approve stamp</button><button class="reject" data-stamp="${d.id}" data-action="reject">Reject</button>`:""}</div></div>`;
  }).join("");
}
$("stampRequests").onclick = async e => {
  const b = e.target.closest("[data-stamp]"); if (!b) return;
  const ref = db.collection("stampRequests").doc(b.dataset.stamp);
  try {
    await db.runTransaction(async tx => {
      const req = await tx.get(ref);
      if (!req.exists || req.data().status !== "Pending") throw new Error("Request already processed.");
      const x = req.data();
      const customerRef = db.collection("customers").doc(x.phone);
      const c = await tx.get(customerRef);
      if (b.dataset.action === "approve") {
        const old = c.exists ? c.data() : { name: x.name, phone: x.phone, stamps: 0 };
        const stamps = (old.stamps || 0) + 1;
        tx.set(customerRef, { ...old, name: x.name, phone: x.phone, stamps, lastScanAt: x.createdAt, lastStampAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true });
        tx.update(ref, { status: "Approved", approvedBy: user.email, approvedAt: firebase.firestore.FieldValue.serverTimestamp(), stampNumber: stamps, rewardReady: stamps >= settings.stampsRequired });
      } else {
        tx.update(ref, { status: "Rejected", rejectedBy: user.email, rejectedAt: firebase.firestore.FieldValue.serverTimestamp() });
      }
    });
    await loadStampRequests(); await loadCustomers();
  } catch (err) { alert(err.message); }
};

async function loadCustomers() {
  const s = await db.collection("customers").orderBy("lastScanAt", "desc").limit(300).get();
  $("customerCount").textContent = s.size;
  $("customerRows").innerHTML = s.docs.map(d => {
    const x = d.data();
    return `<tr><td>${esc(x.name)}</td><td>${esc(x.phone)}</td><td>${x.stamps||0}</td><td>${date(x.lastScanAt)}</td></tr>`;
  }).join("") || "<tr><td colspan='4'>No customers yet.</td></tr>";
}

function resetProductForm() {
  $("editProductId").value = "";
  $("productName").value = "";
  $("productPrice").value = "";
  $("productFullPrice").value = "";
  $("productImage").value = "";
  $("addProduct").textContent = "Add menu item";
  show("cancelEditProduct", false);
}
$("cancelEditProduct").onclick = resetProductForm;

async function loadProducts() {
  const s = await db.collection("products").orderBy("name").get();
  products = s.docs.map(d => ({ id: d.id, ...d.data() }));
  $("productList").innerHTML = products.length ? products.map(p => {
    const priceText = p.fullPrice ? `${money(p.price)} / ${money(p.fullPrice)}` : money(p.price);
    const img = p.image ? `<img class="item-thumb" src="${esc(p.image)}" alt="">` : `<div class="item-thumb" style="display:flex;align-items:center;justify-content:center;font-size:20px">🥟</div>`;
    return `<div class="row-card" style="flex-wrap:wrap;gap:10px">
      <div class="item-row">${img}<div><b>${esc(p.name)}</b> <span class="${p.active!==false?"badge-on":"badge-off"}">${p.active!==false?"ON":"OFF"}</span><p style="margin:2px 0;font-size:13px">${esc(p.category||"Momos")} · <b>${priceText}</b></p></div></div>
      <div class="actions">
        <button class="secondary btn-sm" data-toggle-product="${p.id}" data-active="${p.active!==false}">${p.active!==false?"Turn OFF":"Turn ON"}</button>
        <button class="secondary btn-sm" data-edit-product="${p.id}">Edit</button>
        <button class="reject btn-sm" data-delete-product="${p.id}">Remove</button>
      </div>
    </div>`;
  }).join("") : "<p>No menu items yet. Tap 'Load MOMO BUS Menu' to add all items in 1 click!</p>";
}

$("addProduct").onclick = async () => {
  const id = $("editProductId").value;
  const name = $("productName").value.trim();
  const category = $("productCategory").value;
  const price = Number($("productPrice").value);
  const fullPrice = Number($("productFullPrice").value) || 0;
  const image = $("productImage").value.trim();
  if (!name || !Number.isFinite(price) || price < 0) return alert("Enter a valid item name and price.");
  try {
    const data = { name, category, price, fullPrice, image };
    if (id) {
      await db.collection("products").doc(id).update(data);
      $("productMessage").textContent = "Item updated!";
    } else {
      await db.collection("products").add({ ...data, active: true, createdAt: firebase.firestore.FieldValue.serverTimestamp() });
      $("productMessage").textContent = "Item added!";
    }
    resetProductForm(); loadProducts();
  } catch (e) { $("productMessage").textContent = e.message; }
};

$("loadDefaultMenu").onclick = async () => {
  if (!confirm("Add all default MOMO BUS menu items?")) return;
  $("productMessage").textContent = "Adding menu items...";
  const existing = new Set(products.map(p => p.name.toLowerCase()));
  let added = 0;
  for (const item of DEFAULT_MENU) {
    if (!existing.has(item.name.toLowerCase())) {
      await db.collection("products").add({ ...item, createdAt: firebase.firestore.FieldValue.serverTimestamp() });
      added++;
    }
  }
  $("productMessage").textContent = `Done! ${added} new items added.`;
  loadProducts();
};

$("productList").onclick = async e => {
  const del = e.target.closest("[data-delete-product]");
  if (del && confirm("Remove this item?")) {
    await db.collection("products").doc(del.dataset.deleteProduct).delete();
    return loadProducts();
  }
  const tog = e.target.closest("[data-toggle-product]");
  if (tog) {
    const isActive = tog.dataset.active === "true";
    await db.collection("products").doc(tog.dataset.toggleProduct).update({ active: !isActive });
    return loadProducts();
  }
  const ed = e.target.closest("[data-edit-product]");
  if (ed) {
    const p = products.find(x => x.id === ed.dataset.editProduct); if (!p) return;
    $("editProductId").value = p.id;
    $("productName").value = p.name || "";
    $("productCategory").value = p.category || "Momos";
    $("productPrice").value = p.price ?? "";
    $("productFullPrice").value = p.fullPrice || "";
    $("productImage").value = p.image || "";
    $("addProduct").textContent = "Save changes";
    show("cancelEditProduct", true);
    $("productName").focus();
  }
};

async function loadBills() {
  const s = await db.collection("bills").orderBy("createdAt", "desc").limit(20).get();
  $("recentBills").innerHTML = s.docs.map(d => {
    const x = d.data();
    return `<div class="row-card"><div><b>${esc(x.name||"Walk-in customer")}</b><p>${date(x.createdAt)} · ${esc(x.createdBy||"")}</p></div><b>${money(x.total)}</b></div>`;
  }).join("") || "<p>No bills saved.</p>";
  const today = new Date(); today.setHours(0,0,0,0);
  const all = await db.collection("bills").where("createdAt", ">=", firebase.firestore.Timestamp.fromDate(today)).get();
  $("todaySales").textContent = money(all.docs.reduce((n, d) => n + (d.data().total || 0), 0));
}
$("addBillItem").onclick = () => {
  const name = $("billItem").value.trim(), qty = Math.max(1, Number($("billQty").value)||1), price = Number($("billPrice").value);
  if (!name || !Number.isFinite(price) || price < 0) return alert("Enter valid item details.");
  cart.push({ name, qty, price, total: qty * price });
  $("billItem").value = ""; $("billQty").value = 1; $("billPrice").value = ""; renderCart();
};
function renderCart() {
  $("billCart").innerHTML = cart.map((x,i)=>`<div class="menu-item"><span>${esc(x.name)} × ${x.qty}</span><b>${money(x.total)} <button class="reject" data-remove="${i}">×</button></b></div>`).join("");
  $("billTotal").textContent = money(cart.reduce((a,x)=>a+x.total,0));
}
$("billCart").onclick = e => { const b = e.target.closest("[data-remove]"); if (b) { cart.splice(Number(b.dataset.remove), 1); renderCart(); } };
$("saveBill").onclick = async () => {
  if (!cart.length) return alert("Add at least one item.");
  const total = cart.reduce((a,x)=>a+x.total,0);
  await db.collection("bills").add({ name:$("billName").value.trim(), phone:$("billMobile").value.trim(), items:cart, total, createdBy:user.email, createdAt:firebase.firestore.FieldValue.serverTimestamp() });
  cart = []; renderCart(); $("billMessage").textContent = "Bill saved."; await loadBills();
};

async function loadCustomerMenu() {
  const s = await db.collection("products").where("active", "==", true).get();
  const ps = s.docs.map(d => ({ id: d.id, ...d.data() }));
  if (!ps.length) { $("customerMenu").innerHTML = "<p>Menu will be available soon.</p>"; return; }
  const groups = {};
  ps.forEach(p => { const c = p.category || "Menu"; (groups[c] = groups[c] || []).push(p); });
  $("customerMenu").innerHTML = Object.keys(groups).map(cat => `<div class="cat-title">${esc(cat)}</div>` + groups[cat].map(p => {
    const img = p.image ? `<img class="item-thumb" src="${esc(p.image)}" alt="">` : `<div class="item-thumb" style="display:flex;align-items:center;justify-content:center;font-size:18px">🥟</div>`;
    const priceLabel = p.fullPrice ? `Half ${money(p.price)} / Full ${money(p.fullPrice)}` : money(p.price);
    return `<div class="menu-item" style="gap:10px;align-items:center"><div class="item-row">${img}<div><b>${esc(p.name)}</b><br><small>${priceLabel}</small></div></div><input type="number" min="0" max="50" value="0" style="width:62px" data-menu="${p.id}" data-name="${esc(p.name)}" data-price="${p.price}" aria-label="Quantity ${esc(p.name)}"></div>`;
  }).join("")).join("");
}

function validPhone(p) { return /^[0-9]{10,15}$/.test(p.replace(/[ +()-]/g, "")); }
$("requestStamp").onclick = async () => {
  const name = $("customerName").value.trim(), phone = $("customerPhone").value.trim();
  if (name.length < 2 || !validPhone(phone)) return $("customerMessage").textContent = "Please enter your name and a valid mobile number.";
  try {
    await db.collection("stampRequests").add({ name, phone: phone.replace(/\D/g, ""), status: "Pending", createdAt: firebase.firestore.FieldValue.serverTimestamp() });
    $("customerMessage").textContent = "Request sent! Your stamp will be added after partner approval.";
    $("requestStamp").disabled = true;
  } catch (e) { $("customerMessage").textContent = "Could not send request. Please try again."; console.error(e); }
};
$("placeOrder").onclick = async () => {
  const name = $("orderName").value.trim(), phone = $("orderPhone").value.trim();
  const items = [...document.querySelectorAll("[data-menu]")].map(el => ({ name: el.dataset.name, qty: Number(el.value)||0, price: Number(el.dataset.price) })).filter(x => x.qty > 0);
  if (name.length < 2 || !validPhone(phone) || !items.length) return $("orderMessage").textContent = "Enter name, valid mobile and select at least one item.";
  const total = items.reduce((a, x) => a + x.qty * x.price, 0);
  try {
    await db.collection("orders").add({ name, phone: phone.replace(/\D/g, ""), items, total, notes: $("orderNotes").value.trim(), status: "Pending", createdAt: firebase.firestore.FieldValue.serverTimestamp() });
    $("orderMessage").textContent = "Order received! The shop will confirm it shortly.";
    $("placeOrder").disabled = true;
  } catch (e) { $("orderMessage").textContent = "Could not place order. Please try again."; console.error(e); }
};
init();
})();
