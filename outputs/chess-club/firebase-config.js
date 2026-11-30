/* IQGambit — Firebase configuration
 *
 * Paste your real config below. You get it from the Firebase console:
 *   Project settings (gear icon) → Your apps → Web app → "SDK setup and configuration" → Config
 *
 * Until you replace the PASTE_... placeholders, IQGambit runs in guest mode:
 * progress is saved in this browser only and accounts/leaderboard stay disabled.
 *
 * Safe to share: these values are not secrets. They identify your project to the browser.
 */
window.IQGAMBIT_FIREBASE_CONFIG = {
  apiKey: "PASTE_API_KEY",
  authDomain: "PASTE_PROJECT_ID.firebaseapp.com",
  projectId: "PASTE_PROJECT_ID",
  storageBucket: "PASTE_PROJECT_ID.appspot.com",
  messagingSenderId: "PASTE_MESSAGING_SENDER_ID",
  appId: "PASTE_APP_ID"
};

/* Where the leaderboard / chess.com lookups call from.
 * Leave this as-is unless you move the site to a different domain. */
window.IQGAMBIT_CHESSCOM_CONTACT = "contact@iqgambit.org";
