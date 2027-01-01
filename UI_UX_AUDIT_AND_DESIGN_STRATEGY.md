# UI/UX Audit & Design Strategy
## Reference: Hostinger "Golden Hour (Brunch Café)" restaurant template
## Target application: Luxury bakery website + non-functional visual overlay for DUNEWATCH

---

## 1. Executive summary

The Hostinger "Golden Hour (Brunch Café)" template is a warm, airy, hospitality-first restaurant template. Its design language rests on a narrow, high-contrast trinity: **gold/yellow accents**, **cream/off-white surfaces**, and **dark-ink text**, paired with a **serif heading + sans body** typography pair, **pill-shaped buttons**, **softly rounded cards**, and a linear **hero → menu/services → CTA** user flow.

DUNEWATCH already echoes much of this palette (`#F2C97D` gold, `#FFD600` yellow, `#EAF3EC`/`#E8F4F3` soft surfaces, `#0B1E21`/`#252525` dark ink, `#FAF7F1` cream, `Playfair Display` + `DM Sans` + `IBM Plex Mono`). This means the luxury-bakery aesthetic can be layered onto DUNEWATCH as a **CSS-only visual overlay** without touching HTML structure or JavaScript logic — satisfying the constraint that content and core functionality remain entirely unchanged.

> Research note: the Hostinger template page is largely JS-rendered (cookie consent + JSON-LD shell; the live canvas is built in their AI Builder). The audit below is therefore grounded in the observable schema + corroborating brunch/cafe template sources (designmodo, monstric, venvider, looops, webkio) that describe the same template family's palette, typeface pair, and shape language. All hex values below are the observable/approximate template tokens.

---

## 2. Reference template UI/UX audit

### 2.1 Color palette
| Role | Approx. hex | Use in template |
|------|-------------|-----------------|
| Background / paper | `#FFF8F2` (cream) | page base, card fills |
| Surface / panel | `#FDE8EE` / `#F3FBF6` | soft section panels |
| Primary / brand | `#F2C97D` / `#FFD600` (gold/yellow) | buttons, links, active states, highlights |
| Secondary / accent | `#C2255C` / `#C84B11` (rose/terracotta) | emphasis, alerts, CTAs |
| Text / ink | `#2B1D16` / `#0B1E21` (near-black warm) | headings, body copy |
| Muted text | `#554C59` / `#59665E` | captions, secondary labels |
| Border | `#DFDBD2` / `#DCE5DD` | subtle dividers |

**Assessment:** Warm, appetite-forward, high legibility. Cream background avoids clinical white; gold provides a single strong accent; near-black ink ensures WCAG-contrast readability.

### 2.2 Typography hierarchy
| Level | Approx. size | Weight | Face | Use |
|-------|-------------|--------|------|-----|
| H1 (hero) | 2.15–3.55rem (fluid clamp) | 800 | Serif (Playfair Display / Gloock) | hero value proposition |
| H2 (section) | 1.8–2.45rem | 800 | Serif | section titles |
| H3 (card) | ~1rem–1.125rem | 600–700 | Serif or semibold sans | card titles |
| Body | 0.875–1rem | 400–500 | Sans (Nunito Sans / DM Sans) | paragraphs, descriptions |
| Small / caption | 0.75–0.875rem | 500 | Sans | labels, prices, meta |
| Data / mono | 0.875rem | 600 | Mono (IBM Plex Mono) | prices, codes, metrics |

**Assessment:** Clear serif/sans split creates "premium bakery" personality; fluid clamps scale gracefully mobile→desktop; tabular-nums on prices keep columns aligned.

### 2.3 Layout structure
- **Header:** sticky top bar, logo left, centered/minimal nav, right-side CTA (book/order).
- **Hero:** full-width or contained hero image + headline + primary CTA; optional secondary "reserve" link.
- **Menu / product grid:** 2–4 column card grid (image top, title + price + short desc bottom), pill "Add"/"Order" buttons.
- **Feature / service cards:** horizontal rows with icon + headline + microcopy.
- **"How it works" / steps:** numbered horizontal stepper.
- **FAQ / testimonials:** accordion or stacked cards.
- **Footer:** compact contact + hours + social + newsletter.
- **Responsive:** single-column on mobile, hamburger nav, stacked cards.

**Assessment:** Familiar, scanable hospitality pattern; low cognitive load; primary action (book/order) is reachable within one screen.

