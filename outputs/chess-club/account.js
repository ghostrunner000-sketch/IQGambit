/* IQGambit — accounts, cloud progress sync, leaderboard, chess.com linking.
 *
 * Loaded as a module after the main app. It talks to the main app through
 * window.IQGambit (see index.html): getProgressData / applyProgressData / save / toast.
 *
 * If firebase-config.js still has placeholder values, everything stays in guest
 * mode and nothing here breaks the site.
 */
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import {
  getAuth, onAuthStateChanged, createUserWithEmailAndPassword,
  signInWithEmailAndPassword, signInWithPopup, signInWithRedirect, getRedirectResult, GoogleAuthProvider,
  signOut, sendEmailVerification, reload
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js";
import {
  getFirestore, doc, getDoc, setDoc, serverTimestamp,
  collection, query, orderBy, limit, getDocs, where
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";

const cfg = window.IQGAMBIT_FIREBASE_CONFIG || {};
const CONFIGURED = !!cfg.apiKey && !String(cfg.apiKey).startsWith("PASTE_");
const DATA_KEY = "iqgambit-progress-v1";

let app = null, auth = null, db = null;
if (CONFIGURED) {
  try {
    app = initializeApp(cfg);
    auth = getAuth(app);
    db = getFirestore(app);
  } catch (e) {
    console.error("IQGambit: Firebase failed to initialise.", e);
  }
}

const $ = (id) => document.getElementById(id);
let currentUser = null;
let userDoc = null;
let pulledForUid = null;
let pushTimer = null;

/* ---------- small helpers ---------- */
function bridge() { return window.IQGambit; }
function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }
function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function setText(id, text, good) {
  const el = $(id);
  if (!el) return;
  el.textContent = text || "";
  el.style.color = good ? "var(--accent-strong)" : "";
}
function randomCode() {
  return Math.random().toString(16).slice(2, 8).toUpperCase().padEnd(6, "0");
}
function defaultUsername(user) {
  const raw = (user && (user.displayName || (user.email || "").split("@")[0])) || "player";
  const clean = String(raw).replace(/[^a-zA-Z0-9_ -]/g, "").trim().slice(0, 20);
  return clean || "player";
}
function friendlyError(e) {
  const code = (e && e.code) || "";
  if (code.includes("email-already-in-use")) return "That email already has an account. Try signing in.";
  if (code.includes("invalid-email")) return "That email address doesn't look valid.";
  if (code.includes("weak-password")) return "Use a password with at least 6 characters.";
  if (code.includes("wrong-password") || code.includes("invalid-credential")) return "Wrong email or password.";
  if (code.includes("user-not-found")) return "No account found for that email.";
  if (code.includes("popup-closed-by-user") || code.includes("cancelled-popup-request")) return "Google sign-in was cancelled.";
  if (code.includes("popup-blocked")) return "Your browser blocked the Google popup. Allow popups for this site, or use email sign-in.";
  if (code.includes("operation-not-supported-in-this-environment")) return "This browser can't open the Google sign-in popup. Try a normal browser tab.";
  if (code.includes("network-request-failed")) return "Network problem — check your connection and try again.";
  if (code.includes("too-many-requests")) return "Too many attempts. Wait a minute and try again.";
  if (/initial-state/i.test(code)) return "This browser blocked the sign-in popup. Try the full-page sign-in link below.";
  if (code.includes("operation-not-allowed")) return "That sign-in method isn't enabled in Firebase yet.";
  if (code.includes("permission-denied")) return "Firebase blocked the write. Check your security rules and that your email is verified.";
  if (code.includes("unauthorized-domain")) return "This domain isn't authorised for Google sign-in in Firebase.";
  return (e && e.message) ? e.message : "Something went wrong. Please try again.";
}

/* ---------- progress merge ---------- */
function union(a, b) {
  const s = new Set([...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]);
  return [...s];
}
function mergeSaved(local, remote) {
  const all = [...(Array.isArray(local) ? local : []), ...(Array.isArray(remote) ? remote : [])];
  const byId = new Map();
  for (const g of all) { if (g && g.id != null && !byId.has(g.id)) byId.set(g.id, g); }
  return [...byId.values()].slice(0, 20);
}
function mergeProgress(local, remote) {
  local = (local && typeof local === "object") ? local : {};
  remote = (remote && typeof remote === "object") ? remote : {};
  const out = Object.assign({}, remote, local); // local settings (theme, palette…) win
  out.solvedPuzzles = union(local.solvedPuzzles, remote.solvedPuzzles);
  out.lessons = union(local.lessons, remote.lessons);
  out.puzzles = out.solvedPuzzles.length;
  out.games = Math.max(num(local.games), num(remote.games));
  out.wins = Math.max(num(local.wins), num(remote.wins));
  out.losses = Math.max(num(local.losses), num(remote.losses));
  out.draws = Math.max(num(local.draws), num(remote.draws));
  out.elo = Math.max(num(local.elo) || 800, num(remote.elo) || 800);
  out.savedGames = mergeSaved(local.savedGames, remote.savedGames);
  out.visualVersion = 2;
  return out;
}

/* Canonical (key-sorted) comparison so a reload never loops on key order alone. */
function canon(v) {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === "object") {
    const o = {};
    Object.keys(v).sort().forEach((k) => { o[k] = canon(v[k]); });
    return o;
  }
  return v;
}
function sameProgress(a, b) {
  return JSON.stringify(canon(a)) === JSON.stringify(canon(b));
}

