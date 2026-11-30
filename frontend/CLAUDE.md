# Lens DB Frontend

Camera lens database with 7,400+ lenses, 1,000+ cameras, 130+ mount systems, and 50+ curated collections. Built on data from lens-db.com (2012-2025).

## Commands

```bash
pnpm install          # Install dependencies (pnpm enforced via preinstall hook)
pnpm dev              # Start dev server (Next.js)
pnpm db:migrate       # Apply Drizzle migrations (drizzle-kit migrate)
pnpm build            # Production build (runs db:migrate first)
pnpm start            # Start production server
pnpm lint             # ESLint (next/core-web-vitals + typescript)
pnpm test             # node:test suites (src/**/*.test.ts and scripts/**/*.test.mjs), no database server needed (SQL that must be run, like the search rank, runs on in-process PGlite)
pnpm front-views      # Pick size-comparison front views (dry run; add --slug <slug>, --apply, --force). Also runs from the repo root
```

## Tech Stack

- **Framework**: Next.js 16 (App Router, React 19)
- **Language**: TypeScript (strict mode)
- **Styling**: Tailwind CSS v4 (via PostCSS plugin, dark mode with `dark:` utilities, zinc palette)
- **Database**: self-hosted PostgreSQL 17 (Docker stack in `infra/db/`) via Drizzle ORM (node-postgres driver, through the pgbouncer transaction pooler on port 6543)
- **Rate Limiting**: Upstash Redis (sliding window)
- **AI**: Vercel AI SDK via AI Gateway: chat (`/chat`, `google/gemini-2.5-flash`, tools from the `lens-db-mcp-server` workspace package), plus KEH matching and DPReview import dedupe/audit checks (`google/gemini-3.1-flash-lite`). Every eBay call site, the sold and asking classifiers and the search-keyword writer, uses `openai/gpt-6-luna` through `CLASSIFIER_MODEL`, overridable with `LISTING_CLASSIFIER_MODEL`. The evaluation-model second opinion in `price-classify-jev.ts` needs AI SDK 7, which is installed alongside 6 under the `ai7` alias so the other call sites stay on 6
- **Email**: Resend (verification, welcome, password reset, edit reviewed, weekly digest)
- **Image Storage**: Cloudflare R2 (admin uploads, served from R2 public URL)
- **Analytics**: Vercel Analytics + Speed Insights; custom events in `src/lib/analytics.ts` cover search, filters and the whole membership funnel (signup_prompt_click, register_started, registered, email_verified, signed_in, kit_add, rating_submit, edit_submitted, digest_opt_in) and app connections (app_connected, app_connection_refused, app_disconnected). The account pages add `utm_source` to their funnel events when someone arrives from an app
- **Package Manager**: pnpm (enforced, no npm/yarn)

## Architecture

