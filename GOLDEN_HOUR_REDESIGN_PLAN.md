# DUNEWATCH — Golden Hour Editorial Design System
## Strategy & Technical Implementation Plan

**Repository:** `https://github.com/sharmish108-coder/Dunesday.git`  
**Objective:** Transition the current interface to a flat, sunlit, sophisticated "Golden Hour" editorial design system while maintaining strict functional parity for all core features (A* routing, reactive state management, CSV processing, Command Map / Analytics / Alerts / Operations / Model & Method tabs).

---

## 1. Executive Summary

The redesign replaces the existing teal/green palette and elevated-card aesthetic with a warm, editorial, flat "Golden Hour" system inspired by desert light at sunrise/sunset. All layout, structure, and JavaScript behavior remain unchanged; only CSS custom properties, component markup (header/footer), and presentational classes are modified. No logic in `js/` or `backend/` is touched, guaranteeing functional parity.

---

## 2. Visual Identity & Color Theory

### 2.1 Design Principles
- **Flat design language:** No heavy drop shadows, no `!important` overrides, minimal elevation via subtle borders and tonal backgrounds only.
- **Hairline dividers:** 1px `#DDD3C2` borders for structure instead of box-shadow separation.
- **Sunlit surfaces:** Warm desert cream canvas with tonal panel splits in muted oasis sage.
- **CTA emphasis:** Spice orange for actions; sun ochre for active/selected states.

### 2.2 Color Token System (CSS Custom Properties)

| Token | Hex | Role |
|-------|-----|------|
| `--gh-canvas` | `#FAF5EC` | Page background / canvas |
| `--gh-ink` | `#1F1914` | Headings, wordmark, primary text |
| `--gh-body` | `#6B5F52` | Body text, UI element labels |
| `--gh-spice` | `#D96B27` | Primary CTAs, active buttons |
| `--gh-ochre` | `#EFC851` | Active states, highlights |
| `--gh-sage` | `#6F8773` | Feature panel splits, secondary accents |
| `--gh-divider` | `#DDD3C2` | 1px hairline structural dividers |
| `--gh-surface` | `#FFFFFF` | Card/paper surfaces (subtle contrast vs canvas) |

### 2.3 Implementation in `:root`

Add these variables to `:root` in `dunewatch.styles.css`, replacing the existing green/teal/yellow set:

```css
:root {
  --gh-canvas: #FAF5EC;
  --gh-ink: #1F1914;
  --gh-body: #6B5F52;
  --gh-spice: #D96B27;
  --gh-ochre: #EFC851;
  --gh-sage: #6F8773;
  --gh-divider: #DDD3C2;
  --gh-surface: #FFFFFF;
  --font-heading: "Space Grotesk", "Avenir Next", "Segoe UI", sans-serif;
  --font-body: "DM Sans", "Avenir Next", "Segoe UI", sans-serif;
  --font-metrics: "IBM Plex Mono", "SFMono-Regular", Menlo, Consolas, monospace;
  color-scheme: light;
}
```

---

## 3. Typography System

### 3.1 Font Stack & Weights

| Element | Font Family | Weight | Tracking | Case | Usage |
|---------|-------------|--------|----------|------|-------|
| Headings / Wordmark | Space Grotesk | Heavy (800) | `-0.02em` tight | lowercase | Brand wordmark, section headings |
| Body / UI Elements | DM Sans | 400–500 | default | sentence | Body copy, labels, form text |
| Metrics / Micro-labels | IBM Plex Mono | 500 | `0.05em` increased | uppercase | Risk scores, timestamps, cell keys |

### 3.2 CSS Implementation

```css
/* Typography utilities — applied via Tailwind arbitrary values or utility classes */
.text-heading { font-family: var(--font-heading); font-weight: 800; letter-spacing: -0.02em; text-transform: lowercase; }
.text-body    { font-family: var(--font-body); font-weight: 450; }
.text-metrics { font-family: var(--font-metrics); font-weight: 500; letter-spacing: 0.05em; text-transform: uppercase; }
```

---

## 4. Component & Layout Architecture

### 4.1 Header — Single-Row Cream Bar

Structure (top to bottom, single flex row):

```
[dune/sun icon] [dunewatch wordmark (lowercase)]   [centered nav tabs]   [status badge] [Reset Demo ↗ pill CTA]
```

- **Background:** `#FAF5EC` (cream canvas), flat — no shadow, 1px `#DDD3C2` bottom hairline only.
- **Wordmark:** lowercase `dunewatch`, Space Grotesk Heavy, tracking tight, ink color.
- **Icon:** sun/dune SVG inline before the wordmark.
- **Navigation:** centered tab pills (Command Map, Analytics, Alerts, Operations, Model & Method), flat, hairline-bordered, DM Sans.
- **Status badge:** right-aligned before CTA, small rounded pill, sage/ochre tone.
- **CTA:** `Reset Demo ↗` outlined pill-shaped button, spice-orange border/text, hover fills spice orange.