/* ---------- Firestore ---------- */
async function loadUserDoc(user) {
  const ref = doc(db, "users", user.uid);
  let snap = await getDoc(ref);
  if (!snap.exists()) {
    const data = bridge()?.getProgressData?.() || {};
    await setDoc(ref, {
      username: defaultUsername(user),
      elo: num(data.elo) || 800,
      puzzlesSolved: (data.solvedPuzzles || []).length,
      games: num(data.games), wins: num(data.wins), losses: num(data.losses), draws: num(data.draws),
      chessComUsername: "", chessComRapid: null, chessComVerified: false, chessComVerifyCode: "",
      createdAt: serverTimestamp(), updatedAt: serverTimestamp()
    });
    snap = await getDoc(ref);
  }
  userDoc = snap.data() || {};
  return userDoc;
}

async function pushProgress(user, data) {
  if (!user || !user.emailVerified) return;
  data = data || bridge()?.getProgressData?.() || {};
  await setDoc(doc(db, "users", user.uid, "private", "progress"), { data, updatedAt: serverTimestamp() });
  await setDoc(doc(db, "users", user.uid), {
    elo: num(data.elo) || 800,
    puzzlesSolved: (data.solvedPuzzles || []).length,
    games: num(data.games), wins: num(data.wins), losses: num(data.losses), draws: num(data.draws),
    updatedAt: serverTimestamp()
  }, { merge: true });
}

async function pullProgress(user) {
  const ref = doc(db, "users", user.uid, "private", "progress");
  const snap = await getDoc(ref);
  const local = bridge()?.getProgressData?.() || {};
  if (!snap.exists()) {
    await pushProgress(user, local);
    return false;
  }
  const remote = (snap.data() || {}).data || {};
  const merged = mergeProgress(local, remote);
  const changed = !sameProgress(merged, local);
  if (!changed) return false;
  // Save the merged result both places so every device agrees, then let caller reload.
  await bridge()?.applyProgressData?.(merged);
  await pushProgress(user, merged);
  return true;
}

function schedulePush() {
  if (!currentUser || !currentUser.emailVerified) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushProgress(currentUser).catch((e) => console.warn("IQGambit sync:", e));
  }, 1200);
}

/* ---------- UI ---------- */
async function syncAccount(user) {
  if (!user || !user.emailVerified) return;
  if (pulledForUid === user.uid) return;
  pulledForUid = user.uid;
  try { await user.getIdToken(true); } catch (e) {}
  try {
    await loadUserDoc(user);
    renderUI();
    const applied = await pullProgress(user);
    if (applied) { location.reload(); return; }
    loadLeaderboard();
  } catch (e) {
    console.warn("IQGambit: could not load your synced profile.", e);
    setText("profileMessage", friendlyError(e));
    pulledForUid = null; // allow a later retry
  }
}

