# Basket Rush

Arcade browser game with a shared leaderboard, hosted on CranL. No dependencies.

- `public/index.html` – the whole game (HTML, CSS, canvas script).
- `server.js` – serves the page and `/api/scores`, `/api/me`, `/health`.
- Scores are a JSON file in `DATA_DIR` (`/data`, a CranL volume). Run one instance only.
- Commands: `npm start`, `npm test` (Node 22+).
- Deploy: push to `main`, then `cranl apps deploy <app-id>`.
