# Santa’s Workshop : 3D Christmas Wish Experience

An interactive 3D Christmas workshop starring **Jingle**, where visitors type a holiday wish and watch a custom 3D toy rise out of the golden gift box with realistic PBR materials  hosted free on **Cloudflare Workers** and powered by the **Gemini API**.

<img width="3408" height="1616" alt="architecture" src="https://github.com/user-attachments/assets/4b9fb8ab-7d1b-4500-94cf-7bc7b07fe1d7" />

## Live Demo
- `https://santas-workshop.mvapps.workers.dev`

## How It Was Built
This project came together as a multi-AI creative workflow:
1. **Visual Concept — ChatGPT**: The initial workshop scene composition and look were visually generated in ChatGPT.
2. **3D Scene — Claude**: Following a sequence of well-engineered prompts, Claude translated the visual concept into the interactive **Three.js** workshop (room, hearth fire, stockings, wingback armchair, Christmas tree, gifts, wish box, post-processing, and Jingle).
3. **Backend, Polish & AI Integration — Gemini Helium**: Added the Cloudflare Worker backend, 5-try developer-key quota system, input censoring (`obscenity`), child-safe prompt engineering, cached 21-material PBR library, memory-only BYOK flow, festive loading screen, Jingle's fading golden star dust trail, and visual fixes (including the armchair pillow clearance and speech bubble positioning).
4. **Live Toy Generation — Gemini API**: Reads each user's wish alongside carefully engineered system instructions and returns structured JSON geometry + material descriptions that are safely assembled in Three.js (`build()` — zero `eval`).

## Features
- **Declarative 3D Toy Generator**: Gemini outputs safe JSON part definitions (`box`, `sphere`, `cylinder`, `cone`, `torus`, `capsule`, `lathe`, `tube`) with transforms, colors, and material IDs.
- **21 Realistic, Cached PBR Materials**: `gold`, `silver`, `rose_gold`, `copper`, `chrome`, `plastic`, `matte_plastic`, `glossy_paint`, `jelly`, `glass`, `ice`, `crystal`, `wood`, `painted_wood`, `plush`, `felt`, `fabric`, `rubber`, `ceramic`, `stone`, and `glow` — cached by material/color/glow with shared procedural textures.
- **Safety & Input Censoring**:
  - Server-side [`obscenity`](https://www.npmjs.com/package/obscenity) filter (plus spaced-out evasion and unsafe-topic checks) in [`src/censor.js`](src/censor.js).
  - Strict child-friendly Gemini system prompt and `safetySettings` in [`src/prompt.js`](src/prompt.js).
  - Flagged/refused wishes do **not** consume a free try; Jingle responds with *"Oops, I didn't get that, try again."*
- **5 Free Wishes + Memory-Only BYOK**:
  - Developer key stays strictly inside **Cloudflare Secrets** (`GEMINI_API_KEY`).
  - Visitors get 5 free tries enforced by an HMAC-signed `HttpOnly` cookie (`QUOTA_SECRET`) with optional **Cloudflare KV** daily IP-hash tracking (`WISH_KV`).
  - After 5 tries, users can add their own Gemini API key in the gear settings. The key lives **only in memory** inside the page, calls Gemini directly from the browser, and is wiped on close/reload/erase.
- **Workshop Polish**: Immediate CSS loading screen with progress bar and Jingle's fading 4-point golden star dust trail rendered on layer 1.

## Project Structure
```text
├── public/
│   └── index.html          # Three.js scene, PBR material library, loading screen, BYOK UI
├── src/
│   ├── worker.js           # Cloudflare Worker (/api/wish, /api/quota, static assets)
│   ├── prompt.js           # System instruction, 21-material catalog, schema validator
│   └── censor.js           # obscenity + unsafe-topic filter
├── package.json
├── wrangler.toml
├── .dev.vars.example
└── santas-workshop-3d.html # Original single-file backup (not served on Cloudflare)
```

## Run Locally
1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.dev.vars.example` to `.dev.vars` and fill in `GEMINI_API_KEY` and a random 32+ char `QUOTA_SECRET`.
3. Start the dev server:
   ```bash
   npm run dev
   ```

## Deploy on Cloudflare (Free Tier)
1. Push this repo to GitHub.
2. In **Cloudflare Dashboard → Workers & Pages → Create → Workers → Import a repository**, select the repo and deploy with `npx wrangler deploy`.
3. Under **Settings → Variables and Secrets**, add as **Secret** type:
   - `GEMINI_API_KEY`
   - `QUOTA_SECRET` (generate locally with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)
4. Under **Settings → Domains & Routes**, enable `workers.dev`.
5. *(Optional)* Create a free KV namespace named `WISH_KV` and bind it to the Worker as `WISH_KV` for daily IP-hash quota enforcement across cleared cookies.

## Credits
Created by [vicentmwanda](https://github.com/vicentmwanda).