function renderUI() {
  const signedIn = !!currentUser;
  const so = $("accountSignedOut"), si = $("accountSignedIn");
  if (so) so.hidden = signedIn;
  if (si) si.hidden = !signedIn;

  const displayName = signedIn ? ((userDoc && userDoc.username) || defaultUsername(currentUser)) : "";
  const initial = (String(displayName).trim()[0] || "♙").toUpperCase();

  const btn = $("accountBtn");
  if (btn) {
    btn.textContent = signedIn ? initial : "☺";
    btn.title = signedIn ? (currentUser.email || "Account") : "Sign in or create an account";
  }

  // Keep the Settings card in step with the real account state.
  const settingsAvatar = $("settingsAvatar");
  if (settingsAvatar) settingsAvatar.textContent = signedIn ? initial : "♙";
  setText("accountName", signedIn ? displayName : "Guest player");
  setText("accountDescription", signedIn
    ? (currentUser.email || "") + (currentUser.emailVerified ? " · synced to the cloud" : " · email not verified")
    : "Saved in this browser only");
  const manageBtn = $("openAccountFromSettings");
  if (manageBtn) manageBtn.textContent = signedIn ? "Manage account" : "Sign in / Create account";
  setText("settingsProfileCopy", signedIn
    ? "Your progress is saved to your account and follows you to any device."
    : "Sign in to save progress to your account and appear on the leaderboard.");

  if (!CONFIGURED) {
    setText("authMessage", "Accounts aren't connected yet. See SETUP.md to plug in Firebase.");
    return;
  }
  if (!signedIn) {
    setText("accountTitle", "Sign in to IQGambit");
    return;
  }

  setText("accountTitle", "Your account");
  setText("accountEmail", currentUser.email || "");
  const verified = !!currentUser.emailVerified;
  setText("accountStatus", verified ? "Signed in · progress syncing" : "Signed in · email not verified");
  const vn = $("verifyNotice");
  if (vn) vn.hidden = verified;

  const avatar = $("accountAvatar");
  if (avatar) avatar.textContent = initial;

  const nameInput = $("profileUsername");
  if (nameInput && document.activeElement !== nameInput) {
    nameInput.value = (userDoc && userDoc.username) || defaultUsername(currentUser);
  }
  const ccInput = $("profileChessCom");
  if (ccInput && document.activeElement !== ccInput) {
    ccInput.value = (userDoc && userDoc.chessComUsername) || "";
  }
}

/* ---------- auth actions ---------- */
function openAccountDialog() {
  const d = $("accountDialog");
  if (!d) return;
  renderUI();
  if (!d.open) d.showModal();
}

async function handleGoogle() {
  if (!CONFIGURED) return setText("authMessage", "Accounts aren't connected yet. See SETUP.md.");
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
  } catch (e) {
    const code = (e && e.code) || "";
    if (/initial-state/i.test(code + " " + (e && e.message))) {
      setText("authMessage", "This browser blocked the popup. Close the extra tab it opened, then use “Full-page sign-in” below.");
      return;
    }
    setText("authMessage", friendlyError(e));
  }
}

async function handleGoogleRedirect() {
  if (!CONFIGURED) return setText("authMessage", "Accounts aren't connected yet. See SETUP.md.");
  setText("authMessage", "Taking you to Google…");
  try {
    await signInWithRedirect(auth, new GoogleAuthProvider());
  } catch (e) {
    setText("authMessage", friendlyError(e));
  }
}

async function handleEmailSignUp() {
  if (!CONFIGURED) return setText("authMessage", "Accounts aren't connected yet. See SETUP.md.");
  const email = ($("authEmail").value || "").trim();
  const pw = $("authPassword").value || "";
  if (!email || pw.length < 6) return setText("authMessage", "Enter an email and a password of at least 6 characters.");
  try {
    const cred = await createUserWithEmailAndPassword(auth, email, pw);
    await sendEmailVerification(cred.user);
    setText("profileMessage", "Account created. Check your inbox for the verification link, then reload.", true);
    bridge()?.toast?.("Account created — verify your email to start syncing.");
  } catch (e) {
    setText("authMessage", friendlyError(e));
  }
}

