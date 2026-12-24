# MOMO BUS — Fresh Bites 🥟

Street-food cart website: menu, cart, pickup/delivery ordering, order
tracking, loyalty stamps, promo coupons and a partner dashboard.

**Live site:** https://sanjaylohchab.github.io/momos-bus/

## How it works (zero cost)

- Plain HTML/CSS/JavaScript — no build step. Hosted free on **GitHub Pages**.
- **Firebase Auth + Firestore** (free tier) for partner login, menu, orders,
  coupons, loyalty, accounting and shop settings.
- **No Firebase Storage** — menu photos live in this repo's `images/` folder.
- No SMS/OTP, no payment gateway. Customers pay Cash/UPI at the cart.

## For customers

- Browse/search the menu, filter by category, pick half/full variants.
- Cart with promo codes, pickup or home delivery (when the shop enables it).
- Every order gets a code like `MB-AB12CD34` — use **Track order** with the
  code + mobile number to see Pending → Preparing → Ready → Completed.
- Location, timing, Open/Closed badge, Call / WhatsApp / Directions buttons
  appear once the partner fills them in Shop Settings.

## For partners

Tap **Partner** (top-right corner) and sign in with email **or** 10-digit
mobile number + password.

Dashboard tabs:

- **Orders** — live orders with sound + pending badge, status dropdown
  (Pending/Preparing/Ready/Completed/Cancelled), Call/WhatsApp customer.
- **Menu** — add/edit/delete items, price, category (new category creates its
  own filter button), description, veg/egg/non-veg mark, pieces, half/full
  variants, photo, visible/sold-out switches, ↑↓ ordering.
  First time: tap **Add starter menu** to load the 14 starter items.
- **Coupons** — add/edit/on-off/delete promo codes (percent or flat ₹).
- **Loyalty** — approve/reject stamp requests.
- **Accounting** — income, expenses, partner withdrawals, 50/50 split report.
- **Shop Settings** — shop name, address, landmark, Google Maps link, phone,
  WhatsApp, opening/closing time + open days (overnight hours supported),
  holiday-closed switch, delivery on/off + charge + minimum order,
  preparation time, UPI ID.
- **Partners** (main partners only) — approve up to 10 extra partners.

### Adding a partner (two steps)

1. **Firebase Console → Authentication → Users → Add user.**
   - Email partner: use their real email.
   - Mobile partner: use `<10-digit-number>@momosbus.local`
     (example: `9876543210@momosbus.local`) — they will simply type their
     mobile number on the login screen. No OTP, no SMS cost.
   - Set a password and share it with the partner privately.
2. **Website → Partner → Partners tab → Add partner** with the same email or
   mobile number. Without this step the dashboard will not open for them.

The two main partner emails are fixed in `firestore.rules` and always work,
so the owner can never be locked out. Removing a partner in the Partners tab
blocks the dashboard immediately (also delete/disable their Auth user in the
Firebase Console for a full block).

## Photos

Bundled photos are in `images/` (free Pexels stock, compressed for fast
loading). To change an item photo: upload the new photo into `images/` on
GitHub, then in Dashboard → Menu → Edit item, set the photo path, e.g.
`images/my-new-photo.jpg`. A full `https://` photo link also works.

## Deploy / update steps

1. Upload the website files to this repo's root on GitHub
   (`index.html`, `style.css`, `app.js`, `favicon.svg`, `README.md`,
   `firebase.json`, `firestore.rules`, `storage.rules`) and the `images/`
   folder. Keep the existing `firebase-config.js` as it is — it already
   points to the `momos-bus` Firebase project.
2. **Firebase Console → Firestore Database → Rules** → paste the contents of
   `firestore.rules` → **Publish**. (Needed for order tracking, coupons
   management and partner approvals.)
3. **Firebase Console → Storage → Rules** → paste `storage.rules` →
   **Publish** (denies everything; Storage is not used).
4. GitHub Pages serves the site automatically from the `main` branch.
5. Sign in as partner, fill **Shop Settings**, and if the menu is empty tap
   **Menu → Add starter menu**.

## Files

| File | Purpose |
|---|---|
| `index.html` | Page structure |
| `style.css` | Cream/red theme, mobile-first |
| `app.js` | Menu, cart, ordering, tracking, partner dashboard |
| `firebase-config.js` | Firebase project config (unchanged) |
| `firestore.rules` | Database security rules |
| `storage.rules` | Deny-all (Storage unused) |
| `firebase.json` | Firebase CLI config (GitHub Pages is the live host) |
| `favicon.svg` | Browser tab icon |
| `images/` | Menu photos |