### 4.2 Footer — Three-Tier Construction

```
┌─────────────────────────────────────────────────────────────────┐
│ TIER 1 — 1px hairline top border, 3-column grid                │
│                                                                 │
│  [Brand + tagline + location]   [COMMAND DECK nav]   [PROTOCOL  │
│   dunewatch                     Command Map          & DATA    │
│   Environmental threat...       Analytics            links ↗   │
│   Sector 4                      Alerts               ↗          │
│                                   Operations              ↗      │
│                                   Model & Method          ↗      │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
│ TIER 2 — edge-to-edge, oversized lowercase butter-ochre        │
│              "dunewatch." wordmark centered                    │
└─────────────────────────────────────────────────────────────────┘
│ TIER 3 — utility bar                                           │
│  © 2027 DUNEWATCH · Arrakis Pulse   |   UPPERCASE TAGLINE   |   Back to the surface ↑ │
└─────────────────────────────────────────────────────────────────┘
```

**Tier 1 (3-column grid):**
- Column 1 — Brand (`dunewatch` wordmark), tagline, location (Sector 4).
- Column 2 — "COMMAND DECK" heading (uppercase, metrics font), navigation links (Command Map, Analytics, Alerts, Operations, Model & Method).
- Column 3 — "PROTOCOL & DATA" heading (uppercase, metrics font), links each with `↗` external indicator.

**Tier 2 (Brand Mark):** Edge-to-edge full-width band; oversized lowercase `dunewatch.` in butter-ochre (`#EFC851`), Space Grotesk Heavy.

**Tier 3 (Utility Bar):** Three-slot flex row:
- Left: `© 2027 DUNEWATCH · Arrakis Pulse`
- Center: uppercase tagline (DM Sans, tracking wide)
- Right: `Back to the surface ↑` smooth-scroll link

---

## 5. Flat Design Enforcement

### 5.1 Remove Heavy Shadows
Replace all `box-shadow` and `shadow-*` utilities with:
- 1px `#DDD3C2` hairline borders
- Tonal surface backgrounds (`#FFFFFF` vs `#FAF5EC`)
- Subtle hover transitions (background color only)

### 5.2 Remove `!important`
Audit `dunewatch.styles.css` and strip all `!important` declarations. Rely on CSS specificity and source order instead.

### 5.3 Panel Surfaces
Panels use `--gh-surface` (`#FFFFFF`) fill with 1px `--gh-divider` border, 16px radius, no shadow.

---

## 6. Technical Roadmap (Implementation Order)

| Phase | Task | File(s) | Functional Parity Risk |
|-------|------|---------|------------------------|
| 1 | Add Golden Hour color tokens to `:root` | `dunewatch.styles.css` | None |
| 2 | Strip `!important` and heavy shadows | `dunewatch.styles.css` | None |
| 3 | Rebuild header markup (single row, wordmark, nav, badge, CTA) | `index.html` | None (IDs/aria preserved) |
| 4 | Rebuild footer markup (3 tiers: grid, wordmark, utility) | `index.html` | None |
| 5 | Apply flat panel/button styles + typography utilities | `dunewatch.styles.css` | None |
| 6 | Update Tab/Active state colors (spice/ochre) | `dunewatch.styles.css` | None |
| 7 | Run `npm test` + visual smoke test | — | Verification |

### 6.1 Preserved Element Contracts
The following must keep their IDs, `aria-*` attributes, and JS event bindings so functionality is unchanged:
- `#tabMap`, `#tabAnalytics`, `#tabAlerts`, `#tabOperations`, `#tabModel`
- `#btnSound`, `#btnLiveToggle`, `#liveDot`, `#liveLabel`
- `#dataImportPanel`, `#mapHero`, all `#view*` containers
- All `data-analytics-cell`, `role`, `aria-live`, `aria-pressed` attributes

---

## 7. Verification Criteria

- [ ] `npm test` passes (14/14 existing unit tests)
- [ ] No `!important` remains in `dunewatch.styles.css`
- [ ] No `box-shadow`/`shadow-*` heavy elevations remain
- [ ] Header renders as single cream row with lowercase `dunewatch` wordmark
- [ ] Footer renders three tiers (grid / oversized wordmark / utility bar)
- [ ] All tabs and CTA buttons remain clickable and stateful
- [ ] Canvas color `#FAF5EC` visible as page background

---

## 8. Out of Scope (No Functional Changes)

- `js/main.js`, `js/model.js`, `js/csv.js`, `js/routing.js`, `js/state.js`, `js/ui.js`, `js/render.js`, `js/map-renderer.js`, `js/track2/*` — untouched
- `backend/` — untouched
- A* routing algorithm, CSV import/export parsing, reactive `localStorage` state — untouched
- Tab switching logic and view visibility — untouched