async function handleEmailSignIn() {
  if (!CONFIGURED) return setText("authMessage", "Accounts aren't connected yet. See SETUP.md.");
  const email = ($("authEmail").value || "").trim();
  const pw = $("authPassword").value || "";
  if (!email || !pw) return setText("authMessage", "Enter your email and password.");
  try {
    await signInWithEmailAndPassword(auth, email, pw);
    setText("authMessage", "");
  } catch (e) {
    setText("authMessage", friendlyError(e));
  }
}

async function handleResendVerify() {
  if (!currentUser) return;
  try {
    await sendEmailVerification(currentUser);
    setText("profileMessage", "Verification email sent. Check your inbox (and spam).", true);
  } catch (e) {
    setText("profileMessage", friendlyError(e));
  }
}

async function handleRefreshVerify() {
  if (!currentUser) return;
  try {
    await currentUser.reload();
    currentUser = auth.currentUser;
    if (currentUser && currentUser.emailVerified) {
      setText("profileMessage", "Email verified — syncing your progress…", true);
      renderUI();
      await syncAccount(currentUser);
    } else {
      setText("profileMessage", "Still not verified. Open the link in your inbox first, then click again.");
    }
  } catch (e) {
    setText("profileMessage", friendlyError(e));
  }
}

async function handleSignOut() {
  if (!CONFIGURED) return;
  try {
    await signOut(auth);
    userDoc = null;
    pulledForUid = null;
    const d = $("accountDialog");
    if (d && d.open) d.close();
    renderUI();
    bridge()?.toast?.("Signed out");
  } catch (e) {
    setText("profileMessage", friendlyError(e));
  }
}

/* ---------- profile / chess.com ---------- */
async function handleSaveProfile() {
  if (!currentUser) return;
  if (!currentUser.emailVerified) return setText("profileMessage", "Please verify your email first (check your inbox), then reload the page.");
  const username = ($("profileUsername").value || "").trim().replace(/[^a-zA-Z0-9_ -]/g, "").slice(0, 20);
  const chessCom = ($("profileChessCom").value || "").trim();
  if (username.length < 3) return setText("profileMessage", "Username needs at least 3 characters.");
  try {
    // Best-effort uniqueness check (fires for real at this scale).
    const taken = await getDocs(query(collection(db, "users"), where("username", "==", username), limit(1)));
    if (!taken.empty && taken.docs[0].id !== currentUser.uid) {
      return setText("profileMessage", "That username is already taken. Please choose another.");
    }
    await currentUser.getIdToken(true);
    await setDoc(doc(db, "users", currentUser.uid), {
      username,
      chessComUsername: chessCom,
      updatedAt: serverTimestamp()
    }, { merge: true });
    userDoc = Object.assign({}, userDoc, { username, chessComUsername: chessCom });
    setText("profileMessage", "Profile saved.", true);
    renderUI();
    loadLeaderboard();
  } catch (e) {
    setText("profileMessage", friendlyError(e));
  }
}

async function fetchChessComStats(username) {
  const res = await fetch(`https://api.chess.com/pub/player/${encodeURIComponent(username)}/stats`);
  if (res.status === 404) throw new Error("No chess.com user with that name.");
  if (!res.ok) throw new Error("Chess.com is unavailable right now. Try again in a minute.");
  const data = await res.json();
  const rapid = data?.chess_rapid?.last?.rating ?? null;
  return { rapid };
}

async function handleSyncChessCom() {
  if (!currentUser) return;
  if (!currentUser.emailVerified) return setText("profileMessage", "Please verify your email first (check your inbox), then reload the page.");
  const username = ($("profileChessCom").value || userDoc?.chessComUsername || "").trim();
  if (!username) return setText("profileMessage", "Enter your chess.com username first.");
  try {
    const { rapid } = await fetchChessComStats(username);
    await currentUser.getIdToken(true);
    await setDoc(doc(db, "users", currentUser.uid), {
      chessComUsername: username,
      chessComRapid: rapid,
      chessComSyncedAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    }, { merge: true });
    userDoc = Object.assign({}, userDoc, { chessComUsername: username, chessComRapid: rapid });
    setText("profileMessage", rapid != null ? `Synced. Chess.com Rapid: ${rapid}.` : "Synced, but that account has no Rapid rating yet.", true);
    loadLeaderboard();
  } catch (e) {
    setText("profileMessage", e.message || friendlyError(e));
  }
}

