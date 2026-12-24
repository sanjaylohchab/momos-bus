(()=>{
const $=id=>document.getElementById(id),cfg=window.MOMO_FIREBASE_CONFIG||{},ok=cfg.apiKey&&cfg.projectId;
let db,auth,storage,user,settings={shopName:"MOMO BUS",stampsRequired:10,rewardDescription:"Free item"},products=[],coupons=[],cart=[],bill=[],category="All",promo=null,billPromo=null;
const q=new URLSearchParams(location.search),adminMode=q.has("admin"),manual=q.get("manual");
const money=n=>"₹"+Number(n||0).toFixed(2),esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const stampDate=t=>t?.toDate?t.toDate().toLocaleString():"—";
const phoneOK=p=>/^[0-9]{10,15}$/.test(p.replace(/\D/g,""));
const show=(id,v=true)=>$(id)?.classList.toggle("hidden",!v);

// Har item ke naam ke hisaab se automatic alag photo
function getAutoPhoto(p){
  if(p.imageUrl && p.imageUrl.trim()) return p.imageUrl.trim();
  const text = `${p.name||""} ${p.category||""}`.toLowerCase();
  if(text.includes("paneer") && text.includes("kurkure")) return "https://images.unsplash.com/photo-1625220194771-7ebdea0b70b9?w=800&auto=format&fit=crop";
  if(text.includes("kurkure") && text.includes("momo")) return "https://images.unsplash.com/photo-1534422298391-e4f8c172dddb?w=800&auto=format&fit=crop";
  if(text.includes("paneer") && text.includes("momo")) return "https://images.unsplash.com/photo-1496116218417-1a781b1c416c?w=800&auto=format&fit=crop";
  if(text.includes("kurkure") && text.includes("spring")) return "https://images.unsplash.com/photo-1606755456206-b25206cde27e?w=800&auto=format&fit=crop";
  if(text.includes("spring") && text.includes("roll")) return "https://images.unsplash.com/photo-1544025162-d76694265947?w=800&auto=format&fit=crop";
  if(text.includes("egg") && text.includes("roll")) return "https://images.unsplash.com/photo-1626700051175-6818013e1d4f?w=800&auto=format&fit=crop";
  if(text.includes("bhurji") || text.includes("burji") || text.includes("scramble")) return "https://images.unsplash.com/photo-1525351484163-7529414344d8?w=800&auto=format&fit=crop";
  if(text.includes("omelet") || text.includes("omlet") || text.includes("bread")) return "https://images.unsplash.com/photo-1510693206972-df098062cb71?w=800&auto=format&fit=crop";
  if(text.includes("boil") || text.includes("egg") || text.includes("anda")) return "https://images.unsplash.com/photo-1582722872445-44dc5f7e3c8f?w=800&auto=format&fit=crop";
  if(text.includes("fries") || text.includes("french")) return "https://images.unsplash.com/photo-1573080496219-bb080dd4f877?w=800&auto=format&fit=crop";
  if(text.includes("chow") || text.includes("chau") || text.includes("noodle")) return "https://images.unsplash.com/photo-1585032226651-759b368d7246?w=800&auto=format&fit=crop";
  if(text.includes("burger")) return "https://images.unsplash.com/photo-1568901346375-23c9450c58cd?w=800&auto=format&fit=crop";
  return "https://images.unsplash.com/photo-1563245372-f21724e3856d?w=800&auto=format&fit=crop";
}

if(manual){show("customer",false);show("manualUser");}else if(adminMode){show("customer",false);show("admin");}
if(!ok){document.body.insertAdjacentHTML("beforeend","<p style='padding:20px;color:#b00'>Firebase configuration is missing.</p>");return;}
firebase.initializeApp(cfg);db=firebase.firestore();storage=firebase.storage();auth=firebase.auth();

function totals(items,cp){let sub=items.reduce((n,x)=>n+x.price*x.qty,0),discount=calcDiscount(sub,cp);return{sub,discount,total:Math.max(0,sub-discount)}}
function calcDiscount(sub,cp){if(!cp||!cp.active||sub<Number(cp.minimum||0))return 0;let d=cp.type==="percent"?sub*Number(cp.value)/100:Number(cp.value);if(cp.maximum>0)d=Math.min(d,Number(cp.maximum));return Math.min(sub,d)}

async function loadPublic(){
  let [ps,cs,st]=await Promise.all([db.collection("products").where("active","==",true).get(),db.collection("coupons").where("active","==",true).get(),db.collection("settings").doc("shop").get()]);
  products=ps.docs.map(d=>({id:d.id,...d.data()}));coupons=cs.docs.map(d=>({id:d.id,...d.data()}));
  if(st.exists)settings={...settings,...st.data()};
  renderCategories();renderMenu();renderCart();
}
function renderCategories(){
  let cats=["All",...new Set(products.map(p=>p.category||"Other"))];
  $("categories").innerHTML=cats.map(c=>`<button class="${c===category?"active":""}" data-cat="${esc(c)}">${esc(c)}</button>`).join("");
}
$("categories").onclick=e=>{let b=e.target.closest("[data-cat]");if(b){category=b.dataset.cat;renderCategories();renderMenu();}};
function renderMenu(){
  let term=($("search")?.value||"").toLowerCase(),arr=products.filter(p=>(category==="All"||p.category===category)&&(`${p.name} ${p.description} ${p.comboContents||""}`).toLowerCase().includes(term));
  $("menuGrid").innerHTML=arr.length?arr.map(p=>`<article class="food"><img src="${esc(getAutoPhoto(p))}" alt="${esc(p.name)}"><div class="foodinfo"><h3>${esc(p.name)}</h3><p>${esc(p.description||p.comboContents||p.category||"Freshly prepared")}</p><div class="foodbottom"><span>${money(p.price)} ${p.oldPrice?`<small class="old">${money(p.oldPrice)}</small>`:""}</span><button data-add="${p.id}">＋ Add</button></div></div></article>`).join(""):"<p>No items in this category yet.</p>";
}
$("search").oninput=renderMenu;
$("menuGrid").onclick=e=>{let b=e.target.closest("[data-add]");if(b){let p=products.find(x=>x.id===b.dataset.add);if(p){let x=cart.find(x=>x.id===p.id);x?x.qty++:cart.push({...p,qty:1});renderCart();}}};
$("openCart").onclick=()=>show("cart");$("closeCart").onclick=()=>show("cart",false);
function renderCart(){
  if(!$("cartItems"))return;
  $("cartCount").textContent=cart.reduce((n,x)=>n+x.qty,0);
  $("cartItems").innerHTML=cart.map(x=>`<div class="cartline"><div><b>${esc(x.name)}</b><small>${money(x.price)} each</small></div><div class="qty"><button data-dec="${x.id}">−</button>${x.qty}<button data-inc="${x.id}">+</button></div></div>`).join("")||"<p>Your cart is empty.</p>";
  let t=totals(cart,promo);$("cartSubtotal").textContent=money(t.sub);$("cartDiscount").textContent=money(t.discount);$("cartTotal").textContent=money(t.total);
}
$("cartItems").onclick=e=>{let b=e.target.closest("[data-inc],[data-dec]");if(!b)return;let x=cart.find(x=>x.id===(b.dataset.inc||b.dataset.dec));if(x){x.qty+=b.dataset.inc?1:-1;if(x.qty<=0)cart=cart.filter(y=>y!==x);renderCart();}};
async function findCoupon(code,sub){let c=coupons.find(x=>x.code.toUpperCase()===code.trim().toUpperCase()&&x.active);if(!c)return null;if(sub<Number(c.minimum||0))return null;if(c.limit>0&&Number(c.used||0)>=c.limit)return null;return c;}
$("applyPromo").onclick=async()=>{let sub=totals(cart,null).sub;promo=await findCoupon($("promo").value,sub);$("promoMsg").textContent=promo?"Coupon applied.":"Coupon invalid, inactive or minimum order not met.";renderCart();};
$("placeOrder").onclick=async()=>{
  let name=$("buyerName").value.trim(),phone=$("buyerPhone").value.trim(),t=totals(cart,promo);
  if(name.length<2||!phoneOK(phone)||!cart.length){$("orderMsg").textContent="Enter name, valid mobile and add items.";return;}
  try{
    await db.collection("orders").add({name,phone:phone.replace(/\D/g,""),items:cart.map(x=>({id:x.id,name:x.name,qty:x.qty,price:x.price})),subtotal:t.sub,discount:t.discount,total:t.total,coupon:promo?.code||"",notes:$("buyerNotes").value.trim(),status:"Pending",createdAt:firebase.firestore.FieldValue.serverTimestamp()});
    if(promo)await db.collection("coupons").doc(promo.id).update({used:firebase.firestore.FieldValue.increment(1)});
    $("orderMsg").textContent="Order received! The shop will confirm it shortly.";cart=[];promo=null;renderCart();
  }catch(e){$("orderMsg").textContent="Could not place order. Please try again.";console.error(e);}
};
$("openStamp").onclick=()=>show("stampModal");$("closeStamp").onclick=()=>show("stampModal",false);
$("sendStamp").onclick=async()=>{
  let name=$("stampName").value.trim(),phone=$("stampPhone").value.trim();
  if(name.length<2||!phoneOK(phone)){$("stampMsg").textContent="Enter a valid name and mobile number.";return;}
  try{
    await db.collection("stampRequests").add({name,phone:phone.replace(/\D/g,""),status:"Pending",createdAt:firebase.firestore.FieldValue.serverTimestamp()});
    $("stampMsg").textContent="Request submitted. A partner will approve it after checking your purchase.";
  }catch(e){$("stampMsg").textContent="Unable to submit. Please try again.";console.error(e);}
};
if(!adminMode&&!manual)loadPublic().catch(console.error);
if(adminMode){
  auth.onAuthStateChanged(async u=>{
    user=u;show("login",!u);show("adminContent",!!u);$("identity").textContent=u?.email||"Not signed in";
    if(u){
      try{
        let p=await db.collection("partners").doc(u.email.toLowerCase()).get();
        if(!p.exists){await auth.signOut();$("loginError").textContent="This email is not approved as a partner.";return;}
        await loadAdmin();
      }catch(e){$("loginError").textContent=e.message;}
    }
  });
}
$("loginBtn").onclick=async()=>{try{await auth.signInWithEmailAndPassword($("email").value.trim(),$("password").value);}catch(e){$("loginError").textContent=e.message;}};
$("logout").onclick=()=>auth.signOut();
$("tabs").onclick=e=>{
  let b=e.target.closest("[data-tab]");if(!b)return;
  document.querySelectorAll("#tabs button").forEach(x=>x.classList.toggle("active",x===b));
  document.querySelectorAll(".page").forEach(x=>x.classList.add("hidden"));
  show("tab-"+b.dataset.tab);$("pageTitle").textContent=b.textContent.replace(/[▦▤☷％♙▣⚙▧]/g,"").trim();
};
async function loadAdmin(){
  let [ps,cs,os,ss,us,bs,st]=await Promise.all([db.collection("products").get(),db.collection("coupons").get(),db.collection("orders").orderBy("createdAt","desc").limit(100).get(),db.collection("stampRequests").orderBy("createdAt","desc").limit(100).get(),db.collection("customers").get(),db.collection("bills").orderBy("createdAt","desc").limit(20).get(),db.collection("settings").doc("shop").get()]);
  products=ps.docs.map(d=>({id:d.id,...d.data()}));coupons=cs.docs.map(d=>({id:d.id,...d.data()}));
  let orders=os.docs.map(d=>({id:d.id,...d.data()})),stamps=ss.docs.map(d=>({id:d.id,...d.data()}));
  if(st.exists)settings={...settings,...st.data()};
  $("pendingOrders").textContent=orders.filter(x=>x.status==="Pending").length;
  $("orderCount").textContent=orders.filter(x=>x.status==="Pending").length;
  $("pendingStamps").textContent=stamps.filter(x=>x.status==="Pending").length;
  $("customerCount").textContent=us.size;
  let today=new Date();today.setHours(0,0,0,0);
  $("sales").textContent=money(bs.docs.map(d=>d.data()).filter(x=>x.createdAt?.toDate()>=today).reduce((n,x)=>n+x.total,0));
  renderOrders(orders);$("latest").innerHTML=orders.slice(0,5).map(orderHTML).join("")||"No orders yet.";
  renderManageProducts();renderCoupons();renderStamps(stamps);
  $("customers").innerHTML=`<table><tr><th>Name</th><th>Mobile</th><th>Stamps</th><th>Last scan</th></tr>${us.docs.map(d=>{let x=d.data();return `<tr><td>${esc(x.name)}</td><td>${esc(x.phone)}</td><td>${x.stamps||0}</td><td>${stampDate(x.lastScanAt)}</td></tr>`}).join("")}</table>`;
  $("recentBills").innerHTML=bs.docs.map(d=>{let x=d.data();return `<div class="row"><span>${esc(x.name||"Walk-in")} • ${stampDate(x.createdAt)}</span><b>${money(x.total)}</b></div>`}).join("")||"No bills yet.";
  products=products.filter(x=>x.active!==false);renderPOS();
  $("shopName").value=settings.shopName||"MOMO BUS";$("shopPhone").value=settings.phone||"";$("stampGoal").value=settings.stampsRequired||10;$("reward").value=settings.rewardDescription||"";
  makeQR();
}
function orderHTML(x){return `<div class="row"><div><b>${esc(x.name)} · ${esc(x.phone)}</b><p>${(x.items||[]).map(i=>`${esc(i.name)} × ${i.qty}`).join(", ")} • ${stampDate(x.createdAt)}<br>${esc(x.notes||"")}</p><b>${money(x.total)}</b> <small>${esc(x.status)}</small></div><div class="actions">${["Accepted","Preparing","Ready","Completed","Rejected"].map(s=>`<button data-order="${x.id}" data-status="${s}" class="soft">${s}</button>`).join("")}</div></div>`}
function renderOrders(arr){$("orders").innerHTML=arr.map(orderHTML).join("")||"No online orders.";}
$("orders").onclick=async e=>{let b=e.target.closest("[data-order]");if(b){await db.collection("orders").doc(b.dataset.order).update({status:b.dataset.status,updatedBy:user.email,updatedAt:firebase.firestore.FieldValue.serverTimestamp()});loadAdmin();}};
$("latest").onclick=$("orders").onclick;$("reloadOrders")?.addEventListener("click",loadAdmin);
function renderManageProducts(){
  $("products").innerHTML=products.map(p=>`<div class="row"><img src="${esc(getAutoPhoto(p))}" alt=""><div style="flex:1"><b>${esc(p.name)}</b><p>${esc(p.category)} · ${money(p.price)} ${p.comboContents?"· COMBO":""}</p></div><div class="actions"><button class="soft" data-edit="${p.id}">Edit</button><button class="danger" data-del="${p.id}">Delete</button></div></div>`).join("")||"No items added.";
}
$("products").onclick=async e=>{
  let b=e.target.closest("[data-edit],[data-del]");if(!b)return;
  let p=products.find(x=>x.id===(b.dataset.edit||b.dataset.del));
  if(b.dataset.del){if(confirm("Delete this menu item?")){await db.collection("products").doc(p.id).delete();loadAdmin();}return;}
  $("pid").value=p.id;$("pname").value=p.name;$("pcat").value=p.category;$("pprice").value=p.price;$("pold").value=p.oldPrice||"";
  $("pdesc").value=p.description||"";$("pcombo").value=p.comboContents||"";$("pimageUrl").value=p.imageUrl||"";
  $("preview").innerHTML=`<img width="120" src="${esc(getAutoPhoto(p))}">`;window.scrollTo(0,0);
};
$("clearProduct").onclick=()=>{$("productForm").reset();$("pid").value="";$("preview").innerHTML="";};
$("productForm").onsubmit=async e=>{
  e.preventDefault();
  let id=$("pid").value,name=$("pname").value.trim(),category=$("pcat").value.trim(),price=Number($("pprice").value);
  let imageUrl=$("pimageUrl").value.trim();
  try{
    let data={name,category,price,oldPrice:Number($("pold").value)||0,description:$("pdesc").value.trim(),comboContents:$("pcombo").value.trim(),imageUrl,active:true,updatedAt:firebase.firestore.FieldValue.serverTimestamp()};
    if(id)await db.collection("products").doc(id).update(data);
    else await db.collection("products").add({...data,createdAt:firebase.firestore.FieldValue.serverTimestamp()});
    $("productMsg").textContent="Menu item saved!";$("productForm").reset();$("pid").value="";$("preview").innerHTML="";await loadAdmin();
  }catch(err){$("productMsg").textContent=err.message;}
};
function renderCoupons(){$("coupons").innerHTML=coupons.map(c=>`<div class="row"><div><b>${esc(c.code)}</b><p>${c.type==="percent"?c.value+"%":money(c.value)} off · Min ${money(c.minimum)} · ${c.active?"Active":"Inactive"} · Used ${c.used||0}/${c.limit||"∞"}</p></div><div class="actions"><button class="soft" data-toggle-coupon="${c.id}" data-active="${!c.active}">${c.active?"Disable":"Enable"}</button><button class="danger" data-delete-coupon="${c.id}">Delete</button></div></div>`).join("")||"No coupons.";}
$("couponForm").onsubmit=async e=>{e.preventDefault();let code=$("ccode").value.trim().toUpperCase();try{await db.collection("coupons").doc(code).set({code,type:$("ctype").value,value:Number($("cvalue").value),minimum:Number($("cmin").value)||0,maximum:Number($("cmax").value)||0,limit:Number($("climit").value)||0,active:$("cactive").checked,used:0,updatedAt:firebase.firestore.FieldValue.serverTimestamp()},{merge:true});$("couponMsg").textContent="Coupon saved.";e.target.reset();await loadAdmin();}catch(err){$("couponMsg").textContent=err.message;}};
$("coupons").onclick=async e=>{let b=e.target.closest("[data-toggle-coupon],[data-delete-coupon]");if(!b)return;let id=b.dataset.toggleCoupon||b.dataset.deleteCoupon;if(b.dataset.deleteCoupon)await db.collection("coupons").doc(id).delete();else await db.collection("coupons").doc(id).update({active:b.dataset.active==="true"});loadAdmin();};
function renderStamps(arr){$("stamps").innerHTML=arr.map(x=>`<div class="row"><div><b>${esc(x.name)} · ${esc(x.phone)}</b><p>${stampDate(x.createdAt)} · ${esc(x.status)}</p></div>${x.status==="Pending"?`<div class="actions"><button data-approve="${x.id}">Approve</button><button class="danger" data-reject="${x.id}">Reject</button></div>`:""}</div>`).join("")||"No requests.";}
$("stamps").onclick=async e=>{let b=e.target.closest("[data-approve],[data-reject]");if(!b)return;let id=b.dataset.approve||b.dataset.reject,ref=db.collection("stampRequests").doc(id);try{await db.runTransaction(async tx=>{let r=await tx.get(ref);if(!r.exists||r.data().status!=="Pending")throw Error("Already processed.");let x=r.data();if(b.dataset.approve){let cr=db.collection("customers").doc(x.phone),c=await tx.get(cr),n=(c.exists?c.data().stamps||0:0)+1;tx.set(cr,{name:x.name,phone:x.phone,stamps:n,lastScanAt:x.createdAt,lastStampAt:firebase.firestore.FieldValue.serverTimestamp()},{merge:true});tx.update(ref,{status:"Approved",approvedBy:user.email,approvedAt:firebase.firestore.FieldValue.serverTimestamp(),stampNumber:n});}else tx.update(ref,{status:"Rejected",rejectedBy:user.email,rejectedAt:firebase.firestore.FieldValue.serverTimestamp()});});loadAdmin();}catch(err){alert(err.message);}};
let billCoupon=null;
function renderPOS(){let term=$("posSearch").value.toLowerCase();$("pos").innerHTML=products.filter(p=>p.name.toLowerCase().includes(term)).map(p=>`<div class="positem"><span>${esc(p.name)} · ${money(p.price)}</span><button data-pos="${p.id}">+</button></div>`).join("");}
$("posSearch").oninput=renderPOS;$("pos").onclick=e=>{let b=e.target.closest("[data-pos]");if(!b)return;let p=products.find(x=>x.id===b.dataset.pos),x=bill.find(x=>x.id===p.id);x?x.qty++:bill.push({...p,qty:1});renderBill();};
function renderBill(){let t=totals(bill,billCoupon);$("billItems").innerHTML=bill.map(x=>`<div class="billrow"><span>${esc(x.name)} × ${x.qty}</span><b>${money(x.price*x.qty)}</b></div>`).join("")||"No items";$("subtotal").textContent=money(t.sub);$("grand").textContent=money(t.total);}
$("applyBillCoupon").onclick=async()=>{billCoupon=await findCoupon($("billCoupon").value,totals(bill,null).sub);$("billCouponMsg").textContent=billCoupon?"Coupon applied":"Coupon invalid or minimum not met";renderBill();};
$("saveBill").onclick=async()=>{
  let name=$("bname").value.trim(),phone=$("bphone").value.trim(),t=totals(bill,billCoupon);
  if(!bill.length){$("billMsg").textContent="Add items first.";return;}
  try{
    await db.collection("bills").add({name,phone,items:bill.map(x=>({name:x.name,qty:x.qty,price:x.price})),subtotal:t.sub,discount:t.discount,total:t.total,coupon:billCoupon?.code||"",createdBy:user.email,createdAt:firebase.firestore.FieldValue.serverTimestamp()});
    if(billCoupon)await db.collection("coupons").doc(billCoupon.id).update({used:firebase.firestore.FieldValue.increment(1)});
    let html=`<h2>MOMO BUS</h2><p>${esc(name)} ${esc(phone)}</p>${bill.map(x=>`<p>${esc(x.name)} × ${x.qty} — ${money(x.price*x.qty)}</p>`).join("")}<hr><p>Subtotal ${money(t.sub)}</p><p>Discount ${money(t.discount)}</p><h2>Total ${money(t.total)}</h2><p>Thank you!</p>`;
    let w=window.open("","_blank","width=360,height=600");w.document.write(`<html><body style="font:14px Arial;padding:20px">${html}<script>window.print()<\/script></body></html>`);
    bill=[];billCoupon=null;renderBill();$("billMsg").textContent="Bill saved. Print dialog opened.";loadAdmin();
  }catch(err){$("billMsg").textContent=err.message;}
};
$("settingsForm").onsubmit=async e=>{e.preventDefault();settings={shopName:$("shopName").value.trim(),phone:$("shopPhone").value.trim(),stampsRequired:Number($("stampGoal").value)||10,rewardDescription:$("reward").value.trim()};await db.collection("settings").doc("shop").set(settings,{merge:true});$("settingsMsg").textContent="Settings saved.";};
function makeQR(){let url=location.origin+location.pathname;$("qr").innerHTML="";new QRCode($("qr"),{text:url,width:180,height:180});$("qrUrl").textContent=url;$("settingsQr").textContent=url;}
$("printQr").onclick=()=>window.print();
})();