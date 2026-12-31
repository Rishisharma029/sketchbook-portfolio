<div align="center">

# Studio Archive

**A minimalist contemporary-art portfolio and tactile interactive sketchbook platform — served from a single Cloudflare Worker with private R2 storage and server-enforced two-tier security.**

[![Live Demo](https://img.shields.io/badge/Live_Demo-Visit_Site-171716?style=for-the-badge)](https://lily-sketchbooks.i-rishisharma2007.workers.dev/)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers_%2B_R2-F38020?style=for-the-badge&logo=cloudflare&logoColor=white)](https://developers.cloudflare.com/workers/)
[![React 18](https://img.shields.io/badge/React-18-61DAFB?style=for-the-badge&logo=react&logoColor=171716)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-4c5344?style=for-the-badge)](./LICENSE)

[Live Demo](#-live-demo) · [Features](#-features) · [Architecture](#-architecture) · [Security Model](#-two-tier-security-model) · [API Reference](#-api-reference) · [Self-Hosting](#-local-development--deployment)

</div>

---

## Live Demo

| Experience | Address |
| :--- | :--- |
| **Main Portfolio (Reader View)** | [`lily-sketchbooks.i-rishisharma2007.workers.dev`](https://lily-sketchbooks.i-rishisharma2007.workers.dev/) |
| **USA, Istanbul, Budapest, Vienna** | [`#/sketchbooks/usa-istanbul-budapest-vienna`](https://lily-sketchbooks.i-rishisharma2007.workers.dev/#/sketchbooks/usa-istanbul-budapest-vienna) |
| **London, Cologne** | [`#/sketchbooks/london-cologne`](https://lily-sketchbooks.i-rishisharma2007.workers.dev/#/sketchbooks/london-cologne) |
| **Quiet Mornings, Lisbon** | [`#/sketchbooks/quiet-mornings-lisbon`](https://lily-sketchbooks.i-rishisharma2007.workers.dev/#/sketchbooks/quiet-mornings-lisbon) |
| **Short Redirect Pattern** | `https://lily-sketchbooks.i-rishisharma2007.workers.dev/s/<slug>` |

> Public visitors open straight into clean **Visitor Mode** — zero editing buttons, zero visual clutter. Owners click the small **flower icon** in the sidebar to sign in to Studio.

---

## Highlights & Features

### Tactile Sketchbook Reader
- **Physical book feel:** Closed hardcover cover transitioning into open two-page spreads, subtle cotton-paper grain overlay, center spine gutter shadow, hover corner peels, and dynamic left/right paper-stack thickness that shifts as you turn pages.
- **Smooth navigation:** Click left/right page zones, arrow buttons, keyboard arrows (`←` / `→`), or swipe gestures on touch devices.
- **Synthesized paper-turn sound:** Optional subtle cotton-paper rustle generated via the Web Audio API (zero external audio files, mute toggle persisted locally).
- **Zoom & drag-pan:** Double-click any drawing (or press zoom) to inspect fine-liner ink strokes up close and pan smoothly across the sheet.
- **Page Adjust (Equal-Size Framing):** Automatic edge-to-edge uniform **`Fill page (equal)`** framing so paired drawings of different aspect ratios never look unevenly sized, plus per-page **`Full image`** toggle, zoom slider (`70%–220%`), horizontal/vertical positioning, reset, and one-click *Apply framing to all*.
- **Direct shareable URLs:** Every sketchbook gets a clean slug URL (`#/sketchbooks/<slug>` and `/s/<slug>`) copyable from the card hover action, inside the reader, or from Studio.
- **Save & Import individual books:** Export any authorized sketchbook as a standalone `.sketchbook.json` file (including metadata, captions, rotations, and Page Adjust settings) and re-import it anytime.

### Full Artist Portfolio Suite
- **Collections:** Filterable artwork series grid, status badges (`Available`, `Sold`, `Private collection`), full-screen lightbox with keyboard arrows, and an **`Inquire about this piece`** handoff that pre-fills the Commissions form.
- **About & CV:** Editorial biography with studio photo, one-click copy email, and a clean **`@media print`** stylesheet for exporting the CV as a PDF.
- **Commissions & Newsletter:** Working inquiry form with format preset chips and newsletter signup modal — stored privately in R2 for the owner's Studio Inbox with CSV export.
- **Warm Light & Dark Mode:** Gallery off-white paper palette (`#f6f6f4`) and candlelit obsidian darkroom mode (`#0e0e0d`) with zero-flash persistence in `localStorage`.

### Studio Manager (Admin Only)
- Create, rename, filter, edit, and delete sketchbooks — upload custom cover photos or pick from 5 woven **clothbound linen covers** (Cobalt, Charcoal, Natural, Olive, Clay) with stamped serif titles.
- Multi-file click or drag-and-drop uploads directly into **Cloudflare R2** (automatically compressed client-side to crisp WebP/JPEG).
- Auto-detects wide landscape spreads vs. portrait single pages (pairs consecutive single pages automatically into two-page spreads), with manual `Spread` / `Single` override, drag-and-drop reordering, inline caption editing, and persistent 90° rotation.
- Lock or remove locks on any specific sketchbook with a separate passcode and optional hint.
- Manage Collections, artworks, About bio, studio photo, CV entries, Commission notes, Newsletter copy, private Inbox inquiries/subscribers, and full JSON backups.

---

## Architecture

A single Cloudflare Worker serves **both** the compiled React SPA and the REST API on one HTTPS origin while keeping the **`lily`** R2 bucket completely private (Public Access disabled).

```mermaid
flowchart LR
    subgraph Clients["Clients (Any Device)"]
        V["Public Visitor\n(Read-Only)"]
        U["Visitor With\nSketchbook Passcode"]
        A["Artist / Owner\n(Studio Admin)"]
    end

    subgraph Edge["Cloudflare Edge (Single Public URL)"]
        W["Cloudflare Worker\n(lily-sketchbooks)"]
        Auth["Two-Tier Auth Layer\nPBKDF2-SHA256 + HMAC-SHA256\ntimingSafeEqual"]
        SPA["Static SPA Bundle\n(React 18 + Vite)"]
    end

    subgraph R2["Private R2 Bucket: lily\n(Public Access: Disabled)"]
        IDX["index.json\n(Profile, CV, Summaries)"]
        BK["sketchbooks/<slug>/\nbook.json · cover · pages/"]
        PUB["public/\n(Studio & Collection Art)"]
        PRV["private/\nlocks.json · inquiries.json · subscribers.json"]
    end

    V -->|"Browse, Flip, Inquire"| W
    U -->|"POST /unlock + ?t=token"| W
    A -->|"X-Admin-Token"| W
    W -->|"Non-API routes"| SPA
    W --> Auth
    Auth -->|"Safe public summary"| IDX
    Auth -->|"Protected page check"| BK
    Auth -->|"Public art stream"| PUB
    Auth -->|"Admin / Server only"| PRV
```

### R2 Storage Layout (`binding: SKETCHBOOKS_BUCKET`)

```text
lily/
├── index.json                           # Profile, collections, CV, sketchbook summaries (no hashes)
├── sketchbooks/
│   └── <slug>/
│       ├── book.json                    # Ordered pages, captions, dates, rotation, mode, fit, scale, posX/Y
│       ├── cover.<ext>                  # Public cover image (blurred in UI when locked)
│       └── pages/
│           └── <pageId>.<ext>           # Server-protected drawing image if sketchbook is locked
├── public/                              # Studio photo & collection artwork images
├── private/
│   ├── locks.json                       # Salted PBKDF2-SHA256 hashes + optional hints (never exposed)
│   ├── inquiries.json                   # Commission inquiries (admin-only reads)
│   └── subscribers.json                 # Newsletter subscribers (admin-only reads)
└── _app/                                # Built React SPA static assets
```

---

## Two-Tier Security Model

All access control is enforced on the **Cloudflare Worker server** — never solely in React.

| Tier | Who | What They Can Access |
| :--- | :--- | :--- |
| **Tier 0 — Public** | Anyone with the URL | View site, Collections, About, CV, unlocked sketchbooks, flip/zoom/pan, rotate locally, Light/Dark mode, print CV, share links, export unlocked books, and `POST` inquiries/newsletter signups. **Blocked (`401`)** from all writes and private Inbox reads; **blocked (`403`)** from `private/*` and `_app/*` via media routes. |
| **Tier 1 — Book Lock** | Visitor with a specific book's passcode | Unlocks **only that single `<slug>`** using a 12-hour HMAC-SHA256 token verified against `private/locks.json`. Locked pages are omitted from `GET /api/index`, and locked images stream with `Cache-Control: private, no-store`. |
| **Tier 2 — Admin Studio** | Owner with `ADMIN_TOKEN` secret | Exchanges `ADMIN_TOKEN` via `POST /api/admin/login` for a signed 30-day session token (constant-time `timingSafeEqual` check). Full CRUD across sketchbooks, R2 uploads, locks, Collections, About, CV, and private Inbox. |

### Locked Sketchbook Unlock Flow

```mermaid
sequenceDiagram
    actor Visitor
    participant App as React Reader
    participant Worker as Cloudflare Worker
    participant R2 as Private R2 (lily)

    Visitor->>App: Open /#/sketchbooks/secret-book
    App->>Worker: GET /api/sketchbooks/secret-book
    Worker->>R2: Read private/locks.json
    Worker-->>App: 403 Forbidden { locked: true, passwordHint }
    App-->>Visitor: Show passcode prompt (zero pages leaked)

    Visitor->>App: Submit sketchbook passcode
    App->>Worker: POST /api/sketchbooks/secret-book/unlock
    Worker->>R2: Verify PBKDF2-SHA256 (100k rounds, timingSafeEqual)
    Worker-->>App: 200 OK { token: HMAC-SHA256 (12h, slug-scoped), sketchbook }
    App->>Worker: GET /api/media/sketchbooks/secret-book/pages/pg_1.jpg?t=token
    Worker->>R2: Verify token & stream image
    Worker-->>App: 200 OK (Cache-Control: private, no-store)
```

---

## API Reference

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Public | Worker health check |
| `GET` | `/api/index` | Public | Site profile, collections, CV, and sketchbook summaries |
| `GET` | `/api/sketchbooks/:slug` | Public / Lock Token | Full `book.json` (`403` when locked without token) |
| `GET` | `/api/sketchbooks/:slug/export` | Public / Lock Token | Standalone `.sketchbook.json` download |
| `POST` | `/api/sketchbooks/:slug/unlock` | Passcode | Exchanges sketchbook passcode for 12h unlock token |
| `GET` | `/api/media/*` | Public / Lock Token | Streams R2 media (`403` on locked pages & private files) |
| `POST` | `/api/inquiries` | Public | Submits a commission inquiry (append-only) |
| `POST` | `/api/newsletter` | Public | Subscribes an email address (append-only) |
| `POST` | `/api/admin/login` | `ADMIN_TOKEN` | Returns signed 30-day Studio session token |
| `GET` | `/api/admin/verify` | Admin | Verifies active Studio session |
| `PUT` | `/api/index` | Admin | Updates profile, collections, and CV |
| `POST` | `/api/sketchbooks` | Admin | Creates a new sketchbook and `book.json` |
| `PUT` | `/api/sketchbooks/:slug` | Admin | Updates metadata, page order, captions, rotation, and Page Adjust |
| `DELETE` | `/api/sketchbooks/:slug` | Admin | Deletes sketchbook, lock entry, and its R2 folder |
| `POST` | `/api/sketchbooks/:slug/lock` | Admin | Sets/updates salted PBKDF2-SHA256 passcode lock |
| `DELETE` | `/api/sketchbooks/:slug/lock` | Admin | Permanently removes a sketchbook lock |
| `POST` | `/api/upload` | Admin | Streams binary image into R2 (`kind=cover\|page\|public`) |
| `GET/DELETE` | `/api/private/inquiries` | Admin | Reads or deletes commission inquiries |
| `GET/DELETE` | `/api/private/subscribers` | Admin | Reads or removes newsletter subscribers |

---

## Keyboard Shortcuts

| Key | Action |
| :--- | :--- |
| `←` / `→` | Flip to previous / next spread (or artwork in lightbox) |
| `R` | Rotate current spread or cover 90° |
| `I` | Toggle sketchbook details card |
| `Double-click` | Toggle zoom & drag-pan inside reader |
| `Esc` | Close active popover, drawer, zoom, reader, or modal |

---

## Project Structure

```text
sketchbook-portfolio/
├── index.html                        # Fonts, zero-flash theme bootstrap & SVG favicon
├── vite.config.ts                    # Vite config (relative base for portable builds)
├── public/samples/                   # Starter covers, ink spreads & studio photo
├── src/
│   ├── api.ts                        # Same-origin Worker API client & image compressor
│   ├── db.ts                         # Slug helpers, IndexedDB fallback cache & JSON import/export
│   ├── seed.ts                       # Starter portfolio content
│   ├── sound.ts                      # Web Audio paper-flip synthesizer & cloth cover swatches
│   ├── types.ts                      # Shared TypeScript interfaces
│   ├── styles.css                    # Gallery design tokens, book physics, dark mode & print CSS
│   ├── App.tsx                       # Root state, hash deep-linking & two-tier auth wiring
│   └── components/
│       ├── AdminLoginModal.tsx       # Studio password sign-in modal
│       ├── BookCover.tsx             # Uploaded photo or woven linen clothbound cover renderer
│       ├── LockModal.tsx             # Set / unlock / remove per-sketchbook passcode modal
│       ├── NewsletterModal.tsx       # Minimal newsletter signup dialog
│       ├── Sections.tsx              # Sketchbooks, Collections + lightbox, About, CV, Commissions
│       ├── Sidebar.tsx               # Fixed left gallery nav + mobile drawer + theme toggle
│       ├── SketchbookReader.tsx      # Interactive flipbook reader, Page Adjust & Pages drawer
│       ├── StudioModal.tsx           # Full admin uploader & CMS modal
│       └── UploadDropzone.tsx        # Reusable click & drag-and-drop image uploader
├── worker/
│   ├── worker.js                     # Single-URL Cloudflare Worker (API + R2 + SPA serving)
│   └── wrangler.jsonc                # Bindings (SKETCHBOOKS_BUCKET), compatibility & observability
├── CODE_OF_CONDUCT.md                # Contributor Covenant v2.1
└── LICENSE                           # MIT License
```

---

## Local Development & Deployment

### 1. Local frontend development
```bash
git clone https://github.com/Rishisharma029/sketchbook-portfolio.git
cd sketchbook-portfolio
npm install
npm run dev
```

### 2. Build for production
```bash
npm run build
```

### 3. Deploy your own Cloudflare Worker + private R2 bucket
```bash
# 1. Create a private R2 bucket (keep Public Access disabled)
npx wrangler r2 bucket create <YOUR_BUCKET_NAME>

# 2. Update bucket_name in worker/wrangler.jsonc, then set Worker secrets
npx wrangler secret put ADMIN_TOKEN --name lily-sketchbooks
npx wrangler secret put SIGNING_SECRET --name lily-sketchbooks

# 3. Deploy the Worker (serves both built dist/ and /api/*)
cd worker && npx wrangler deploy
```

> **Never commit `ADMIN_TOKEN` or `SIGNING_SECRET` to source control.** Store them exclusively via Cloudflare Worker secrets.

---

## Community & License

- **Code of Conduct:** Please read and follow our [Code of Conduct](./CODE_OF_CONDUCT.md) when opening issues or contributing.
- **License:** Distributed under the **MIT License** — see [LICENSE](./LICENSE) for full terms.

<div align="center">
  <sub>Built with care by <a href="https://github.com/Rishisharma029">Rishi Sharma</a> for artists who want their sketchbooks to feel alive on the web.</sub>
</div>