async function handleVerifyChessCom() {
  if (!currentUser) return;
  if (!currentUser.emailVerified) return setText("profileMessage", "Please verify your email first (check your inbox), then reload the page.");
  const username = ($("profileChessCom").value || userDoc?.chessComUsername || "").trim();
  if (!username) return setText("profileMessage", "Enter your chess.com username first.");
  try {
    await currentUser.getIdToken(true);
    const ref = doc(db, "users", currentUser.uid);
    const snap = await getDoc(ref);
    const cur = snap.data() || {};
    const haveCode = cur.chessComVerifyCode && String(cur.chessComUsername || "").toLowerCase() === username.toLowerCase();

    if (!haveCode) {
      const code = "IQG-" + randomCode();
      await setDoc(ref, { chessComUsername: username, chessComVerifyCode: code, chessComVerified: false }, { merge: true });
      userDoc = Object.assign({}, userDoc, { chessComUsername: username, chessComVerifyCode: code, chessComVerified: false });
      setText("profileMessage", `Step 1 done. Open chess.com → Settings → Profile and paste ${code} into your Location or Name field. Wait about a minute, then click "Verify ownership" again.`);
      return;
    }

    const res = await fetch(`https://api.chess.com/pub/player/${encodeURIComponent(username)}`);
    if (!res.ok) throw new Error("Couldn't reach that chess.com profile.");
    const p = await res.json();
    const hay = ((p.location || "") + " " + (p.name || "")).toUpperCase();
    if (hay.includes(String(cur.chessComVerifyCode).toUpperCase())) {
      const rapid = await fetchChessComStats(username).then((r) => r.rapid).catch(() => null);
      await setDoc(ref, {
        chessComVerified: true,
        chessComUsername: username,
        chessComRapid: rapid,
        chessComSyncedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      }, { merge: true });
      userDoc = Object.assign({}, userDoc, { chessComVerified: true, chessComUsername: username, chessComRapid: rapid });
      setText("profileMessage", "Verified! Your chess.com account is now linked.", true);
      loadLeaderboard();
    } else {
      setText("profileMessage", `Code ${cur.chessComVerifyCode} not found on that profile yet. Make sure it's saved in Location or Name, wait a minute, then try again.`);
    }
  } catch (e) {
    setText("profileMessage", e.message || friendlyError(e));
  }
}

/* ---------- leaderboard ---------- */
async function loadLeaderboard() {
  const body = $("leaderboardBody");
  if (!body) return;
  if (!CONFIGURED) {
    body.innerHTML = '<p style="color:var(--muted)">The leaderboard turns on once accounts are connected. See SETUP.md.</p>';
    return;
  }
  body.innerHTML = '<p style="color:var(--muted)">Loading rankings…</p>';
  try {
    const snap = await getDocs(query(collection(db, "users"), orderBy("elo", "desc"), limit(100)));
    const rows = snap.docs.map((d) => d.data()).filter((u) => u && u.username);
    if (!rows.length) {
      body.innerHTML = '<p style="color:var(--muted)">No ranked players yet. Create an account, verify your email, and solve a puzzle to appear here.</p>';
      return;
    }
    let html = '<table style="width:100%;border-collapse:collapse;font-size:14px">' +
      '<thead><tr style="text-align:left;color:var(--quiet);font-size:11px;text-transform:uppercase;letter-spacing:.08em">' +
      '<th style="padding:9px 8px">#</th><th style="padding:9px 8px">Player</th>' +
      '<th style="padding:9px 8px">IQGambit Elo</th><th style="padding:9px 8px">Chess.com Rapid</th>' +
      '<th style="padding:9px 8px">Puzzles</th></tr></thead><tbody>';
    rows.forEach((u, i) => {
      const rapid = u.chessComRapid != null ? String(u.chessComRapid) + (u.chessComVerified ? " ✓" : "") : "—";
      const tag = u.chessComUsername ? ` <span style="color:var(--quiet);font-size:12px">@${esc(u.chessComUsername)}</span>` : "";
      html += '<tr style="border-top:1px solid var(--line)">' +
        `<td style="padding:9px 8px;font-weight:700">${i + 1}</td>` +
        `<td style="padding:9px 8px">${esc(u.username)}${tag}</td>` +
        `<td style="padding:9px 8px;font-weight:700">${num(u.elo) || 800}</td>` +
        `<td style="padding:9px 8px">${esc(rapid)}</td>` +
        `<td style="padding:9px 8px">${num(u.puzzlesSolved)}</td></tr>`;
    });
    html += "</tbody></table>";
    body.innerHTML = html;
  } catch (e) {
    console.error("IQGambit leaderboard:", e);
    body.innerHTML = '<p style="color:var(--muted)">Could not load the leaderboard right now.</p>';
  }
}

