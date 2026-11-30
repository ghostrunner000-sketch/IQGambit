# IQGambit

IQGambit is a static chess practice site. It has no build step. The site to publish is in `outputs/chess-club/`.

## Accounts, sync and leaderboard

The site can optionally connect to Firebase (Authentication + Firestore) for free user accounts, cross-device progress sync, an Elo leaderboard, and chess.com rating linking. See `SETUP.md` for how the Firebase project is configured and `firestore.rules` for the data-access rules.

Nothing is required for the site to run: without a Firebase config in `outputs/chess-club/firebase-config.js` it stays in guest mode and keeps progress in the visitor's browser. With it configured, visitors can sign in with Google or email (email must be verified before anything syncs).

## Publishing

This repository includes a GitHub Pages workflow in `.github/workflows/publish-pages.yml`. After you publish this repository to GitHub and set Pages to use **GitHub Actions**, every push to `main` will publish the contents of `outputs/chess-club/`.

The Stockfish full-strength engine file is about 95 MiB. Keep GitHub's command-line upload limit in mind: the website upload form has a smaller per-file limit, so publish with GitHub Desktop or Git rather than uploading files through the browser.

Keep both Stockfish engine folders and their `Copying.txt` license files with the site. Progress and saved games are kept in each visitor's browser, and are copied to their account when they sign in.

After publishing, GitHub Pages shows the public address under **Settings → Pages**. For a project repository, the address usually has the form `https://OWNER.github.io/REPOSITORY/`.
