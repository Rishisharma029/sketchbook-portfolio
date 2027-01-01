# Studio Archive

A sketchbook gallery built by **Rishi Sharma** in India. Artists publish drawings in page order, visitors can open a single piece or read the whole book, and a public registry connects published work to a Studio account.

[Open Studio Archive](https://lily-sketchbooks.i-rishisharma2007.workers.dev/) · [Browse LILY](https://lily-sketchbooks.i-rishisharma2007.workers.dev/s/lily) · [Verify artwork](https://lily-sketchbooks.i-rishisharma2007.workers.dev/verify) · [Security policy](SECURITY.md)

## Explore the archive

| Page | What you can do |
| --- | --- |
| [Sketchbooks](https://lily-sketchbooks.i-rishisharma2007.workers.dev/#/sketchbooks) | Turn pages, zoom, rotate, like a book or comment on a particular drawing. |
| [Collections](https://lily-sketchbooks.i-rishisharma2007.workers.dev/#/collections) | Search the latest public drawings by title, artist or ID. Compare Original, Fine and Ultra detail settings. |
| [Artwork registry](https://lily-sketchbooks.i-rishisharma2007.workers.dev/verify) | Search by image ID, 12-character signature code or account ID. |
| [Commissions and contact](https://lily-sketchbooks.i-rishisharma2007.workers.dev/#/commissions) | Ask about a work, request a commission or report an attribution issue. |
| [About](https://lily-sketchbooks.i-rishisharma2007.workers.dev/#/about) · [CV](https://lily-sketchbooks.i-rishisharma2007.workers.dev/#/cv) | Meet the developer and print the CV. |

## Publishing and access

Open the flower icon in the sidebar to sign in to Studio. The main administrator manages the portfolio, books, Premium passes and recovery. The assigned LILY account can edit LILY only. Assignment is currently specific to the configured LILY book.

- **Partial lock** lets visitors view public previews and interact with the work. Only authorized Studio accounts can edit.
- **Complete lock** removes the book from the public listing, gallery, verification pages and sitemap. Studio access is required to view its pages.
- **New drawings** receive a permanent artist credit and short code. Choose a corner for each image or apply one position to the batch. Keep your own copy of the unsigned source.
- **Previews** use a central watermark and a maximum long edge of 800 pixels. Tiled rendering and focus protection discourage casual copying. A browser cannot prevent every screenshot.
- **Provenance** records the submitting account, assigned account, upload time and file fingerprints. Older records may lack upload history. An ID alone does not establish authorship.

### Offers and downloads

Artists set starting prices and decide whether to accept an offer. A Premium pass allows a JSON export of an accessible book. A full-size drawing also requires an accepted digital offer, manual payment confirmation, the buyer's browser receipt and an unchanged file. Permanent artist signatures remain on new drawings.

Payments happen outside the app. The listed 80% artist and 20% platform split is informational. There is no automated checkout or payout system.

## Developer quick start

Use Node.js 22.18 or later in the Node 22 series, npm and a clean checkout.

```sh
git clone https://github.com/Rishisharma029/sketchbook-portfolio.git
cd sketchbook-portfolio
npm ci
npm run check
```

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start Vite for frontend work. The dev server alone has no Worker API. |
| `npm test` | Run Node tests for image enhancement and Worker behavior with mocked services. |
| `npm run build` | Type-check the React app and write production assets to `dist/`. |
| `npm run check` | Run tests followed by the production build. |

The repository contains source code and bundled examples. Live drawings, buyer information, private records and backups are stored separately. An empty installation will not reproduce the production gallery.

## Architecture

```mermaid
flowchart LR
  Browser[React reader and Studio] --> Worker[Cloudflare Worker]
  Worker --> R2[(Private portfolio bucket)]
  Worker --> Images[Cloudflare Images]
  Worker --> Turnstile[Turnstile Siteverify]
  Worker --> Backups[(Private backup bucket)]
```

| Location | Responsibility |
| --- | --- |
| [src/App.tsx](src/App.tsx) and [src/components](src/components) | Navigation, reader, gallery, artist tools and security dashboard |
| [src/publicWorks.ts](src/publicWorks.ts) and [src/detail.ts](src/detail.ts) | Public gallery selection and preview enhancement |
| [src/api.ts](src/api.ts) and [src/turnstile.ts](src/turnstile.ts) | Same-origin requests and browser challenges |
| [worker/worker.js](worker/worker.js) | Authorization, storage, media, registry, transactions and scheduled backups |
| [worker/wrangler.jsonc](worker/wrangler.jsonc) | Worker routes, bindings, rate limits and schedule |
| [worker/worker.test.js](worker/worker.test.js) and [tests/detail.test.mjs](tests/detail.test.mjs) | Automated regression tests |

## Run your own installation

1. Build the client. In `worker/wrangler.jsonc`, choose your own Worker name, rate-limit namespaces and two private R2 buckets. Use a separate development environment for testing.
2. Bind Cloudflare Images as `IMAGES`. Connect the portfolio bucket as `SKETCHBOOKS_BUCKET` and the recovery bucket as `BACKUPS`. Configure a 31-day expiration for the backup bucket's `retained/` prefix.
3. Register a managed Turnstile widget for your hostname. Replace the public site key in `src/turnstile.ts` and rebuild. Use Cloudflare's test widget and matching test secret only for local testing.
4. Store the four secrets listed in [SECURITY.md](SECURITY.md) using Worker secrets. For development, use an ignored `worker/.dev.vars` file. Never put secret values in a Vite variable.
5. Give independent deployments their own platform ID, account IDs and assigned-book configuration in the Worker. Review the profile, policy text and branding before publishing.
6. Run the following from the project root with Wrangler available. Verify private storage, role separation, sign-in, uploads and recovery in staging before deploying.

```sh
npm run build
npx wrangler dev --config worker/wrangler.jsonc
```

Deploy the tested configuration with `npx wrangler deploy --config worker/wrangler.jsonc`. The Worker can serve built assets through the Assets binding or an existing private R2 `_app/` bundle. GitHub Pages is a link to the live service. Pushing source to GitHub does not deploy the Worker or migrate R2 data.

## Maintenance

See [SECURITY.md](SECURITY.md) for reporting, access controls, backup scope and recovery. For changes, run `npm run check`, describe any storage or permission changes, and use synthetic test data. Follow the [Code of Conduct](CODE_OF_CONDUCT.md).

[Terms](https://lily-sketchbooks.i-rishisharma2007.workers.dev/#/terms) · [Privacy](https://lily-sketchbooks.i-rishisharma2007.workers.dev/#/privacy) · [Artwork rights](https://lily-sketchbooks.i-rishisharma2007.workers.dev/#/rights)

The software is distributed under the [MIT License](LICENSE). Artists retain their rights to uploaded work.