/* ---------- wiring ---------- */
function wire() {
  const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
  on("accountBtn", "click", openAccountDialog);
  on("openAccountFromSettings", "click", openAccountDialog);
  on("closeAccount", "click", () => { const d = $("accountDialog"); if (d && d.open) d.close(); });
  on("googleSignIn", "click", handleGoogle);
  on("googleRedirect", "click", handleGoogleRedirect);
  on("emailSignUp", "click", handleEmailSignUp);
  on("resendVerify", "click", handleResendVerify);
  on("refreshVerify", "click", handleRefreshVerify);
  on("signOut", "click", handleSignOut);
  on("syncChessCom", "click", handleSyncChessCom);
  on("verifyChessCom", "click", handleVerifyChessCom);
  on("syncNow", "click", () => { pushProgress(currentUser).then(() => setText("profileMessage", "Progress synced.", true)).catch((e) => setText("profileMessage", friendlyError(e))); });
  const form = $("profileForm");
  if (form) form.addEventListener("submit", (e) => { e.preventDefault(); handleSaveProfile(); });
  const authForm = $("emailAuthForm");
  if (authForm) authForm.addEventListener("submit", (e) => { e.preventDefault(); handleEmailSignIn(); });

  document.querySelectorAll('[data-page="leaderboard"]').forEach((b) => b.addEventListener("click", loadLeaderboard));

  // Push progress to the cloud whenever the app saves.
  window.addEventListener("iqgambit:progress-saved", schedulePush);

  renderUI();
  loadLeaderboard();
}

async function waitForApp() {
  for (let i = 0; i < 300; i++) {
    if (window.IQGambit) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}

(async function start() {
  await waitForApp();
  wire();
  if (!CONFIGURED) return;

  // Leftover from Google sign-in. If a full-page sign-in was interrupted, say so
  // instead of failing silently (which looks like the button did nothing).
  let redirectFailed = false;
  try {
    await getRedirectResult(auth);
  } catch (e) {
    const code = (e && e.code) || "";
    redirectFailed = true;
    console.warn("IQGambit: full-page Google sign-in did not complete.", e);
    setText("authMessage", "Full-page sign-in didn't complete. Use “Continue with Google” above, or sign in with email.");
  }

  let firstAuthEvent = true;
  onAuthStateChanged(auth, async (user) => {
    const isFirst = firstAuthEvent;
    firstAuthEvent = false;
    currentUser = user;
    window.dispatchEvent(new CustomEvent("iqgambit:auth-state", { detail: { signedIn: !!user } }));
    if (!user) {
      userDoc = null;
      pulledForUid = null;
      renderUI();
      loadLeaderboard();
      if (redirectFailed) openAccountDialog();
      return;
    }
    if (!isFirst) bridge()?.toast?.("Signed in as " + (user.email || "your account"));
    try { await user.reload(); } catch (e) {}
    currentUser = auth.currentUser;
    renderUI();
    if (!currentUser.emailVerified) return;
    await syncAccount(currentUser);
  });
})();
