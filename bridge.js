/* Project Management 7/11 mobile — runtime bridge.
   The app was written for the Claude artifact runtime (window.claude.use). This file provides the same
   calls on top of Firebase so the same app runs as an installable web app (PWA) and inside the
   Android / iOS shell (Capacitor):
     db        -> Cloud Firestore (offline cache on, works without network and syncs later)
     user      -> Firebase Authentication (email + password), team access list in config/team
     assets    -> photos and files stored in Firestore (chunked) — no paid Storage bucket needed
     downloads -> browser download, or the phone's share sheet inside the Android / iOS app
     sample    -> not available outside Claude (AI features are hidden by the app) */
(function () {
  "use strict";
  const VERSION = "4.3.0";
  const CFG_KEY = "sl.firebaseConfig";
  const isNative = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());

  /* ---------- small UI kit for the setup / login screens ---------- */
  const css = `
  .slb-ov{position:fixed;inset:0;z-index:2147483000;background:#F3F5F8;display:flex;align-items:center;justify-content:center;padding:max(16px,env(safe-area-inset-top)) 16px max(16px,env(safe-area-inset-bottom));font:15px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;color:#142033;overflow:auto}
  .slb-card{background:#fff;border:1px solid #DBE0E8;border-radius:12px;max-width:420px;width:100%;padding:22px 20px;box-shadow:0 8px 30px rgba(20,32,51,.08)}
  .slb-card h1{font-size:21px;margin:0 0 4px}.slb-card p{margin:0 0 12px;color:#4B576A;font-size:14px}
  .slb-card label{display:block;font-size:12.5px;font-weight:600;color:#4B576A;margin:10px 0 4px}
  .slb-card input,.slb-card textarea{width:100%;box-sizing:border-box;font:inherit;font-size:16px;padding:10px 11px;border:1px solid #C9D0DB;border-radius:8px;background:#fff;color:#142033}
  .slb-card textarea{min-height:150px;font-family:ui-monospace,Menlo,monospace;font-size:12.5px}
  .slb-row{display:flex;gap:8px;margin-top:14px;flex-wrap:wrap}.slb-row button{flex:1}
  .slb-btn{font:inherit;font-weight:600;border-radius:8px;padding:11px 14px;border:1px solid #C9D0DB;background:#fff;color:#142033;cursor:pointer;min-height:44px}
  .slb-btn.pri{background:#2A43C2;border-color:#2A43C2;color:#fff}.slb-btn:disabled{opacity:.6}
  .slb-link{background:none;border:0;color:#2A43C2;font:inherit;font-size:13.5px;padding:6px 0;cursor:pointer}
  .slb-msg{font-size:13px;margin-top:10px;min-height:18px}.slb-msg.err{color:#C2413A}.slb-msg.ok{color:#1E7A4C}
  .slb-brand{display:flex;align-items:center;gap:8px;font-weight:700;font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:#2A43C2;margin-bottom:12px}
  .slb-brand i{width:12px;height:16px;border-left:3px solid #C2413A;background:repeating-linear-gradient(#fff 0 3px,#DBE0E8 3px 4px)}
  .slb-acc{margin-left:4px}
  .slb-menu{position:fixed;inset:0;z-index:2147483001;background:rgba(14,19,27,.45);display:flex;align-items:flex-end;justify-content:center}
  .slb-sheet{background:#fff;color:#142033;width:100%;max-width:480px;border-radius:14px 14px 0 0;padding:16px 16px max(16px,env(safe-area-inset-bottom));font:15px/1.45 system-ui,-apple-system,sans-serif}
  .slb-sheet h3{margin:0 0 2px;font-size:17px}.slb-sheet .sub{color:#7A8597;font-size:13px;margin-bottom:10px;word-break:break-all}
  .slb-sheet button.it{display:block;width:100%;text-align:left;font:inherit;padding:12px 4px;border:0;border-top:1px solid #EBEEF3;background:none;color:inherit;cursor:pointer}`;
  const st = document.createElement("style"); st.textContent = css; (document.head || document.documentElement).appendChild(st);
  const h = (html) => { const d = document.createElement("div"); d.innerHTML = html.trim(); return d.firstChild; };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  function screen(html) { const old = document.querySelector(".slb-ov"); if (old) old.remove(); const el = h(`<div class="slb-ov" role="dialog" aria-modal="true"><div class="slb-card"><div class="slb-brand"><i></i>Project Management 7/11</div>${html}</div></div>`); (document.body || document.documentElement).appendChild(el); return el; }
  const closeScreen = () => document.querySelector(".slb-ov")?.remove();
  const whenBody = () => new Promise((r) => (document.body ? r() : document.addEventListener("DOMContentLoaded", r, { once: true })));

  /* ---------- Firebase project settings (from firebase-config.js, or pasted once on this device) ---------- */
  function parseConfig(text) {
    const t = String(text || "").replace(/[\u201C\u201D\u201E\u2033]/g, '"').replace(/[\u2018\u2019\u2032]/g, "'").replace(/\u00A0/g, " ");
    try { const j = JSON.parse(t); if (j && j.apiKey && j.projectId) return j; } catch {}
    const o = {}; ["apiKey", "authDomain", "projectId", "storageBucket", "messagingSenderId", "appId", "measurementId"].forEach((k) => { const m = t.match(new RegExp("[\"']?" + k + "[\"']?\\s*:\\s*[\"'`]([^\"'`]+)[\"'`]")); if (m) o[k] = m[1]; });
    return o.apiKey && o.projectId ? o : null;
  }
  function savedConfig() {
    const f = window.FIREBASE_CONFIG; if (f && f.apiKey && f.projectId && !/PASTE|YOUR_/i.test(f.apiKey)) return f;
    try { return JSON.parse(localStorage.getItem(CFG_KEY) || "null"); } catch { return null; }
  }
  async function askConfig() {
    await whenBody();
    return new Promise((res) => {
      const el = screen(`<h1>Connect your Firebase project</h1><p>One-time setup on this phone. In Firebase console → Project settings → Your apps → Web app, copy the <b>firebaseConfig</b> block and paste it here.</p>
        <label for="slb-cfg">firebaseConfig</label><textarea id="slb-cfg" autocapitalize="off" autocorrect="off" autocomplete="off" spellcheck="false" placeholder='const firebaseConfig = {\n  apiKey: "…",\n  authDomain: "….firebaseapp.com",\n  projectId: "…",\n  …\n};'></textarea>
        <div class="slb-row"><button class="slb-btn pri" id="slb-go">Save and continue</button></div><div class="slb-msg" id="slb-m"></div>
        <div style="border-top:1px solid #DBE0E8;margin:18px 0 0;padding-top:14px"><p><b>No Firebase yet?</b> Start now on this phone only — no login, works offline. Team sync can be added later (Backup → Restore).</p>
        <div class="slb-row"><button class="slb-btn" id="slb-loc">Use on this phone only</button></div></div>`);
      el.querySelector("#slb-loc").onclick = () => { try { localStorage.setItem(MODE_KEY, "local"); } catch {} location.reload(); };
      el.querySelector("#slb-go").onclick = () => { const c = parseConfig(el.querySelector("#slb-cfg").value); if (!c) { el.querySelector("#slb-m").className = "slb-msg err"; el.querySelector("#slb-m").textContent = "Couldn't read apiKey and projectId — paste the whole firebaseConfig block."; return; } localStorage.setItem(CFG_KEY, JSON.stringify(c)); closeScreen(); res(c); };
    });
  }

  /* ---------- phone-only mode: the same Firestore calls, kept in this phone's storage (IndexedDB) ---------- */
  const MODE_KEY = "sl.mode", isLocal = () => { try { const m = localStorage.getItem(MODE_KEY); return m === "local" || (!m && !savedConfig()); } catch { return false; } }; // no Firebase set up = starts straight away on this phone
  async function localFirebase() {
    const idb = await new Promise((res, rej) => { const r = indexedDB.open("site-ledger-local", 1); r.onupgradeneeded = () => r.result.createObjectStore("docs"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error || new Error("Phone storage not available")); });
    const store = new Map();
    await new Promise((res, rej) => { const t = idb.transaction("docs", "readonly"), os = t.objectStore("docs"), c = os.openCursor(); c.onsuccess = () => { const k = c.result; if (k) { store.set(k.key, k.value); k.continue(); } else res(); }; c.onerror = () => rej(c.error); });
    try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch {}
    const put = (k, v) => new Promise((res, rej) => { const t = idb.transaction("docs", "readwrite"); v === undefined ? t.objectStore("docs").delete(k) : t.objectStore("docs").put(v, k); t.oncomplete = res; t.onerror = () => rej(t.error || new Error("Phone storage is full")); t.onabort = () => rej(t.error || new Error("Phone storage is full")); });
    const subs = new Set(), clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
    const merge = (a, b) => { const o = { ...(a || {}) }; Object.entries(b).forEach(([k, v]) => { o[k] = v && typeof v === "object" && !Array.isArray(v) && o[k] && typeof o[k] === "object" && !Array.isArray(o[k]) ? merge(o[k], v) : v; }); return o; };
    let pending = 0; const fire = () => { if (pending++) return; setTimeout(() => { pending = 0; subs.forEach((s) => s.run()); }, 0); };
    const meta = { fromCache: true, hasPendingWrites: false };
    const dsnap = (path) => ({ id: path.split("/").pop(), exists: store.has(path), data: () => clone(store.get(path)), metadata: meta, ref: docRef(path) });
    const qsnap = (path) => { const pre = path + "/", docs = [...store.keys()].filter((k) => k.startsWith(pre) && !k.slice(pre.length).includes("/")).sort().map(dsnap); return { docs, size: docs.length, empty: !docs.length, metadata: meta, docChanges: () => docs.map((d) => ({ type: "added", doc: d })) }; };
    const write = async (path, v) => { if (v === undefined) store.delete(path); else store.set(path, v); fire(); await put(path, v); };
    function docRef(path) {
      return { id: path.split("/").pop(), path,
        get: async () => dsnap(path),
        set: (d, o) => write(path, clone(o && o.merge ? merge(store.get(path), d) : d)),
        update: (d) => write(path, clone(merge(store.get(path), d))),
        delete: () => write(path, undefined),
        onSnapshot: (fn) => { const s = { run: () => fn(dsnap(path)) }; subs.add(s); setTimeout(s.run, 0); return () => subs.delete(s); },
        collection: (c) => colRef(path + "/" + c) };
    }
    function colRef(path) {
      const q = { get: async () => qsnap(path), onSnapshot: (a, b) => { const fn = typeof a === "function" ? a : b; const s = { run: () => fn(qsnap(path)) }; subs.add(s); setTimeout(s.run, 0); return () => subs.delete(s); } };
      q.where = q.orderBy = q.limit = () => q;
      return { id: path.split("/").pop(), path, doc: (id) => docRef(path + "/" + (id || Date.now().toString(36) + Math.random().toString(36).slice(2, 10))), ...q };
    }
    const fs = { settings() {}, enablePersistence: async () => {}, collection: colRef, doc: docRef };
    const user = { uid: "local", email: "this-phone@local" };
    const auth = { currentUser: user, setPersistence: async () => {}, onAuthStateChanged: (f) => { setTimeout(() => f(user), 0); return () => {}; }, signOut: async () => {} };
    const app = { options: { projectId: "this phone only" } };
    const F = { apps: [app], app: () => app, initializeApp: () => app, firestore: () => fs, auth: () => auth };
    F.auth.Auth = { Persistence: { LOCAL: "local" } };
    return F;
  }

  /* ---------- sign in ---------- */
  const errText = (e) => { const c = (e && e.code) || ""; return ({ "auth/invalid-credential": "Email or password is wrong.", "auth/wrong-password": "Email or password is wrong.", "auth/user-not-found": "No account with this email — choose Create account.", "auth/email-already-in-use": "An account with this email already exists — sign in instead.", "auth/weak-password": "Password must be at least 6 characters.", "auth/invalid-email": "Enter a valid email address.", "auth/network-request-failed": "No internet connection. Connect once to sign in; after that the app works offline.", "auth/too-many-requests": "Too many tries — wait a minute and try again." })[c] || (e && e.message) || String(e); };
// A registration code is the sign-in name. No e-mail is ever sent to this address.
  const CODE_DOMAIN = "@siteledger.example.com", codeMail = (c) => String(c).trim().toLowerCase().replace(/[^a-z0-9-]/g, "") + CODE_DOMAIN;
  const isCodeUser = (u) => String(u.email || "").toLowerCase().endsWith(CODE_DOMAIN);
  let JUST_IN = false;
  async function askLogin(auth) {
    await whenBody();
    return new Promise((res) => {
      let mode = "code"; // code = team member, own = owner, new = owner's first time
      const el = screen(`<h1 id="slb-t"></h1><p id="slb-s"></p>
        <label for="slb-e" id="slb-el"></label><input id="slb-e" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false">
        <label for="slb-p">Password</label><input id="slb-p" type="password" autocomplete="current-password">
        <div class="slb-row"><button class="slb-btn pri" id="slb-go"></button></div>
        <div style="display:flex;justify-content:space-between;gap:12px;margin-top:6px"><button class="slb-link" id="slb-sw"></button><button class="slb-link" id="slb-x"></button></div>
        <button class="slb-link" id="slb-nw"></button><div class="slb-msg" id="slb-m"></div>`);
      const $ = (s) => el.querySelector(s), msg = (t, k) => { $("#slb-m").className = "slb-msg " + (k || ""); $("#slb-m").textContent = t || ""; };
      const draw = () => { const c = mode === "code"; $("#slb-t").textContent = c ? "Sign in" : mode === "own" ? "Owner sign in" : "Set up owner account";
        $("#slb-s").textContent = c ? "Enter the registration code and password given by your office." : mode === "own" ? "Use your own email and password." : "Only the email fixed as owner on the server is accepted.";
        $("#slb-el").textContent = c ? "Registration code" : "Email"; $("#slb-e").type = c ? "text" : "email"; $("#slb-e").placeholder = c ? "e.g. CON-4827" : "";
        $("#slb-go").textContent = mode === "new" ? "Create owner account" : "Sign in"; $("#slb-sw").textContent = c ? "I am the owner" : "I have a registration code";
        $("#slb-x").textContent = mode === "own" ? "Forgot password" : ""; $("#slb-nw").textContent = mode === "own" ? "First time? Set up owner account" : ""; msg(""); };
      draw();
      $("#slb-sw").onclick = () => { mode = mode === "code" ? "own" : "code"; $("#slb-e").value = ""; draw(); };
      $("#slb-nw").onclick = () => { mode = "new"; draw(); };
      $("#slb-x").onclick = async () => { const e = $("#slb-e").value.trim(); if (!e) return msg("Enter your email first.", "err"); try { await auth.sendPasswordResetEmail(e); msg("Password reset link sent to " + e, "ok"); } catch (x) { msg(errText(x), "err"); } };
      const go = async () => { const v = $("#slb-e").value.trim(), p = $("#slb-p").value;
        if (mode === "code" && v.includes("@")) { mode = "own"; draw(); return msg("An email is for the owner only. Press Sign in again, or Set up owner account if this is the first time.", "err"); } if (!v || !p) return msg(mode === "code" ? "Enter the code and password." : "Enter email and password.", "err"); $("#slb-go").disabled = true; msg("Please wait…");
        try { const r = mode === "new" ? await auth.createUserWithEmailAndPassword(v, p) : await auth.signInWithEmailAndPassword(mode === "code" ? codeMail(v) : v, p);
          if (mode === "new") { try { await r.user.sendEmailVerification(); } catch {} } JUST_IN = true; closeScreen(); res(r.user); }
        catch (x) { msg(mode === "code" ? errText(x).replace(/^Email or password/, "Code or password").replace(/ — choose Create account/, "").replace("this email", "this code") : errText(x), "err"); } finally { $("#slb-go").disabled = false; } };
      $("#slb-go").onclick = go; $("#slb-p").addEventListener("keydown", (ev) => { if (ev.key === "Enter") go(); });
    });
  }

  /* ---------- Firestore with the app's document shapes ---------- */
  // Firestore can't hold an array directly inside an array, nor undefined values or empty keys: encode on write, decode on read.
  const enc = (v) => Array.isArray(v) ? v.map((x) => (Array.isArray(x) ? { __a: enc(x) } : enc(x)))
    : v && typeof v === "object" && !(v instanceof Date) ? Object.fromEntries(Object.entries(v).filter(([k, x]) => x !== undefined && k !== "" && typeof x !== "function").map(([k, x]) => [k, enc(x)])) : v;
  const dec = (v) => Array.isArray(v) ? v.map(dec)
    : v && typeof v === "object" && typeof v.toDate !== "function" ? (Object.keys(v).length === 1 && "__a" in v ? dec(v.__a) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, dec(x)])))
    : v && typeof v.toDate === "function" ? v.toDate().toISOString() : v;
  const wrapDocSnap = (d) => ({ id: d.id, exists: typeof d.exists === "function" ? d.exists() : !!d.exists, data: () => { const x = d.data(); return x == null ? undefined : dec(x); }, metadata: d.metadata, ref: d.ref });
  const wrapQuery = (s) => ({ docs: s.docs.map(wrapDocSnap), size: s.size, empty: s.empty, metadata: s.metadata, docChanges: () => s.docChanges().map((c) => ({ type: c.type, doc: wrapDocSnap(c.doc) })), forEach: (fn) => s.docs.map(wrapDocSnap).forEach(fn) });
  // A Firestore write is applied to the local cache at once but its promise waits for the server. On site with no
  // network that would leave the app waiting, so continue as soon as the write is queued and report a later refusal.
  const queued = (p) => { p.catch((e) => { const t = document.getElementById("toast"); if (t) { t.textContent = "Not saved to the server: " + (e && e.code === "permission-denied" ? "not allowed for your role" : (e && e.message) || e); t.hidden = false; setTimeout(() => (t.hidden = true), 6000); } });
    return Promise.race([p, new Promise((r) => setTimeout(r, navigator.onLine ? 6000 : 250))]); };
  function wrapDoc(ref) {
    return { id: ref.id, path: ref.path,
      get: async () => wrapDocSnap(await ref.get()),
      set: (d, o) => queued(ref.set(enc(d), o && o.merge ? { merge: true } : undefined)),
      update: (d) => queued(ref.set(enc(d), { merge: true })),
      delete: () => queued(ref.delete()),
      onSnapshot: (fn, err) => ref.onSnapshot((s) => fn(wrapDocSnap(s)), err),
      collection: (p) => wrapCol(ref.collection(p)) };
  }
  function wrapCol(ref) {
    const q = (r) => ({ get: async () => wrapQuery(await r.get()), onSnapshot: (fn, err) => r.onSnapshot({ includeMetadataChanges: ref.path === "projects" }, (s) => fn(wrapQuery(s)), err || (() => {})),
      where: (...a) => q(r.where(...a)), orderBy: (...a) => q(r.orderBy(...a)), limit: (n) => q(r.limit(n)) });
    return { id: ref.id, path: ref.path, doc: (id) => wrapDoc(id ? ref.doc(id) : ref.doc()), ...q(ref) };
  }
  // a person with chosen works may only ask the server for those works, so the lists are asked for by id
  // and is listened to one work at a time (a list request the rules can't prove safe would be refused as a whole)
  function scoped(fs, p) { const t = TEAM && TEAM.me; const one = p === "team" && t && !["admin", "eic", "se"].includes(t.role); if (!one){ if (!t || !Array.isArray(t.projects) || !["projects", "contracts", "decisions"].includes(p)) return null; }
    const ids = one ? [ME.uid] : [...new Set(p === "contracts" ? t.contracts || [] : t.projects)], byPid = p === "decisions", c = fs.collection(p), src = ids.map((id) => (byPid ? c.where("pid", "==", id) : c.doc(id)));
    const join = (parts) => { const docs = parts.flatMap((x) => (byPid ? x.docs.map(wrapDocSnap) : [wrapDocSnap(x)].filter((d) => d.exists))); return { docs, size: docs.length, empty: !docs.length, metadata: { fromCache: parts.some((x) => x.metadata && x.metadata.fromCache) }, docChanges: () => [], forEach: (f) => docs.forEach(f) }; };
    return { get: async () => join((await Promise.all(src.map((r) => r.get().catch(() => null)))).filter(Boolean)),
      onSnapshot: (f) => { const last = ids.map(() => undefined); const fire = () => { if (last.every((x) => x !== undefined)) f(join(last.filter(Boolean))); };
        const un = src.map((r, k) => r.onSnapshot({ includeMetadataChanges: true }, (x) => { last[k] = x; fire(); }, () => { last[k] = null; fire(); })); if (!ids.length) setTimeout(fire, 0); return () => un.forEach((u) => u()); } }; }
  const wrapDb = (fs) => ({ collection: (p) => { const c = wrapCol(fs.collection(p)), q = scoped(fs, p); return q ? { ...c, ...q } : c; }, doc: (p) => wrapDoc(fs.doc(p)) });

  /* ---------- photos & files kept in Firestore (chunked), addressed as fsmedia:<id> ---------- */
  const CHUNK = 700000; // characters of base64 per document (Firestore's limit is ~1 MB per document)
  const blobCache = new Map(), urlCache = new Map();
  const b64of = async (blob) => { const u = new Uint8Array(await blob.arrayBuffer()); let s = ""; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); };
  const blobOf = (b64, type) => { const bin = atob(b64), a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return new Blob([a], { type: type || "application/octet-stream" }); };
  let FS = null, ME = null;
  async function mediaGet(id) {
    if (blobCache.has(id)) return blobCache.get(id);
    const p = (async () => { const m = await FS.doc("media/" + id).get(); if (!m.exists) throw new Error("File not found"); const meta = m.data(); let s = ""; for (let k = 0; k < (meta.n || 1); k++) { const c = await FS.doc(`media/${id}/c/${k}`).get(); s += (c.data() || {}).d || ""; } return blobOf(s, meta.type); })();
    blobCache.set(id, p); p.catch(() => blobCache.delete(id)); return p;
  }
  const mediaUrl = async (id) => { if (!urlCache.has(id)) urlCache.set(id, mediaGet(id).then((b) => URL.createObjectURL(b))); return urlCache.get(id); };
  const assets = {
    async upload(blob) {
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 10), type = blob.type || "application/octet-stream", b64 = await b64of(blob), n = Math.max(1, Math.ceil(b64.length / CHUNK));
      for (let k = 0; k < n; k++) await queued(FS.doc(`media/${id}/c/${k}`).set({ d: b64.slice(k * CHUNK, (k + 1) * CHUNK) }));
      await queued(FS.doc("media/" + id).set({ type, size: blob.size, n, name: blob.name || "", by: ME && ME.email || "", at: new Date().toISOString() }));
      blobCache.set(id, Promise.resolve(blob));
      return { id, url: "fsmedia:" + id, sizeBytes: blob.size, contentType: type };
    },
    async list() { return { assets: [], usage: {} }; },
    async delete(id) { id = String(id).replace(/^fsmedia:/, ""); try { const m = await FS.doc("media/" + id).get(); const n = (m.data() || {}).n || 1; for (let k = 0; k < n; k++) await FS.doc(`media/${id}/c/${k}`).delete(); await FS.doc("media/" + id).delete(); } catch {} blobCache.delete(id); urlCache.delete(id); },
  };
  // fetch("fsmedia:…") is how the app reads a photo into Word / Excel — answer it from Firestore
  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input, init) => { const u = typeof input === "string" ? input : input && input.url; if (u && u.startsWith("fsmedia:")) return mediaGet(u.slice(8)).then((b) => new Response(b, { headers: { "Content-Type": b.type } })); const rf = typeof input === "string" && /^refs\/([\w-]+)\.json$/.exec(input); if (rf) return ready.then(() => refGet(rf[1])).then((t) => t == null ? new Response("", { status: 404 }) : new Response(t, { headers: { "Content-Type": "application/json" } }));
    return nativeFetch(input, init); };
  /* reference documents (NITs, circulars) are not packed in the app, where anyone could take them out of the file.
     The owner loads them once from a library file; they are then read from the database after sign-in. */
  const refGet = async (n) => { try { const m = await FS.doc("refs/" + n).get(); if (!m.exists) return null; const k = m.data().n || 1, P = await Promise.all(Array.from({ length: k }, (_, i) => FS.doc(`refs/${n}/c/${i}`).get())); return P.map((c) => (c.data() || {}).d || "").join(""); } catch { return null; } };
  async function loadLibrary(file, say) { const J = JSON.parse(await file.text()); if (J.format !== "site-ledger-library") throw new Error("This is not the library file");
    const N = Object.keys(J.files).filter((n) => n !== "index").concat("index"); let i = 0;
    for (const n of N) { const t = J.files[n], k = Math.max(1, Math.ceil(t.length / 300000)); for (let c = 0; c < k; c++) await FS.doc(`refs/${n}/c/${c}`).set({ d: t.slice(c * 300000, (c + 1) * 300000) }); await FS.doc("refs/" + n).set({ n: k }); say(++i, N.length); } }
  function askLibrary() { const el = screen(`<h1>Load reference library</h1><p>Choose the file <b>Reference-Library.json</b>. It is needed only once.</p><input type="file" id="slb-f"><div class="slb-row"><button class="slb-btn" id="slb-cl">Close</button></div><div class="slb-msg" id="slb-m"></div>`), m = el.querySelector("#slb-m");
    el.querySelector("#slb-cl").onclick = closeScreen; el.querySelector("#slb-f").onchange = async (ev) => { try { await loadLibrary(ev.target.files[0], (a, b) => { m.textContent = `Loading ${a} of ${b}…`; }); m.className = "slb-msg ok"; m.textContent = "Library loaded."; setTimeout(() => location.reload(), 800); } catch (e) { m.className = "slb-msg err"; m.textContent = String(e.message || e); } }; }
  // <img src="fsmedia:…"> and <a href="fsmedia:…"> in the screens get a local object URL
  function fixNode(n) {
    if (!n || n.nodeType !== 1) return;
    const list = n.matches && n.matches('img[src^="fsmedia:"],a[href^="fsmedia:"]') ? [n] : [];
    n.querySelectorAll && n.querySelectorAll('img[src^="fsmedia:"],a[href^="fsmedia:"]').forEach((x) => list.push(x));
    list.forEach((el) => { const attr = el.tagName === "IMG" ? "src" : "href", id = el.getAttribute(attr).slice(8); el.setAttribute("data-fsm", id); if (attr === "src") el.removeAttribute("src"); else el.setAttribute("href", "#");
      mediaUrl(id).then((u) => { if (el.getAttribute("data-fsm") === id) el.setAttribute(attr, u); }).catch(() => { if (attr === "src") el.alt = (el.alt || "") + " (not available offline yet)"; }); });
  }
  new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach(fixNode))).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener("click", async (ev) => { const a = ev.target.closest && ev.target.closest("a[data-fsm]"); if (!a || !isNative()) return; ev.preventDefault(); try { const b = await mediaGet(a.getAttribute("data-fsm")); await downloads.save({ filename: a.getAttribute("download") || a.textContent.trim().slice(0, 60) || "file", data: b }); } catch {} }, true);

  /* ---------- downloads: browser download, or the share sheet inside the Android / iOS app ---------- */
  const downloads = {
    async save({ filename, data }) {
      const blob = data instanceof Blob ? data : new Blob([data]);
      if (isNative()) {
        const C = window.Capacitor, FsP = C.Plugins && C.Plugins.Filesystem || C.registerPlugin("Filesystem"), Sh = C.Plugins && C.Plugins.Share || C.registerPlugin("Share");
        const safe = String(filename || "file").replace(/[\\/:*?"<>|]+/g, "-");
        const r = await FsP.writeFile({ path: safe, data: await b64of(blob), directory: "CACHE", recursive: true });
        try { await Sh.share({ title: safe, url: r.uri, dialogTitle: "Save or send " + safe }); } catch (e) { if (!/cancel/i.test(String(e && e.message))) throw e; return false; }
        return;
      }
      const u = URL.createObjectURL(blob), a = document.createElement("a"); a.href = u; a.download = filename || "file"; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000);
    },
  };

/* ---------- access: the owner (config/team.owner) or a person in team/{uid} that the owner has not blocked ---------- */
  async function access(fs, user) {
    if (isLocal()) return { owner: user.email, me: null };
    const em = String(user.email || "").toLowerCase(), fast = async (p) => { const ref = fs.doc(p); try { if (!sessionStorage.getItem("sl.ask")) { const c = await ref.get({ source: "cache" }); if (c.exists) return c; } } catch {} const r = await ref.get(); try { sessionStorage.removeItem("sl.ask"); } catch {} return r; };
    if (isCodeUser(user)) { let d = await fast("team/" + user.uid); if (d.metadata && d.metadata.fromCache && (d.data() || {}).active === false) d = await fs.doc("team/" + user.uid).get(); const t = d.exists ? d.data() : null; return t && t.active !== false ? { owner: "", me: t } : null; }
    try { const c = await fast("config/team"); if (c.exists) return c.data().owner === em ? { owner: em, me: null } : null; } catch { return null; }
    try { await fs.doc("config/team").set({ owner: em, created: new Date().toISOString() }); return { owner: em, me: null }; } catch { return null; }
  }
  async function noAccess(auth, user) { await whenBody();
    return new Promise(() => { const ver = !isCodeUser(user) && !user.emailVerified;
      const el = screen(`<h1>${ver ? "Confirm your email" : "No access"}</h1><p>${ver ? `A link was sent to <b>${esc(user.email)}</b>. Open it, then press Check again. Only the owner's email is accepted here.` : "This login is blocked or not approved. Please ask your office."}</p><div class="slb-row"><button class="slb-btn pri" id="slb-r">Check again</button><button class="slb-btn" id="slb-o">Sign out</button></div>${ver ? `<button class="slb-link" id="slb-rs">Send the link again</button><div class="slb-msg" id="slb-m">Not in Inbox? Look in Spam.</div>` : ""}`);
      const rs = el.querySelector("#slb-rs"); if (rs) rs.onclick = async () => { const m = el.querySelector("#slb-m"); try { await user.sendEmailVerification(); m.textContent = "Sent again. Look in Inbox and Spam."; } catch (x) { m.textContent = errText(x); } };
      el.querySelector("#slb-r").onclick = async () => { try { await user.reload(); await user.getIdToken(true); } catch {} location.reload(); };
      el.querySelector("#slb-o").onclick = async () => { await auth.signOut(); location.reload(); }; }); }
  const geo = () => new Promise((r) => { if (!navigator.geolocation) return r(null); navigator.geolocation.getCurrentPosition((p) => r({ lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), acc: Math.round(p.coords.accuracy || 0) }), () => r(null), { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }); });
  async function recordLogin(fs, auth, user, me) {
    let L = null;
    if (me && me.needLoc) { await whenBody(); L = await new Promise((res) => { const el = screen(`<h1>Share your location</h1><p>Your office records the place where you sign in. Location is taken once now, not while you use the app.</p><div class="slb-row"><button class="slb-btn pri" id="slb-go">Share and continue</button><button class="slb-btn" id="slb-o">Sign out</button></div><div class="slb-msg" id="slb-m"></div>`);
      el.querySelector("#slb-o").onclick = async () => { await auth.signOut(); location.reload(); };
      el.querySelector("#slb-go").onclick = async (ev) => { ev.target.disabled = true; const g = await geo(); ev.target.disabled = false; if (g) { closeScreen(); res(g); } else { el.querySelector("#slb-m").className = "slb-msg err"; el.querySelector("#slb-m").textContent = "Location not received. Turn on location for this app in phone settings and try again."; } }; }); }
    fs.collection("logins").add({ uid: user.uid, name: (me && me.name) || user.email || "", at: new Date().toISOString(), ...(L || {}) }).catch(() => {});
  }
  /* ---------- open with the phone's own face, fingerprint or PIN ----------
     The phone checks the person; no face or fingerprint ever reaches the app. The first sign-in still needs the code and password. */
  const LOCK_KEY = "sl.lock", lockGet = () => { try { return JSON.parse(localStorage.getItem(LOCK_KEY) || "null"); } catch { return null; } }, lockSet = (v) => { try { v ? localStorage.setItem(LOCK_KEY, JSON.stringify(v)) : localStorage.removeItem(LOCK_KEY); } catch {} };
  const b64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))), unb = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)), rnd = (n) => crypto.getRandomValues(new Uint8Array(n));
  const nLock = () => { const C = window.Capacitor; return isNative() && C.isPluginAvailable && C.isPluginAvailable("PhoneLock") ? (C.Plugins && C.Plugins.PhoneLock) || C.registerPlugin("PhoneLock") : null; };
  async function lockCan() { try { if (isNative()) { const n = nLock(); return !!(n && (await n.available()).ok); } return !!(window.PublicKeyCredential && (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable())); } catch { return false; } }
  async function lockOn(user) { if (isNative()) { await nLock().ask({ title: "Project Management 7/11" }); lockSet({ uid: user.uid, native: 1 }); return; }
    const nm = (TEAM && TEAM.me && TEAM.me.name) || user.email || "user", c = await navigator.credentials.create({ publicKey: { challenge: rnd(32), rp: { name: "Project Management 7/11" }, user: { id: rnd(16), name: nm, displayName: nm }, pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }], authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "discouraged" }, timeout: 60000 } });
    lockSet({ uid: user.uid, id: b64u(c.rawId) }); }
  async function lockAsk(k) { if (k.native) { await nLock().ask({ title: "Project Management 7/11" }); return; }
    await navigator.credentials.get({ publicKey: { challenge: rnd(32), allowCredentials: [{ type: "public-key", id: unb(k.id), transports: ["internal"] }], userVerification: "required", timeout: 60000 } }); }
  let LOCKED = null;
  function unlock(auth) { const k = lockGet(); if (!k) return Promise.resolve(); if (LOCKED) return LOCKED;
    LOCKED = whenBody().then(() => new Promise((res) => { const el = h(`<div class="slb-ov" id="slb-lock" role="dialog" aria-modal="true"><div class="slb-card"><div class="slb-brand"><i></i>Project Management 7/11</div><h1>App is locked</h1><p>Use your face, fingerprint or phone PIN. <span lang="hi">चेहरा, फिंगरप्रिंट या फोन का पिन लगाएं।</span></p><div class="slb-row"><button class="slb-btn pri" id="slb-u">Open</button></div><button class="slb-link" id="slb-uo">Sign in with code and password</button><div class="slb-msg" id="slb-um"></div></div></div>`); document.body.appendChild(el);
      let busy = false; const go = async () => { if (busy) return; busy = true; const m = el.querySelector("#slb-um"); m.textContent = ""; try { await lockAsk(k); el.remove(); LOCKED = null; res(); } catch { m.className = "slb-msg err"; m.textContent = "Not opened. Press Open and try again."; } busy = false; };
      el.querySelector("#slb-u").onclick = go; el.querySelector("#slb-uo").onclick = async () => { lockSet(null); try { await auth.signOut(); } catch {} location.reload(); }; go(); })); return LOCKED; }
  async function lockOffer(user) { try { if (lockGet() || localStorage.getItem("sl.lockAsked") === user.uid || !(await lockCan())) return; localStorage.setItem("sl.lockAsked", user.uid); } catch { return; }
    await whenBody(); await new Promise((res) => { const el = screen(`<h1>Open with face or fingerprint?</h1><p>From next time the app opens with your phone's own face, fingerprint or PIN. Code and password are not needed each time.</p><p lang="hi">अगली बार से चेहरे या फिंगरप्रिंट से ऐप खुलेगा।</p><div class="slb-row"><button class="slb-btn pri" id="slb-y">Yes, turn on</button><button class="slb-btn" id="slb-n">Not now</button></div><div class="slb-msg" id="slb-m"></div>`), end = () => { closeScreen(); res(); };
      el.querySelector("#slb-n").onclick = end; el.querySelector("#slb-y").onclick = async () => { try { await lockOn(user); end(); } catch { const m = el.querySelector("#slb-m"); m.className = "slb-msg err"; m.textContent = "Not turned on. Try again, or press Not now."; } }; }); }
  let hidAt = 0; document.addEventListener("visibilitychange", () => { if (document.hidden) { hidAt = Date.now(); return; } if (hidAt && Date.now() - hidAt > 10 * 60000 && TEAM && lockGet()) unlock(AUTH); });
  const codes = {
    get link() { return isNative() ? "" : location.origin + location.pathname; },
    async list() { const q = await FS.collection("codes").get(); return q.docs.map((d) => ({ id: d.id, ...d.data() })).filter((c) => !c.replaced).sort((a, b) => String(a.name).localeCompare(String(b.name))); },
    // a second, temporary Firebase session makes the account, so that the owner stays signed in
    async create({ name, role, projects, contracts, needLoc, password, replaces }) {
      const pre = { con: "CON", eng: "ENG", sup: "SUP", se: "SE", eic: "EIC", acc: "ACC", inv: "INV" }[role] || "USR", app2 = FB.initializeApp(FB.app().options, "mk" + Date.now()), a2 = app2.auth();
      try { await a2.setPersistence(FB.auth.Auth.Persistence.NONE); let u = null, code = "";
        for (let k = 0; k < 6 && !u; k++) { const n = new Uint32Array(1); crypto.getRandomValues(n); code = `${pre}-${1000 + (n[0] % 9000)}`; try { u = (await a2.createUserWithEmailAndPassword(codeMail(code), password)).user; } catch (e) { if (e.code !== "auth/email-already-in-use") throw e; } }
        if (!u) throw new Error("No free code, try again");
        const now = new Date().toISOString();
        await FS.doc("team/" + u.uid).set({ name, role, projects, contracts: contracts || [], needLoc: !!needLoc, active: true, updatedAt: now });
        await FS.doc("codes/" + u.uid).set({ name, code, at: now });
        if (replaces) { await FS.doc("team/" + replaces).delete(); await FS.doc("codes/" + replaces).set({ replaced: u.uid }, { merge: true }); }
        return { code, uid: u.uid };
      } finally { try { await a2.signOut(); await app2.delete(); } catch {} }
    },
    async logins() { const q = await FS.collection("logins").orderBy("at", "desc").limit(50).get(); return q.docs.map((d) => d.data()); },
  };

  /* ---------- start ---------- */
  let TEAM = null, AUTH = null, FB = null, PROFILES = null;
  const ready = (async () => {
    if (isLocal()) FB = await localFirebase();
    else { if (!window.firebase) throw new Error("Firebase libraries missing"); FB = window.firebase; }
    let cfg = isLocal() ? {} : savedConfig(); if (!cfg) cfg = await askConfig();
    const app = FB.apps.length ? FB.app() : FB.initializeApp(cfg);
    const fs = FB.firestore();
    try { fs.settings({ ignoreUndefinedProperties: true, merge: true }); } catch {}
    try { await fs.enablePersistence({ synchronizeTabs: true }); } catch (e) { /* another tab or unsupported — online only */ }
    const auth = FB.auth(); AUTH = auth;
    try { await auth.setPersistence(FB.auth.Auth.Persistence.LOCAL); } catch {}
    let user = await new Promise((r) => { const un = auth.onAuthStateChanged((u) => { un(); r(u); }); });
    if (!isLocal() && user) { const k = lockGet(); if (k && k.uid === user.uid) await unlock(auth); else if (k) lockSet(null); }
    if (!user) { lockSet(null); user = await askLogin(auth); }
    FS = fs; ME = user;
    if (!isLocal()) { try { fs.doc("profiles/" + user.uid).set({ email: String(user.email || "").toLowerCase(), name: user.displayName || "", seen: new Date().toISOString() }, { merge: true }).catch(() => {}); } catch {} }
    const team = await access(fs, user); if (!team) await noAccess(auth, user);
    if (!isLocal() && JUST_IN) await recordLogin(fs, auth, user, team.me);
    if (team.me) fs.doc("team/" + user.uid).onSnapshot((d) => { const t = d.exists ? d.data() : null; if (d.metadata.fromCache) return; if (!t || t.active === false) return location.reload(); const k = (x) => JSON.stringify([x.role, x.projects, x.contracts || []]); if (k(t) !== k(team.me)) { const go = () => { const a = document.activeElement; if (document.querySelector("dialog[open]") || (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return setTimeout(go, 1500); location.reload(); }; go(); } }, () => { try { sessionStorage.setItem("sl.ask", "1"); } catch {} location.reload(); });
    TEAM = team;
    if (!isLocal() && JUST_IN) await lockOffer(user);
    whenBody().then(addAccountButton);
    return { fs, auth, user, app };
  })();
  ready.catch(async (e) => { await whenBody(); screen(`<h1>Couldn't start</h1><p>${esc(e && e.message || e)}</p><div class="slb-row"><button class="slb-btn pri" onclick="location.reload()">Try again</button><button class="slb-btn" id="slb-reset">Change Firebase project</button></div>`).querySelector("#slb-reset").onclick = () => { localStorage.removeItem(CFG_KEY); localStorage.setItem(MODE_KEY, "firebase"); location.reload(); }; });

  /* ---------- account menu (sign out, team members, Firebase project) ---------- */
  function addAccountButton() {
    if (document.querySelector(".slb-acc")) return;
    const host = document.querySelector(".top .proj") || document.querySelector(".top .wrap");
    const b = h(`<button class="btn sm slb-acc" type="button" title="Account">👤</button>`); b.onclick = openMenu;
    if (host) host.appendChild(b); else { b.style.cssText = "position:fixed;top:8px;right:8px;z-index:50"; document.body.appendChild(b); }
  }
  function openMenu() {
    const own = TEAM && TEAM.owner === String(ME.email || "").toLowerCase();
    if (isLocal()) {
      const m = h(`<div class="slb-menu"><div class="slb-sheet"><h3>This phone only</h3><div class="sub">Data is kept on this phone (no login, no team sync) · app ${VERSION}. Take a backup every week — if the phone is lost or the browser data is cleared, the backup is the only copy.</div>
        <button class="it" data-a="bk">Backup / restore all data (All projects)</button>
        <button class="it" data-a="lib">Load reference library</button>
        <button class="it" data-a="fb">Connect Firebase for team sync…</button>
        <button class="it" data-a="x">Close</button></div></div>`);
      m.onclick = (ev) => { const a = ev.target.dataset && ev.target.dataset.a; if (ev.target === m || a === "x") return m.remove();
        if (a === "bk") { m.remove(); document.getElementById("projBak").click(); }
        if (a === "lib") { m.remove(); askLibrary(); }
        if (a === "fb") { m.remove(); const el = screen(`<h1>Connect Firebase</h1><p>1. First take <b>⬇ Backup all data</b> (All projects).</p><p>2. Continue → paste your firebaseConfig → Create account.</p><p>3. Then <b>⬆ Restore backup</b> with that file. Data on this phone stays as it is until then.</p><div class="slb-row"><button class="slb-btn pri" id="slb-go">Continue</button><button class="slb-btn" id="slb-cl">Cancel</button></div>`);
          el.querySelector("#slb-cl").onclick = closeScreen; el.querySelector("#slb-go").onclick = () => { try { localStorage.setItem(MODE_KEY, "firebase"); } catch {} location.reload(); }; } };
      document.body.appendChild(m); return;
    }
    const m = h(`<div class="slb-menu"><div class="slb-sheet"><h3>${esc(own ? ME.email : (TEAM.me && TEAM.me.name) || "Signed in")}</h3><div class="sub">${own ? "Owner" : "Code " + esc(String(ME.email).split("@")[0].toUpperCase())} · Firebase project ${esc(FB.app().options.projectId)} · app ${VERSION}${navigator.onLine ? "" : " · offline — entries will sync when online"}</div>
      ${own ? `<button class="it" data-a="team">People and login codes</button>` : ""}
      ${own ? `<button class="it" data-a="bk">Backup / restore all data (All projects)</button>` : ""}
      <button class="it" data-a="lock">${lockGet() ? "Turn off face / fingerprint opening" : "Open with face or fingerprint"}</button>
      <button class="it" data-a="out">Sign out</button>
      ${own ? `<button class="it" data-a="lib">Load reference library</button><button class="it" data-a="cfg">Change Firebase project on this device</button>` : ""}
      <button class="it" data-a="x">Close</button></div></div>`);
    m.onclick = async (ev) => { const a = ev.target.dataset && ev.target.dataset.a; if (ev.target === m || a === "x") return m.remove();
      if (a === "lock") { m.remove(); const say = (t) => { const e = document.getElementById("toast"); if (e) { e.textContent = t; e.hidden = false; setTimeout(() => (e.hidden = true), 4000); } };
        if (lockGet()) { lockSet(null); say("Turned off"); } else if (!(await lockCan())) say("Set a face, fingerprint or PIN in the phone's settings first"); else { try { await lockOn(ME); say("Turned on. Next time the app opens with face or fingerprint."); } catch { say("Not turned on"); } } return; }
      if (a === "out") { lockSet(null); await AUTH.signOut(); location.reload(); }
      if (a === "cfg") { localStorage.removeItem(CFG_KEY); localStorage.setItem(MODE_KEY, "firebase"); await AUTH.signOut().catch(() => {}); location.reload(); }
      if (a === "bk") { m.remove(); document.getElementById("projBak").click(); }
      if (a === "lib") { m.remove(); askLibrary(); }
      if (a === "team") { m.remove(); location.hash = "team"; } };
    document.body.appendChild(m);
  }
  /* ---------- the runtime the app asks for ---------- */
  window.claude = {
    use: async (name) => {
      if (name === "sample" || name === "comments" || name === "room" || name === "mcp") return null;
      const R = await ready;
      if (name === "db") return wrapDb(R.fs);
      if (name === "assets") return assets;
      if (name === "downloads") return downloads;
      if (name === "user") {
        const myEmail = String(R.user.email || "").toLowerCase(), uid = R.user.uid;
        const owner = () => isLocal() || !!(TEAM && TEAM.owner && TEAM.owner === myEmail);
        const myRole = async () => owner() ? "admin" : (TEAM.me && TEAM.me.role) || "none";
        const prof = async () => { if (isLocal()) return []; if (!PROFILES) PROFILES = R.fs.collection("profiles").get().then((q) => q.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))).catch(() => []); return PROFILES; };
        return {
          can: async () => owner() || !["inv"].includes(await myRole()),
          codes: owner() && !isLocal() ? codes : undefined,
          isOwner: () => owner(),
          // Editor = Admin / Engineer-in-Charge / Site Engineer (the Firestore rules enforce the same lock)
          canEdit: async () => owner() || ["admin", "eic", "se"].includes(await myRole()),
          id: async () => uid,
          me: async () => ({ id: uid, name: R.user.email || "" }),
          phoneApp: !isLocal(),
          profiles: async (ids) => { const P = await prof(); return Object.fromEntries((ids || []).map((i) => { const p = P.find((x) => x.id === i); return [i, { name: (i === uid && TEAM.me && TEAM.me.name) || (p && (p.name || p.email)) || "" }]; })); },
          search: async (q) => { PROFILES = null; const P = await prof(), t = String(q || "").toLowerCase(); return P.filter((p) => !t || String(p.email || "").includes(t) || String(p.name || "").toLowerCase().includes(t)).slice(0, 20).map((p) => ({ id: p.id, name: p.name || p.email, email: p.email })); },
        };
      }
      return null;
    },
  };

  /* ---------- installable web app (not inside the Android / iOS shell) ---------- */
  if (!isNative() && "serviceWorker" in navigator && location.protocol === "https:") window.addEventListener("load", () => navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then((r) => { r.update().catch(() => {}); document.addEventListener("visibilitychange", () => { if (!document.hidden) r.update().catch(() => {}); }); }).catch(() => {}));
})();
