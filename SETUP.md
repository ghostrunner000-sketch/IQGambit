# IQGambit — Accounts & Leaderboard setup

This adds free user accounts (Google + email), cloud progress sync, an Elo leaderboard,
and chess.com rating linking to the static IQGambit site.

The code is already in place.

> **Status: connected and verified.** This site runs against Firebase project
> `iqgambit-ec8e2`, and the security rules are published. Steps 1–7 below are kept
> as a record of how it was set up, and as instructions if you ever rebuild the
> project or move to a new one.

Files that were added / changed:

| File | What it is |
|---|---|
| `outputs/chess-club/firebase-config.js` | The Firebase project config (project `iqgambit-ec8e2`) |
| `outputs/chess-club/account.js` | Sign-in, sync, leaderboard, chess.com logic |
| `outputs/chess-club/index.html` | Account button, Leaderboard page, Elo tracking |
| `firestore.rules` | Security rules (step 7) |

Everything stays free (Firebase Spark plan, no credit card).

---

## 1. Create a Firebase project

1. Go to <https://console.firebase.google.com> and sign in with your Google account.
2. Click **Add project**.
3. Name it `iqgambit` (or anything). You can turn **Google Analytics** off.
4. Click **Create project**.

## 2. Register the web app and copy the config

1. On the project page, click the **`</>`** (Web) icon to add an app.
2. Nickname: `IQGambit web`. Do **not** tick Firebase Hosting. Click **Register app**.
3. Firebase shows a `firebaseConfig = { ... }` block. Copy the values.

## 3. Paste the config

Open `outputs/chess-club/firebase-config.js` and replace the `PASTE_...` placeholders
with your values. It should look like:

```js
window.IQGAMBIT_FIREBASE_CONFIG = {
  apiKey: "AIza...",
  authDomain: "iqgambit-12345.firebaseapp.com",
  projectId: "iqgambit-12345",
  storageBucket: "iqgambit-12345.appspot.com",
  messagingSenderId: "1234567890",
  appId: "1:1234567890:web:abc123"
};
```

These values are not secret; they only identify your project to the browser.

## 4. Enable sign-in methods

1. Left menu → **Build → Authentication → Get started**.
2. **Sign-in method** tab:
   - **Email/Password** → Enable → Save.
   - **Google** → Enable → choose a support email → Save.
3. Open the **Settings** tab → **Authorized domains**. Add these if missing:
   - `localhost`
   - `ghostrunner000-sketch.github.io`
   - `iqgambit.org`
   - `www.iqgambit.org` (if you use www)

## 5. Create the database

1. Left menu → **Build → Firestore Database → Create database**.
2. Choose **Production mode** (you will paste the real rules next).
3. Pick a location close to your users and click **Create**.

## 6. Email verification

Email verification is already handled in code:
- New email accounts are sent a verification link automatically.
- An account can only sync progress / appear on the leaderboard **after** verifying.
- The account dialog has a **Resend verification email** button.

## 7. Publish the security rules

1. Firestore → **Rules** tab.
2. Delete what is there and paste the contents of `firestore.rules` from this repo.
3. Click **Publish**.

How the rules behave:

- Anyone can **read** the public profile summary (needed for the leaderboard).
- Only the owner, with a **verified email**, can write.
- Full progress lives in a private subcollection only the owner can read.
- No emails are stored in the public collection.

Data layout:

```
users/{uid}                 -> username, elo, puzzlesSolved, games/wins/losses/draws,
                              chessComUsername, chessComRapid, chessComVerified
users/{uid}/private/progress -> the complete app progress blob (owner only)
```

## 8. Test locally

From the `outputs/chess-club` folder you can run any static server, for example:

```
python -m http.server 8123
```

Then open <http://localhost:8123>, click the **☺** button (top right), and try:
- Create account with email → verify → sign in.
- Continue with Google.

## 9. Publish

Commit and push to the `main` branch. The existing GitHub Actions workflow
(`.github/workflows/publish-pages.yml`) publishes `outputs/chess-club` to GitHub Pages.

Then make sure **Settings → Pages → Source** is set to **GitHub Actions**.

## 10. Custom domain

In **Settings → Pages → Custom domain**, enter `iqgambit.org` and follow GitHub's DNS
instructions. `iqgambit.org` must also be listed in Firebase's authorized domains (step 4).

---

## Troubleshooting

**A blank tab with "Unable to process request due to missing initial state" stays open
after Google sign-in.** Some browsers (notably in-app browsers and browsers with
partitioned storage) block the popup from talking back to the page, so the popup can't
close itself. The sign-in itself still completes. Close the extra tab. If Google sign-in
refuses to work at all, use the **“Trouble with the popup? Use full-page sign-in”** link
under the Google button, which uses a normal page redirect.

**"This domain isn't authorised for Google sign-in."** Add the domain under
Authentication → Settings → Authorized domains.

**Leaderboard is empty.** It only lists accounts that have verified email and have saved
a profile. Solve one puzzle or save a username to appear.

**A user changed the theme on one device and it changed everywhere.** Local settings win
during a merge; the last device to save decides. Progress itself (puzzles, lessons, Elo)
is always combined, never overwritten.

## Housekeeping

- A throwaway account `probe-...@iqgambit.org` was created while testing that unverified
  accounts are blocked by the security rules. You can delete it in
  **Authentication → Users** (it was never verified and holds no data).

---

## How chess.com linking works

- There is no "Log in with Chess.com". The user types their chess.com username.
- The site calls Chess.com's free public API directly from the browser
  (it allows cross-origin requests), and stores the **Rapid** rating.
- **Verification:** the user puts a generated code (e.g. `IQG-7F3A9C`) in their
  chess.com profile **Location** or **Name** field. The site checks the public profile
  and, if the code is present, marks the link verified. Chess.com updates profiles in
  seconds, so this usually works within a minute.
- Only `username`, `elo`, puzzle count and chess.com fields are public; email never is.

## Notes & limits (all free)

- Firebase Spark: 50k monthly users, 1 GiB Firestore storage, generous daily reads/writes.
- At ~200 users/month you are far below every limit.
- Do not commit secrets; the Firebase web config is safe to commit.