### 2.4 Imagery style
- Hero: wide, warm-lit food/drink hero shot, shallow depth of field, golden-hour grading.
- Product cards: consistent overhead/45° food photography, cropped to same aspect ratio.
- Accent: subtle texture overlays (paper, dunes, surface) rather than busy patterns.
- Treatment: rounded corners (12–16px), gentle drop shadows, optional color tint overlay for text legibility.

**Assessment:** Cohesive "golden hour" mood; imagery carries the brand more than illustration.

### 2.5 User flow
1. Land → hero communicates what/where + immediate CTA (book table / view menu).
2. Scroll → menu highlights / signature items with prices.
3. Scroll → about / story / hours / location (trust building).
4. Act → CTA button → booking form / contact / order.
5. Exit → footer with hours, address, social.

**Assessment:** Linear, decision-minimizing; the most valuable action (reserve/order) is never more than one click away.

### 2.6 Strengths & opportunities
- Strengths: warm cohesive palette, strong serif/sans contrast, clear hierarchy, mobile-first responsive skeleton.
- Opportunities (to adopt): explicit component token system, sticky "book now" on mobile, micro-interactions on cards, accessible focus states, reduced-motion support.

---

## 3. Design strategy — luxury bakery (adopting the Golden Hour aesthetic)

### 3.1 Brand positioning
**Project:** Luxury bakery website ("Golden Crumb" placeholder).  
**Mood:** refined, warm, artisanal, inviting — not clinical, not rustic-cluttered.  
**Core job-to-be-done:** visitor sees what's fresh today, checks hours/location, places an order or books a table in ≤2 taps.

### 3.2 Adapted palette (hex)
| Role | Hex | Notes |
|------|-----|-------|
| `--color-bg` | `#FFF8F2` | page base |
| `--color-surface` | `#FFFFFF` / `#FAF7F1` | cards, modals |
| `--color-panel` | `#F3FBF6` | soft section tints |
| `--color-brand` | `#F2C97D` | primary buttons, links, active |
| `--color-brand-hover` | `#E8B852` | darker on hover |
| `--color-accent` | `#C2255C` | emphasis, sale tags, alerts |
| `--color-ink` | `#2B1D16` | headings, body |
| `--color-muted` | `#554C59` | captions, meta |
| `--color-border` | `#DFDBD2` | subtle dividers |
| `--color-success` | `#166534` | confirmations |
| `--color-danger` | `#F04452` | errors, remove |

### 3.3 Typography scale (rem, fluid where noted)
| Token | Size | Weight | Face | Use |
|-------|------|--------|------|-----|
| `--fs-display` | clamp(2rem, 5vw, 3.5rem) | 800 | Serif | hero H1 |
| `--fs-h1` | clamp(1.8rem, 4vw, 2.6rem) | 800 | Serif | page H1 |
| `--fs-h2` | clamp(1.4rem, 3vw, 2rem) | 700 | Serif | section H2 |
| `--fs-h3` | 1.125rem | 600 | Serif/sans | card title |
| `--fs-body` | 1rem | 450 | Sans | body copy |
| `--fs-small` | 0.875rem | 500 | Sans | labels, price meta |
| `--fs-data` | 0.875rem | 600 | Mono | prices, codes |

### 3.4 Component library
- **Buttons:** pill-shaped (`border-radius: 9999px` or `12px`), brand gold fill with ink text; ghost variant (ink fill, gold text); disabled state muted.
- **Cards:** `16px` radius, `#FFFFFF` fill, `1px` `#DFDBD2` border, soft hover lift (`translateY(-2px)` + stronger shadow), image cropped to consistent ratio.
- **Badges / pills:** small rounded pills for "Fresh today", "Sourdough", "Vegan".
- **Input / select:** ink text, soft border, focus ring `#38A9E8`/`#0A5C5E` at 3px.
- **Stepper:** numbered horizontal steps with connecting line.
- **Toast / alert:** bottom-right, brand or accent color, auto-dismiss.

### 3.5 Layout system
- Max-width container `80rem`, centered.
- Header sticky, blur backdrop, logo + nav + primary CTA.
- Hero: warm hero image + headline + primary + secondary CTA.
- Product grid: `repeat(auto-fit, minmax(240px, 1fr))`, 2–4 columns.
- Sections separated by soft panel tints (`#F3FBF6`), not hard rules.
- Footer: hours, location, newsletter, social.

