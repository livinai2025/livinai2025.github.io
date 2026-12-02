# livinai.app

Public website for Livinai, served by GitHub Pages at https://livinai.app

| Path | Page |
|---|---|
| `/` | Home (the Livinai app) |
| `/business/` | Livinai for Business |
| `/business/studio/` | Catalogue Studio for signed-in teams (uploads, scenes, publish, try-on) |
| `/business/tours/`, `/business/account/` | 3D tours and Team account (signed in) |
| `/business/compound/` | Compound Explorer sample |
| `/business/compound/?id=…`, `/business/compound/edit/?id=…` | A developer's compound, and its editor |
| `/business/plan/` | 3D Plan Builder: floor plan to a 3D home. `business/plan/kit/` is generated from the app by `node scripts/build-web-plan-kit.mjs` (main repo); rerun it when the app's plan code changes |
| `/business/try/`, `/business/c/` | Embeddable business tools (not indexed) |
| `/support/` | Support |
| `/privacy/` | Privacy policy |
| `/404.html` | Not found |

Shared design system: `assets/css/livinai.css` (tokens, type, buttons, header, phone menu, footer, cards, reveal) and `assets/js/livinai.js` (header scroll state, phone menu, reveal, footer year). Every site page links both; page-only styles stay inline. After changing either file, bump the `?v=` number in every page that links it. The app-like pages (`/3d/`, `/business/compound/`, `/business/c/`, `/business/try/`) do not use them. Icons come from the app icon (`assets/images/icon-square.png` in the app repo).