```
src/
├── proxy.ts                    # Next.js 16 proxy: gates /api/v1, /api/mcp, /developers (PUBLIC_API_ENABLED) and /api/chat (CHAT_ENABLED), /admin auth redirect, CSRF Origin check
├── instrumentation-client.ts   # Client init: BotID protection for routes in src/lib/botid.ts
├── hooks/use-entity-search.ts  # Client hook: debounced lens/camera typeahead search
├── app/
│   ├── layout.tsx              # Root layout (nav, footer, theme, analytics)
│   ├── page.tsx                # Home (popular lenses, top comparisons)
│   ├── api/
│   │   ├── auth/               # login, logout, register, me, verify-email, resend-verification, forgot-password, reset-password
│   │   ├── account/digest      # PATCH: weekly digest opt-in
│   │   ├── account/apps        # DELETE: disconnect an app from the account
│   │   ├── oauth/              # authorize (consent given, session), token (code for token, PKCE), revoke
│   │   ├── partner/v1/         # Bearer-token API for connected apps: search, kit, kit/changes
│   │   ├── cameras/route.ts    # GET: search/paginate cameras
│   │   ├── chat/route.ts       # POST: AI chat (streamed, DB tools)
│   │   ├── comparisons/route.ts # GET: top comparisons, POST: record comparison
│   │   ├── cron/               # Cron routes: ebay-asking, ebay-resolve, ebay-prices, ebay-lens-prices, dpreview-lenses, dpreview-review, dpreview-cameras, dpreview-camera-review, dpreview-audit, keh-catalogue, keh-match, recompute-prices, revalidate, flush-view-counts, warm-prices, weekly-digest
│   │   ├── duplicates/route.ts # POST: flag duplicate entities
│   │   ├── edits/route.ts      # User-submitted edits
│   │   ├── lenses/route.ts     # GET: search/filter/paginate lenses
│   │   ├── ratings/route.ts    # GET/POST/DELETE: lens ratings (1-10, IP-based)
│   │   ├── revisions/          # Revision history
│   │   ├── search/route.ts     # GET: global search
│   │   ├── submissions/route.ts # POST: new entity submissions (one that may already be listed gets a 409 with possibleDuplicates unless notDuplicateOf names every match); duplicates/ is the GET the form calls while it is filled in
│   │   ├── systems/route.ts    # Systems lookup
│   │   ├── views/route.ts      # POST: increment view count
│   │   └── admin/              # Protected admin CRUD API (see Admin Portal below)
│   ├── admin/                  # Admin portal: login + (authenticated) CRUD pages
│   ├── chat/                   # AI chat page
│   ├── lenses/                 # List ([slug] detail, compare, series)
│   ├── cameras/                # List ([slug] detail, [slug]/lenses)
│   ├── collections/            # List ([slug] detail with lens table)
│   ├── systems/                # List ([slug] detail with lens + camera tables)
│   ├── search/                 # Global search across lenses, cameras, systems, collections, series
│   ├── compare/                # Comparison page
│   ├── history/                # Revision history per entity ([entityType]/[entityId])
│   ├── changes/                # Public recent changes, grouped by day, editors credited
│   ├── new/ feed.xml/          # New lenses and cameras (last 90 days) and its RSS feed
│   ├── community/              # Public kits, most active editors, [handle] profiles with contributions
│   ├── submit/                 # Public submission form
│   ├── privacy/                # Privacy statement (linked from the footer)
│   ├── login/ register/ verify-email/ forgot-password/ reset-password/  # User account pages
│   ├── oauth/authorize/        # Consent screen an app sends a member to
│   ├── robots.ts sitemap.ts    # SEO
│   └── opengraph-image.tsx twitter-image.tsx  # Social cards
├── components/
│   ├── CameraList.tsx          # Client: paginated camera table with search
│   ├── LensList.tsx            # Client: paginated lens table with 13+ filters
│   ├── ChatInterface.tsx       # Client: AI chat UI
│   ├── EbayListings.tsx / PriceCard.tsx / PriceChart.tsx  # eBay price display
│   ├── ImageGallery.tsx        # Client: image grid with lightbox
│   ├── CameraSizeComparison.tsx # Client: two camera bodies drawn to one scale on /compare
│   ├── RatingWidget.tsx        # Client: 10-star rating with submit/delete
│   ├── SearchInput.tsx         # Debounced search input
│   ├── HeaderSearch.tsx / HomeSearch.tsx  # Global search bars, both built on search-typeahead.tsx (fetching and results dropdown)
│   ├── ViewTracker.tsx         # Client: silent view tracking (sessionStorage dedup)
│   ├── theme-provider.tsx / theme-toggle.tsx  # Dark mode (next-themes)
│   ├── admin/                  # Admin components (forms, tables, bulk actions, image upload)
│   └── ui/                     # shadcn-style primitives
├── db/
│   ├── index.ts                # DB singleton (pg Pool + Drizzle, lazy init)
│   ├── pool.ts                 # createPool: tiny pg Pool (max 4) with the root CA pinned in db-ca.ts; also used by mcp-server
│   ├── db-ca.ts                # pinned root CA for the DB TLS chain (generated by infra/db/gen-certs.sh)
│   └── schema.ts               # All table definitions and relations
└── lib/
    ├── admin-auth.ts           # Admin helpers on top of user sessions (role checks)
    ├── user-auth.ts            # User accounts: PBKDF2 password hashing, HMAC-signed sessions
    ├── oauth.ts / oauth-store.ts  # Connected apps: the OAuth rules (client registry, PKCE, request parsing) and the hashed codes and tokens
    ├── partner-auth.ts / partner-objects.ts / partner-catalogue.ts  # Partner API: token check and limits, the lens and camera objects, catalogue and kit queries
    ├── safe-next.ts            # The `next` path the account pages pass along, and the utm_source that rides with it
    ├── api-utils.ts            # getClientIP, hashIP (SHA-256), rateLimitedResponse
    ├── rate-limit.ts           # Upstash limiters the firewall can't express (per-account, hourly)
    ├── ebay-auth.ts / ebay-browse.ts / ebay-search-query.ts / ebay-affiliate.ts / ebay-types.ts  # eBay Browse API integration and affiliate links
    ├── price-classify.ts / price-classify-lens.ts  # LLM listing classification; exports CLASSIFIER_MODEL, the model for every eBay LLM call
    ├── price-classify-relevance.ts  # Asking-price relevance check (CLASSIFIER_MODEL)
    ├── ebay-search-keywords.ts  # LLM-written eBay search keywords (CLASSIFIER_MODEL)
    ├── price-classify-jev.ts    # Evaluation-model second opinion (ai7), recorded, never decides what is stored
    ├── price-pipeline.ts / prices.ts  # Price history + estimates
    ├── email.ts                # Resend: sendEmail + layout, verification/welcome/reset/edit-reviewed templates
    ├── email-digest.ts         # Weekly "new in the catalogue" digest (own Resend client)
    ├── possible-duplicates.ts  # Listed entries a new lens or camera may be, for the form, /api/submissions and the review queue (rules in lens-duplicate-match.ts and camera-duplicate-match.ts; a retired camera's name leads to its survivor)
    ├── new-entities.ts         # Recently added lenses and cameras (page, feed, digest)
    ├── recent-changes.ts       # Revisions joined to entity names, per user and site-wide
    ├── r2-upload.ts            # Cloudflare R2 image uploads (sharp resize)
    ├── images.ts               # getImages: local filesystem → DB fallback
    ├── format-description.ts   # Clean up raw press release descriptions into paragraphs
    └── ...                     # search, redis, view-counts, lens-tags, analytics, botid, utils
```

