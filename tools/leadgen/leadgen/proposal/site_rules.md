# Build a site that's approved on the first try

The site rules the page writer works under (leadgen/proposal/page.py loads this file). Distilled from
the concept pages the owner approved. He judges on his phone, by eye. Every rule below exists because
he rejected a page that broke it.

## What the approved pages did

- A full-bleed photo of the shop's real sign. A huge slab headline sits over it, beside a recreation
  of their yard sign.
- A huge blackletter masthead and a client's real quote as the H1.
- Their own herd photo, full-bleed. A giant word from their logo stands behind the animals, using a
  sky-cut copy of the photo.
- A drawn service-manual car with their name on the door. Callouts map to the real service list.
- Built around the owner's real magazine cover, in her own site colors, with tight spacing.

**Rejected, and why:**
- "Horrible all around": dark green, with a traced script laid over a fading portrait.
- A made-up purple palette and too much white space.
- Plain, restrained pages: "AI".
- Anything with blurry photos: "hate the blurry images".

## 1. Inventory before design

Before writing any CSS, list from the material you are given:

- **Real artifacts:** sign, logo, building, vehicles, uniforms, press covers, old ads, founding story,
  owner quotes, client letters.
- **Brand colors,** taken from their logo, sign and site (the direction gives the ones already read).
- **Every usable photo,** with its real pixel size. Use their real photos, never stock.
- **The facts:** phone, address, hours, people and their roles, services, insurance, dates, quotes.
  Each one comes from a page or the brief.

## 2. Pick the concept: one big real gesture on the first screen

- The first screen commits to ONE large thing taken from the business. That means their sign, their
  name from their logo, their best photo full-bleed, or their press cover. Draw or recreate it at scale
  (in HTML and CSS) if the photo is weak.
- A themed metaphor is fine when it is fed by real facts (the newspaper, the service manual, the repair
  order). An empty theme, or a "clean minimal" page, reads as AI.
- **One design per business,** built to the standard of the approved pages above.
- Don't open on "headline + subcopy + two buttons on a flat color panel with a diagram".

## 3. Color: theirs, not ours

- The palette comes from the business's own brand. Darken their colors as needed to pass text contrast
  (4.5:1).
- Never invent a palette. AI defaults are banned: purple/indigo gradients, near-black with one red
  accent, and cream with a high-contrast serif *when it isn't their brand*.

## 4. Type

- One pairing per business, chosen for this business. Use only the self-hosted families you are given.
- **Never use these AI-default fonts:** Inter, Roboto, Geist, Space Grotesk, Poppins, Montserrat,
  Playfair, Newsreader, Fraunces, Bebas, Courier Prime, JetBrains Mono, DM Sans, Instrument Serif,
  Bricolage, IBM Plex.
- Self-hosted woff2 files only, never a font service.
- Match the business's own lettering when it has some (an inscriptional capital like Cinzel for a
  Trajan-style mark, a slab serif for a slab sign).

## 5. Copy: their words only

- Every fact and sentence must trace to a page on their site, a page you were given, or the brief.
  Never invent a line, a statistic or a review. When unsure, cut it.
- **No time or speed claims anywhere:** "fast", "quick", "same day", "in one visit", "almost
  immediately", "long-term", durations or response times. If their sentence carries one, trim it out.
- Use their real quotes as headlines when they're strong (a client letter).
- No disclaimer, "concept", "draft", "demo" or "made by" wording anywhere on the page. It reads as their
  own site.

## 6. Images: never blurry

- Never display a photo wider than its file's real pixels. On phones, a photo needs 2x its CSS width.
- Low-res photos have already been sharpened where possible; you are given each file's real size. Size
  every placement to it.
- Use explicit `width` and `height`, and lazy loading below the fold.
- **The photo rule: a real photo on the first screen.** When a business has no photo big enough to
  carry the first screen, recreate their real sign or mark at scale. A logo beside a headline is a
  fallback, never the goal.
- Before using a photo, check that it is current (a roadside sign can still list people who have left).

## 7. Spacing and layout

- Keep spacing tight. Cap section padding at about 4rem, with no empty bands. Don't use half-empty
  color columns as decoration.
- Vary section structure; not every section should be heading-then-grid.
- **Banned:**
  - tracked all-caps eyebrow labels above headings
  - "01 / 02" section numbers
  - a 1px box around every group, or hairlines under every row
  - stamps, tape or rotation, unless taken from a real artifact
  - icon-card grids
  - mono or typewriter body text
  - glass
  - emoji
- Use a phone call bar on mobile, a click-to-call header button, and tap targets of 44px or more.

## 8. QA

The server renders the page at 390x844 (3x) and 1440x900 and checks it. It must report 0 sideways
overflow, 0 broken images, 0 SOFT images (a file with fewer pixels than the place it fills), 0 console
errors, and no empty band. A reviewer then looks at every slice, phone first, against the rules above.
