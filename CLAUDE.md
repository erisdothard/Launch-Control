# Launch Control

This repo holds the Launch Control business: the marketing site (`web/`, 3D scrollytelling: ENGINE START
turns over a V8, scroll dives through the engine and launches into the content), the CRM (`crm/`) and the
lead gen worker (`tools/leadgen/`).

## The business (read before any sales, outreach or copy work)

Sources: Max's "Company Branding" email (2026-10-02), `web/src/content/site.ts`, `docs/agents/WHY.md`,
the Hyper Racer threads in Eris's Gmail. This repo is public: no client contacts, rates, invoices or lead data here.

- **What it is.** A business development firm that builds the commercial engine behind a company (CRM,
  website, lead gen, outreach) and then runs it with them. Not a marketing agency. Formula: find the
  market, find the people, build the system, contact them, track them, follow up, create opportunities.
- **Who.** Eris Dothard (technical: site, CRM, systems) and Maxwell Hartmann (business development, owns
  the client). Eris bills client build work through Syntra (syntraai.tech).
- **The proof: Hyper Racer USA**, the only paying client and the
  prototype. A race car maker (the X1) entering the US. We built its US site, CRM and event/inquiry forms,
  then extra scoped work such as the D1 deposit flow. Rates and invoices live in Eris's Gmail, never in this public repo.
  Max also runs its US sales and dealer/partner development. Launch Control is that model made repeatable.
- **Ideal client (Max's words).** A legitimate product, money to grow, no real business development team,
  doesn't know who to contact, leads scattered, weak follow-up, weak website. Motorsport/automotive first.
  Best fit: brands and makers selling a high-ticket product that need dealers, partners or buyers
  (Hyper Racer, and both warm Explee conversations fit this profile). Small single-site
  operators (sim racing, karting, HPDE) rarely fit the engagement size.
- **Pricing.** Consulting, scoped per client. Never lead with a price in outreach. Internal ranges from
  Max's Oct 2 "Company Branding" email (Eris's Gmail). Keep prices out of this public repo.
- **Sales status (Dec 7, 2026).** CRM cold email: 238 leads, 3 human replies, 0 deals, most of it to small
  operators. Only 7 manufacturer/parts leads ever emailed. The live conversations came via Explee.
  Current plan and evidence: `docs/plans/2026-12-sales-loop-handoff.md`.
- **What we make for a company (Eris, 2026-12-10).** For the companies we choose: a website and a proposal. Nothing else.
  The "concept" in the CRM code IS the website, not a sample or a first stage; after a yes only domain, hosting and form
  hookup remain. Don't add stages, builds or steps nobody asked for.
- **Rules for sales advice.** Cite the query, file, thread or URL behind every claim, and say plainly when
  something is a judgment call. Don't relitigate the Explee leads when the question is about the CRM.

## Layout

- `web/` Next.js 16 App Router app (pnpm, `src/`, Tailwind v4). Read `web/AGENTS.md` and the bundled
  docs in `web/node_modules/next/dist/docs/` before writing App Router code; this Next version
  differs from training data.
- `.ulpi/design/DESIGN.md` locked design language. `.ulpi/design/ignition-site.md` feature spec.
  Every colour, font, radius and duration must come from DESIGN.md. Re-read it before UI work.
- `docs/PLAN.md` architecture and phases. `docs/inspo/` reference board. `docs/review/` visual-gate captures.
- `tools/blender/` engine asset pipeline (inspect_engine.py, decimate.py, rig_bake.py, export.sh).
- `assets-src/` large source assets, git-ignored.

## Commands (run in `web/`)

Node 22 is required (`.node-version`); vitest 5 breaks on Node 20. If the shell default is 20,
prefix with `fnm exec --using=22`.

```bash
pnpm dev          # http://localhost:3100. Port 3000 belongs to another project; never use or kill it.
pnpm typecheck
pnpm lint
pnpm test         # vitest unit tests (engine kinematics, scroll map)
pnpm test:e2e     # Playwright, reuses the server on 3100
```

Debug URL params: `?debug` exposes `window.__lc.{setProgress,freezeTime,info}`; `?engine=placeholder|glb`;
`?fx=high|mid|low|off`; `?skip` bypasses the gate.

## Architecture rules

- ONE render loop: `src/lib/loop.ts` on `gsap.ticker` runs Lenis → ScrollTrigger → scrollState → R3F
  `advance`. The Canvas is `frameloop="never"`. Never add a second RAF or a non-zero `useFrame` priority
  (it silently takes over rendering).
- Per-frame values live in the mutable `scrollState` object, never React state.
- Crank angle is integrated (`phase += rpm * dt`), never scrubbed.
- Engine parts are driven by name through `src/lib/engine/engineContract.ts`. The placeholder and the
  glb must expose the same nodes.
- ALL copy lives in `src/content/site.ts` (zod-validated). Components contain zero literal strings.
- No `backdrop-filter` over the canvas. No `* { margin:0; padding:0 }`. No `cache: 'force-cache'`.
- Version asset filenames (`engine-v2.glb`); never overwrite an asset in place.

## Quality gates

- Visual changes: screenshot with Python Playwright (SwiftShader flags) via `__lc.setProgress`, compare
  against `docs/inspo/`, and run the consensus-reviewer before showing anything. Measure pixels when
  a heat or exposure ramp is disputed; camera distance confounds intensity.
- Memory: renderer RSS (not JS heap) flat across 3 full scroll loops.
- Credits: CC BY credits for the engine model and the audio stay in the footer.

## CRM access (for cloud sessions)

- The CRM has two logins, `maxwell@golaunchcontrol.com` (Max) and `eris@golaunchcontrol.com` (Eris). Both
  open the same CRM and the same data; there is no separate "Max's CRM".
- To sign in to the live CRM, read the password from Eris's Google Drive file "Launch Control CRM login
  (for Claude)" (Drive connector, file id `1OBKguPCbsekBj9uUP0tW0tlox_5i0APU`) and sign in at
  `/login` as `eris@golaunchcontrol.com`. Don't ask Eris for it. Never write the password into this
  repo: the repo is public. Never sign in as Max.
- Desktop sessions also have keys in `crm/.env.local` on Eris's Mac, which is not in git.
- To check a screen without a login, use the client demo at `demo.golaunchcontrol.com` (same code,
  demo data, signs itself in). It has no service key, so lead-page actions that check the team fail there.
- Supabase project `qpvqfbpibrqxuuwtkqdf` is the live CRM. Eris has given standing permission to read
  and write it for CRM work (2026-11-20); don't ask again, do show what a write will change.
- The lead gen worker runs on Railway from `main`. To confirm it restarted on new code, look for the
  new query in the Supabase API logs.

## Open

- Real engine asset (Track A). Source files exist in `assets-src/`; part separation and assembly not yet
  verified by this repo's pipeline.
- Lighthouse, tablet/mobile e2e, real-device test, Vercel deploy with live-URL verification.
- Vercel (team syntra-ai): one project per app from this repo, Root Directory `web` (golaunchcontrol.com)
  and `crm` (crm.golaunchcontrol.com). Deploy state shows on GitHub commit statuses.