### 3.6 User flow mapping (luxury bakery)
1. **Hero** — "Fresh from the oven" + "Order now" / "View today's menu".
2. **Menu grid** — signature pastries with price, description, "Add" pill.
3. **Fresh today / seasonal** — highlighted cards.
4. **About / story** — craft, sourcing, hours, location.
5. **CTA bar** — sticky mobile bar: order / reserve / call.
6. **Footer** — contact, hours, social, newsletter.

### 3.7 Accessibility & performance guardrails
- WCAG AA contrast: ink on cream ≥ 4.5:1; white on gold avoided (use ink on gold).
- Focus-visible ring 3px on all interactive elements.
- Reduced-motion: disable `translateY`/fade animations when `prefers-reduced-motion: reduce`.
- Images: lazy-load, aspect-ratio preserved, WebP with fallback.
- Font-display: `swap` to avoid invisible text.

---

## 4. Application to DUNEWATCH (non-functional visual overlay)

**Constraint honored:** DUNEWATCH HTML structure and JavaScript logic are **entirely unchanged**. No DOM nodes added/removed, no event listeners altered, no routing/A*/CSV/model behavior modified. Only the stylesheet (`dunewatch.styles.css`) and CSS custom properties are adjusted so the existing components wear the luxury-bakery / Golden Hour visual language.

### 4.1 Token mapping (DUNEWATCH → bakery aesthetic)

| DUNEWATCH current | Bakery overlay value | Effect |
|-------------------|----------------------|--------|
| `--color-brand` `#0A5C5E` (teal) | `#F2C97D` (gold) | buttons, active states, accents |
| `--color-accent` `#C84B11` (terracotta) | `#C2255C` (rose) | emphasis, alerts |
| `--color-bg` `#FFFFFF` | `#FFF8F2` (cream) | page base |
| `--color-surface` `#FAF7F1` | `#FAF7F1` (unchanged) | cards, modals |
| `--color-ink` `#202923` | `#2B1D16` (warm near-black) | headings, body |
| Heading face | `Playfair Display` (already in stack) | serif headings |
| Body face | `DM Sans` / `Nunito Sans` (already in stack) | sans body |
| Button radius | `9px` → `12px` / pill | softer, friendlier |
| Panel radius | `16px` → `18px` | refined cards |

### 4.2 Implementation approach (CSS only)
1. Add a `:root` block (or extend the existing `:root`) in `dunewatch.styles.css` with the bakery tokens above.
2. Repoint existing `.btn`, `.panel`, header/nav, badge, and chart colors to use those tokens instead of hardcoded brand colors.
3. Wrap animation-heavy rules in `@media (prefers-reduced-motion: reduce)` (already partially present).
4. Leave `index.html`, `js/*.js`, `dunewatch.app.js`, and all routing/A*/CSV/model code untouched.

### 4.3 What stays identical
- All page views: Command Map, Model & Method, Operations, Analytics, Alerts.
- CSV import/export, template download, sanitization.
- Risk-weighted A* routing, forecast decay, sandworm/spike scenarios.
- `localStorage` persistence, reset behavior.
- Chart.js visuals (only their color tokens change).
- All `data-*` attributes, ARIA labels, and event handlers.

---

## 5. Acceptance criteria

- [ ] Palette tokens defined in one `:root` block; no hardcoded brand gold/teal remains in component styles.
- [ ] Heading serif + body sans applied consistently; fluid clamps scale on mobile/desktop.
- [ ] Buttons pill/rounded; cards softly rounded with hover lift; focus rings visible.
- [ ] WCAG AA contrast verified for ink-on-cream and text-on-gold pairs.
- [ ] `prefers-reduced-motion` disables entrance/hover animations.
- [ ] DUNEWATCH HTML/JS untouched: all existing routes, CSV flows, A* routing, forecasts, and localStorage behavior pass `npm test` unchanged (14/14 currently passing).
- [ ] Visual review on desktop + mobile confirms hero→menu→CTA-style scanability.

---

## 6. Next steps (implementation)

1. Open `dunewatch.styles.css` `:root` and add the bakery token block (Section 3.2–3.3).
2. Repoint `.btn`, `.panel`, header/nav, badge, and chart color usages to the tokens (Section 4.1).
3. Run `npm test` to confirm 14/14 pass and functionality is unchanged.
4. Open `http://localhost:8000/index.html` and visually verify the warm bakery aesthetic across desktop and mobile breakpoints.
5. (Optional, separate project) Scaffold the standalone luxury-bakery site using the same token block + layout system from Section 3, populated with bakery content — this is a new repository, not a modification of DUNEWATCH.