## Database Schema

Core tables: `systems`, `lenses`, `cameras`, `collections`, `lensSeries`, `tags`, `users`
Junction tables: `lensCollections` (M:N), `lensSeriesMemberships` (M:N), `lensTags` (M:N), `lensCompatibility` (M:N with isNative flag), `lensSystems` (M:N mount availability, the source of truth for "which mounts is this lens sold in"; `lenses.systemId` is the primary mount and is always mirrored into `lensSystems` by a DB trigger, so list/filter/system-page queries read the junction table alone; admin writes, community edits (`systemIds` on `/api/edits` and in the review queue) and reverts go through `lib/lens-systems.ts`; lens revision snapshots carry the full set as `systemIds`, compared only when both snapshots have it)
Systems: one row per physical mount, not per camera family or per-lens variant (a lens's original mount string survives in `lenses.specs.Mount`). `systemRedirects` maps slugs of merged-away systems to their survivor; `/systems/[slug]` follows it on a miss. Merges are done with `scripts/consolidate-systems.mjs` (dry run by default).
Camera brand: `cameras.brand` is the name the camera was sold under, in the spellings `lenses.brand` uses, so a maker's bodies and lenses share one brand. A model line that carries the maker's name folds into it (Rolleiflex is Rollei); a trade name that differs from the manufacturer stands (Zenit, not KMZ). A new camera gets its brand from its name on creation (`lib/camera-brand-infer.ts` in the admin, submission and approval paths, `inferBrand` in `scripts/import-lensdb-gaps.mjs`) and stays null when the name leads with a model line or an unknown maker, to be set on the admin form. `scripts/assign-camera-brands.mjs` filled the catalogue (name prefix checked against a model's answer, doubts sent to a person) and can be re-run for cameras it has not answered; a re-run keeps a brand already set unless `--manual` or `--only` says otherwise.
Engagement: `lensRatings`, `cameraRatings`, `lensComparisons`, `cameraComparisons`
Community edits: `revisions`, `pendingEdits`, `duplicateFlags`, `issueReports`, `blockedIps`
Accounts: `users` (with `digestOptIn`), `emailVerificationTokens`, `passwordResetTokens`, `kitItems`, `oauthAuthorizationCodes`, `oauthTokens`
Prices: `priceEstimates`, `priceHistory` (sold prices) and `ebaySoldVerdicts` (audit log of every sold-listing classifier verdict, accepted or rejected, pruned after 180 days), plus the Browse API pipeline's `ebayAskingSnapshots` (one asking aggregate per entity per day), `ebayListingWatch` (live listings being watched for an ending) and `ebayListingVerdicts` (remembered relevance-classifier verdicts for the asking-price watcher)
DPReview watcher: `lensVersionGroups` (lens generations via `lenses.versionGroupId`), `dpreviewLensCandidates` and `dpreviewCameraCandidates` (seen-registries, status pending/imported/rejected/matched/review). Cameras have no version-group equivalent: a successor body is its own `cameras` row, so the camera LLM verdict is binary (duplicate / new_camera) where the lens one has three values.

Key relationships:
- `systems` 1→N `lenses`, `systems` 1→N `cameras`
- `lenses` N→N `collections` (via `lensCollections`), N→N `lensSeries`, N→N `tags`
- `lensComparisons`: canonical ordering enforced (`lensId1 < lensId2`)
- `lensRatings`: one rating per IP per lens (unique on `lensId + ipHash`), rating 1-10

Schema location: `src/db/schema.ts`. Drizzle config: `drizzle.config.ts` (output: `./drizzle`). It loads `.env`/`.env.local`, then splits `DATABASE_URL` into host/port/user/password/database and pins the root CA bundle (`src/db/db-ca.ts`) because drizzle-kit cannot verify a private CA chain from a bare URL.

## Database Migrations

Vercel runs `drizzle-kit migrate` before `next build` (`"build": "pnpm db:migrate && next build"`). `drizzle-kit migrate` only applies files listed in `drizzle/meta/_journal.json` — a `.sql` file that isn't registered there is silently skipped. A past outage came from exactly this: two orphan migration files never ran on prod, and the build broke when queries referenced a column that was never added.

Rules:

- **Always use `drizzle-kit generate` for schema changes.** It writes the SQL, updates `_journal.json`, and creates the matching `meta/NNNN_snapshot.json` atomically. Never hand-drop a `.sql` into `drizzle/`.
- **`drizzle-kit generate` currently cannot run, so recent migrations are hand-written.** The snapshots stopped being re-derived around migration 0033, so they are missing five tables and several columns that prod really has. `generate` therefore blocks on a TTY prompt asking whether the already-shipped `kit_items.acquired_on` to `acquired_year` rename is a rename. Until the snapshots are rebaselined against the live schema, a new migration means writing the `.sql`, the `_journal.json` entry and the `meta/NNNN_snapshot.json` by hand, and the journal entry is the part that decides whether it runs at all. Snapshots 0065 to 0067 also shared one id, which made `generate` fail outright; that chain was repaired in 0069.
- **For data-only migrations**, use `pnpm exec drizzle-kit generate --custom --name <slug>`. This creates an empty registered migration you fill in with custom SQL.
- **Commit the SQL + journal + snapshot together.** If a PR touches `drizzle/*.sql` but not `_journal.json`, something is wrong.
- **Write migrations idempotently** so partial prior states (manual hotfixes, interrupted runs) don't break reruns: `ADD COLUMN IF NOT EXISTS`, `DROP ... IF EXISTS`, `COALESCE(..., 0)` around scalar subqueries used in arithmetic, name- or id-based `WHERE` clauses that simply match nothing if the target is gone.
- **Never edit a migration that has already shipped.** Add a new one instead — `drizzle-kit migrate` tracks applied migrations by filename hash in `__drizzle_migrations`.

## API Routes & Rate Limits

Per-IP limits on the public endpoints are **Vercel firewall rules**, not application
code. They reject at the edge, so a throttled request never starts a function or
touches the database. Manage them with `vercel firewall rules ls`, `vercel firewall
diff` and `vercel firewall publish`, or in the dashboard; changes need no redeploy.
Because they live in Vercel rather than in this repo, this table is a copy — trust
`vercel firewall rules ls` if the two ever disagree.

| Endpoint | Methods | Rate Limit | Enforced by | Purpose |
|----------|---------|------------|-------------|---------|
| `/api/lenses` | GET | 20/60s | firewall | Search + filter + paginate (13+ params) |
| `/api/cameras` | GET | 20/60s | firewall | Search + paginate |
| `/api/search` | GET | 20/60s | firewall | Global search |
| `/api/ratings` | GET | 60/60s | firewall | Read your own rating (fires on every entity page view) |
| `/api/ratings` | POST/DELETE | 20/60s | firewall | Cast or withdraw a rating |
| `/api/views` | POST | 20/60s | firewall | Increment view count (lens/camera/system) |
| `/api/ebay` | GET | 30/60s | firewall | eBay listings for an entity page |
| `/api/comparisons` | GET/POST | 10/60s | firewall | Top comparisons + record new |
| `/api/chat` | POST | 10/60s | firewall | AI chat (streamed) |
| `/api/auth/login` | POST | 10/60s | app | User login |
| `/api/auth/register` | POST | 5/60s | app | User registration |
| `/api/auth/resend-verification` | POST | 3/600s (per IP and per email) | app | Fresh verification link |
| `/api/auth/forgot-password` | POST | 3/600s (per IP and per email) | app | Password reset link |
| `/api/auth/reset-password` | POST | 10/600s | app | Consume a reset token |
| `/api/kit` | POST/DELETE | 60/60s (per user) | app | Add or remove kit items |
| `/api/oauth/authorize` | POST | 20/60s (per user) | app | A member allows an app |
| `/api/oauth/token`, `/api/oauth/revoke` | POST | 20/60s each (per IP) | app | An app exchanges a code, or hands a token back |
| `/api/partner/v1/*` | GET/POST | 60/60s (per account, all calls together), 300/60s per IP before the token is checked | app | Connected apps: search, read and change a kit |
| `/api/edits` | POST | 30/3600s (per user) | app | User-submitted edits |
| `/api/submissions` | POST | 10/3600s | app | New entity submissions |
| `/api/submissions/duplicates` | GET | 60/60s (per user) | app | Entries a submission may duplicate, while the form is filled in |
| `/api/duplicates` | POST | 10/3600s | app | Flag duplicates |

The `app` rows are the ones a firewall rule cannot express: `kit`, `edits` and
`submissions/duplicates` are keyed by account rather than by IP (the edge can read a cookie but cannot verify
the session HMAC, and keying them by IP would throttle a whole office as one
person), and the hourly limits exceed the 600-second ceiling on a rule's window.
Login and register stay in the app as well, so an IP limit at the edge is not the
only thing standing in front of authentication.

One rating per lens per IP is **not** rate limiting — it is the unique index on
`lensRatings (lensId, ipHash)`, and it stays in the database regardless.

`/api/cron/*` routes are protected by `CRON_SECRET` instead of rate limiting (fail-closed: requests are rejected when `CRON_SECRET` is unset). The "Bypass bot protection fron cron jobs" firewall rule keeps cron traffic clear of the rate limits above.

All API routes return JSON. Error responses: 400 (validation), 401 (auth), 409 (conflict), 429 (rate limit), 500 (server).

## Code Patterns

### Caching & Rendering
- All pages are **async Server Components** (no client-side data fetching for initial render)
- Detail pages and static lists use **ISR** with `revalidate = 604800` (7 days)
- Entity rows are read through `unstable_cache` (30 days, tags `lenses` / `cameras` / `kit` plus a per-row `lens:<slug>` / `camera:<slug>`), and that cache survives deployments. A row edited by SQL or a script stays invisible until its tag is revalidated: `POST /api/cron/revalidate` with `{"paths":["/lenses/<slug>"]}` and the cron bearer refreshes that row and page. Send `"tags":["lenses"]` only when rows were created, merged or removed, or a name, brand, year or mount changed: the broad tag hangs off every list, hub, brand page and relation, so clearing it makes the next crawl re-render the whole catalogue from Postgres (that was most of a month's database egress allowance in one week). In app code use `revalidateEntity(type, slug, scope)` with `touchesLists()` to pick the scope
- Hub page tables (`/systems`, `/collections`, `/lenses/series`) read through `src/lib/hub-lists.ts`, which selects only the displayed columns. Never select whole `lenses` rows for a list: the description and specs JSON make each one about 2 KB
- Filter-heavy pages (`/lenses`, `/cameras`, `/search`) are **dynamic** (per-request)
- `unstable_cache` used for dropdown data on `/lenses` and `/cameras` (brands, systems and the other filter options, 1-day TTL)

### Pagination
- Cursor-based, 50 items per page, max offset 10,000
- Client components use `IntersectionObserver` (200px margin) for infinite scroll
- API returns `{ items, nextCursor, total }`

### Search
- Regex-based word matching (`src/lib/search.ts`): every query token must match, so more words narrow the result
- Punctuation separates rather than disappears, accents fold to ASCII, and a token starting with a digit may not continue a longer number (`35` misses `135mm`, but `617` finds `GX617`)
- Max 10 search words per query, query trimmed to 200 chars
- Matching decides what comes back, not its order. The partner search orders by `buildNameRank` (a name that is the query, with or without the brand, then one that starts with it, then the rest) before view counts, so a model is not buried under its special editions; `src/lib/search.test.ts` runs that SQL on PGlite to pin the order
- Two matchers must agree: `buildNameSearch` (Postgres, used by the list and search pages) and `buildNameMatchers` (in-process, used by the typeahead's cached index). `src/lib/search.test.ts` pins that parity, and `mcp-server/src/search.ts` is a deliberate duplicate kept in sync by the same suite.

### Client Components
- URL-driven state: filters synced to `searchParams` via `router.push`
- Debounced inputs (400ms) for search and filter changes
- Table column headers clickable for sorting; cell values clickable to apply as filters

### Images
- Local images preferred: checks `/public/images/{lenses|cameras}/{slug}/`
- Slug normalization: `/` replaced with `__` in directory names
- Fallback to DB-stored image URLs
- Admin uploads go to Cloudflare R2 (`src/lib/r2-upload.ts`, resized with sharp)
- Remote images: R2 public hostname configured in `next.config.ts` `remotePatterns`
- `cameras.front_view` names the straight-on cut-out the compare page's size view (`CameraSizeComparison`) draws to scale, with its outline crop in pixels. `scripts/camera-front-views.mjs` fills it: a photo qualifies when it has a transparent ground and its outline has the width-to-height ratio of the `Dimensions` spec (parsed by `lib/camera-dimensions.ts`) within 8%, which rejects angled shots. Without a front view on both cameras the size view renders nothing

### View Tracking
- `ViewTracker` component deduplicates via `sessionStorage` (once per session per resource)
- Renders null (no visual output)

### Ratings
- IP identified via `x-forwarded-for` → `x-real-ip` → "unknown"
- IP hashed with SHA-256 + salt (`RATE_HASH_SALT` env var)
- Upsert on submit, recalculates average on lens record

## Admin Portal

Role-protected admin at `/admin/*` for CRUD management of all entities. Admins are regular user accounts with role `admin` — there is no separate admin password.

### Auth Flow
- User accounts: PBKDF2 password hashing, email verification via Resend (`src/lib/user-auth.ts`)
- Email verification and password reset links carry a one-shot token; the database stores only its SHA-256 (`src/lib/one-shot-token.ts`), so a row read from `email_verification_tokens` or `password_reset_tokens` does not work as a link
- Session: stateless HMAC-signed token (`userId.expiresAt.keyTag.signature`, signed with `SESSION_SECRET`; `keyTag` is a short digest of the password hash, so a password change or reset ends every session) in HTTP-only cookie `user_session`, 30-day TTL
- `src/proxy.ts` redirects users without a `user_session` cookie away from `/admin/*` to `/login`; role is validated server-side (`/admin/login` just redirects to `/login`)
- API routes use `requireAdminAPI()` from `src/lib/admin-auth.ts`; pages use `requireAdmin()`
- Login rate limited: 10 req/60s (registration: 5 req/60s)

### Connected apps (OAuth)
- Another app reaches a member's kit through OAuth 2.0, authorization code with PKCE (S256), as a public client with no secret. Clients are a registry in `src/lib/oauth.ts` (today: `oni`), each tied to a loopback redirect, `http://127.0.0.1:<any port><its path>`
- `/oauth/authorize` is the consent screen. Signed out, it sends the visitor to `/login` or, with `screen_hint=signup`, `/register`, and `next` brings them back, through the verification email if need be. A request from an unknown client or to an unregistered address is answered on the page and never redirected
- Codes (2 minutes, single use) and tokens (`tldb_...`, no expiry date) are stored as SHA-256 only. A token ends when the app revokes it, the member disconnects the app on `/kit`, the password is reset, or it goes 12 months unused; `last_used_at` is refreshed at most once a day
- `/api/partner/v1` is called by an app's own code with `Authorization: Bearer`. A write carrying an `Origin` header is refused, responses are `private, no-store`, a 429 carries `Retry-After`, and `GET /kit` answers `If-None-Match` with 304. The objects are written out by hand in `partner-objects.ts` and never include what a member recorded about their copy (condition, price, serial number, notes). Changing or removing a field needs a `v2`
- These endpoints are called by programs, not browsers, which cannot answer a browser challenge, so the edge firewall lets a registered partner app through on `/api/partner/` and `/api/oauth/token|revoke`. A new partner app has to be added there. Like the other firewall rules it lives in Vercel, not in this repo
- `/privacy` states what the site stores, who else handles it, how long it is kept and what a connected app receives. A change to any of those (a new stored field, a new outside service, a new field in the partner objects) changes that page and its date in the same commit

### Admin Routes
| Route | Purpose |
|-------|---------|
| `/admin` | Dashboard (entity counts) |
| `/admin/{lenses,cameras,systems,collections,series}` | List table → `[id]/edit` form, `new` form |
| `/admin/compatibility` | Lens-camera compatibility (composite key, custom table) |
| `/admin/users` | User management (`[id]` detail page) |
| `/admin/pending-edits` | Review queue for user-submitted edits. A new lens or camera that may already be listed says so, and can be merged into the existing entry in place (tick what it takes, `lib/entity-merge.ts` rules, credited to the submitter); "Approve all" leaves those for a reviewer |
| `/admin/duplicates` | Flagged duplicate entities; `[id]` is the two-column merge review (keeper on the right, tick what to bring across; rules in `lib/entity-merge.ts`) |
| `/admin/recent-changes` | Recent revision activity |

### Admin API Routes
All under `/api/admin/`, session-protected (role `admin`):
- `GET/POST /api/admin/{lenses,cameras,systems,collections,series}` — list + create
- `GET/PUT/DELETE /api/admin/{lenses,cameras,systems,collections,series}/[id]` — read/update/delete
- `GET/POST/DELETE /api/admin/compatibility` — list/create/delete (composite key in body)
- Plus: `users`, `pending-edits`, `duplicates`, `revisions`, `recent-changes`, `tags`, `blocked-ips`, `price-classify`, `login`, `logout`

### Admin Components
- `AdminTable` — reusable searchable/paginated table with column config
- Entity forms (`LensForm`, `CameraForm`, `SystemForm`, `CollectionForm`, `SeriesForm`) — create/edit with auto-slug generation, validation, delete with confirmation
- `BulkLensActions` / `BulkCameraActions` — bulk operations on list pages
- `CollectionLensManager` / `SeriesLensManager` — add/remove lenses via search
- `MergeTable`: the field-by-field comparison shared by the duplicate merge page and the review queue's merge panel
- `CompatibilityForm` — lens/camera typeahead search to create compatibility entries
- `ImageUploader` — upload images to R2
- `ReportPanel` / `EditPageWithReport` — review user-submitted edits

## Environment Variables

```bash
DATABASE_URL=          # pgbouncer transaction pooler URL, port 6543 (required; see infra/db/README.md)
SESSION_SECRET=        # HMAC key for signing session tokens (required)
RATE_HASH_SALT=        # SHA-256 salt for IP hashing (required for ratings)
KV_REST_API_URL=       # Upstash Redis URL (required for rate limiting)
KV_REST_API_TOKEN=     # Upstash Redis token (required for rate limiting)
RESEND_API_KEY=        # Resend API key (verification emails)
RESEND_REPLY_TO=       # Optional: inbox that replies to transactional mail should reach
RESEND_FROM_EMAIL=     # From address for emails
APP_URL=               # Base URL for email links
AI_GATEWAY_API_KEY=    # Vercel AI Gateway key (/chat, price classification, DPReview dedupe/audit)
LISTING_CLASSIFIER_MODEL=  # Optional: override the model for every eBay LLM call, classifiers and keyword writer (default openai/gpt-6-luna)
JEV_SHADOW_RATE=       # Optional 0-1: share of entities also judged by the evaluation model as a recorded second opinion (default 0, off)
JEV_MODEL=             # Optional: the evaluation model used for that shadow (default typesafe-ai/jev)
CRON_SECRET=           # Bearer token protecting /api/cron/* endpoints
EBAY_APP_ID=           # eBay API credentials (price pipeline)
PARSE_API_KEY=         # KEH catalogue mirror (src/lib/keh.ts, /api/cron/keh-catalogue)
PUBLIC_API_ENABLED=    # "true" opens /api/v1, /api/mcp and /developers (src/proxy.ts)
CHAT_ENABLED=          # "false" turns the chat off: /api/chat and /chat 404, nav and footer hide it (src/proxy.ts)
EBAY_CERT_ID=
EBAY_CAMPAIGN_ID=      # eBay Partner Network campaign (affiliate links)
R2_ACCOUNT_ID=         # Cloudflare R2 (admin image uploads)
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET_NAME=
R2_PUBLIC_URL=
```

See `.env.example` for details. All env files are gitignored.

## Gotchas

- **pnpm only**: `preinstall` script rejects npm/yarn — always use `pnpm`
- **Comparison ordering**: `lensComparisons` enforces `lensId1 < lensId2` — always pass the smaller ID first
- **Local images gitignored**: `/public/images/lenses/` and `/public/images/cameras/` are in `.gitignore` — they come from a separate scraper
- **Security headers**: Comprehensive headers set in `next.config.ts` (HSTS, X-Frame-Options DENY, CSP-adjacent)
- **Raw specs JSON**: Hidden in production on camera detail pages (dev-only debug display)
- **Path alias**: `@/*` maps to `./src/*`
- **Sessions are stateless**: HMAC-signed tokens validated with `SESSION_SECRET`, no server-side session store; rotating the secret invalidates all sessions, and a password change or reset invalidates that account's sessions via the token's key tag
- **Next.js 16 proxy (not middleware)**: In Next.js 16, `middleware.ts` is replaced by `proxy.ts`. Always use `src/proxy.ts` — never create `middleware.ts`
- **Admin proxy**: `src/proxy.ts` only checks cookie existence (and enforces CSRF Origin checks on mutating `/api/*` requests, and 404s the developer surface and `/api/chat` when their env switches are off); full session + role validation happens in API routes and page helpers
- **Rate limiting off in dev**: limiters are no-ops when `NODE_ENV=development` (`src/lib/redis.ts` returns null)

# CLAUDE.md

Behavioral guidelines to reduce common LLM coding mistakes. Merge with project-specific instructions as needed.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:
```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

---

**These guidelines are working if:** fewer unnecessary changes in diffs, fewer rewrites due to overcomplication, and clarifying questions come before implementation rather than after mistakes.

@AGENTS.md
