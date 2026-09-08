# Moving Service MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and publish a responsive, static-first moving-service MVP that demonstrates the approved virtual IA, a condition-first estimate flow, SEO/OG metadata, and production asset hardening.

**Architecture:** Serve a static HTML landing page with page-specific metadata, semantic service content, and an accessible estimate wizard enhanced by a small vanilla JavaScript module. Keep source files readable in `src/`; generate a deployable `dist/` directory that minifies HTML/CSS/JS, removes source maps and development comments, and copies only public assets.

**Tech Stack:** Semantic HTML, CSS custom properties, vanilla JavaScript, Node.js built-in test runner, Node.js build script.

**Spec:** `docs/virtual-moving-service-ia.md`

## Global Constraints

- Target users: Seoul metropolitan area individuals, households, and small businesses; support studio, household, storage, and small-office moves.
- Public pages must retain semantic first-response HTML, canonical URL placeholders, per-page OG metadata, and accessible text.
- Estimate order: move type and size → region and schedule → review → contact and consent → confirmation.
- Contact details are collected only at the contact step; do not include real price, insurance, service-area, or response-time claims.
- Mobile touch targets are at least 44px; support 360px, 390px, and 430px widths.
- Build output must not publish source maps, development comments, secrets, or original full-resolution image assets.
- CSS/JS minification and JavaScript obfuscation are deterrents only; sensitive data remains server-side.

---

### Task 1: Initialize the MVP repository and static contract tests

**Files:**
- Create: `package.json`
- Create: `tests/site-contract.test.mjs`
- Create: `src/index.html`
- Create: `src/styles.css`
- Create: `src/app.js`
- Create: `scripts/build.mjs`
- Create: `.gitignore`

**Interfaces:**
- Consumes: `docs/virtual-moving-service-ia.md`
- Produces: `npm test` and `npm run build`; `dist/index.html`, `dist/styles.css`, `dist/app.js`

- [ ] **Step 1: Write the failing static contract test**

Create `tests/site-contract.test.mjs` using `node:test` and `node:assert/strict`. It must read `src/index.html` and assert that it contains a canonical link, `og:title`, `og:description`, `og:image`, a `main` landmark, and an element with `id="estimate-flow"`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test tests/site-contract.test.mjs`

Expected: FAIL because `src/index.html` does not exist.

- [ ] **Step 3: Add minimal runnable project files**

Create `package.json` with `test` set to `node --test` and `build` set to `node scripts/build.mjs`. Create the minimal source HTML, stylesheet, JavaScript module, build script, and `.gitignore` entries for `dist/`, `node_modules/`, and source maps. HTML includes all metadata asserted in Step 1.

- [ ] **Step 4: Run tests and build**

Run: `npm test && npm run build`

Expected: all Node tests pass; `dist/` contains only deployable HTML, CSS, and JS files.

- [ ] **Step 5: Commit checkpoint**

Run: `git add package.json .gitignore scripts src tests docs/superpowers/plans/2026-09-08-moving-service-mvp.md && git commit -m "chore: bootstrap moving service MVP"`

### Task 2: Build the static-first moving-service landing page

**Files:**
- Modify: `src/index.html`
- Modify: `src/styles.css`
- Modify: `tests/site-contract.test.mjs`

**Interfaces:**
- Consumes: page hierarchy from `docs/virtual-moving-service-ia.md`
- Produces: semantic landing sections and anchor navigation that JS can leave functional without loading

- [ ] **Step 1: Write failing content-structure tests**

Extend `tests/site-contract.test.mjs` to require visible headings or labelled sections for services, estimate factors, process, recent cases, guarantee policy, FAQ, and next-step services. Assert the primary estimate CTA links to `#estimate-flow`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test tests/site-contract.test.mjs`

Expected: FAIL because the starter page lacks the required sections.

- [ ] **Step 3: Implement the page hierarchy**

Use semantic `header`, `nav`, `main`, `section`, `article`, `footer`, headings, lists, and buttons. Create content for the four priority move situations, price-influencing factors, six-step process, verified-case placeholders, policy summary with no unverified claims, FAQ, and cleaning/internet/rental expansion. Keep every CTA focused on estimate start.

- [ ] **Step 4: Run tests and inspect the generated page**

Run: `npm test && npm run build`

Expected: all tests pass; generated `dist/index.html` contains the public metadata and semantic content.

- [ ] **Step 5: Commit checkpoint**

Run: `git add src/index.html src/styles.css tests/site-contract.test.mjs && git commit -m "feat: add moving service landing page"`

### Task 3: Add the accessible condition-first estimate wizard

**Files:**
- Modify: `src/index.html`
- Modify: `src/app.js`
- Modify: `src/styles.css`
- Modify: `tests/site-contract.test.mjs`

**Interfaces:**
- Consumes: `#estimate-flow` form and its named inputs
- Produces: `window.MovingEstimate` with `getState()`, `goToStep(step)`, and `reset()` for browser-level inspection

- [ ] **Step 1: Write failing wizard contract tests**

Extend the static contract test to require fields named `moveType`, `moveSize`, `origin`, `destination`, `moveDate`, `name`, `phone`, plus a progress indicator with `aria-live`. Assert contact fields appear after the condition fieldsets in markup.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test tests/site-contract.test.mjs`

Expected: FAIL because the starter form does not contain the complete estimate contract.

- [ ] **Step 3: Implement the wizard behavior**

Create five fieldsets matching the estimate order. Use native controls and explicit labels; disable forward progress until each required condition is valid; preserve entered values when moving back; show field-local error text; render a non-submitting confirmation view; expose the `MovingEstimate` inspection API. Do not send or store contact data.

- [ ] **Step 4: Run tests and build**

Run: `npm test && npm run build`

Expected: the static contract passes and the deployable wizard script contains no source map reference.

- [ ] **Step 5: Commit checkpoint**

Run: `git add src/index.html src/app.js src/styles.css tests/site-contract.test.mjs && git commit -m "feat: add condition-first estimate wizard"`

### Task 4: Add production hardening and sharing assets

**Files:**
- Modify: `scripts/build.mjs`
- Modify: `src/index.html`
- Modify: `src/styles.css`
- Create: `public/og-moving-service.svg`
- Modify: `tests/site-contract.test.mjs`

**Interfaces:**
- Consumes: source files in `src/` and `public/`
- Produces: a clean `dist/` directory with minified assets and `dist/og-moving-service.svg`

- [ ] **Step 1: Write failing build-output tests**

Extend `tests/site-contract.test.mjs` to execute `node scripts/build.mjs` and assert that `dist/index.html` references the canonical OG image, `dist/og-moving-service.svg` exists, no `*.map` file exists under `dist/`, and output JavaScript does not contain the development inspection API name.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test tests/site-contract.test.mjs`

Expected: FAIL because the build does not yet copy the OG asset or strip development-only API code.

- [ ] **Step 3: Implement the production build**

Make `scripts/build.mjs` recreate `dist/`, copy public assets, remove HTML/CSS/JS comments and excess whitespace without changing semantic content, remove the development-only `window.MovingEstimate` block in build output, and fail if source maps or `.env` content would be copied. Use the generated OG image from `public/` in the source metadata.

- [ ] **Step 4: Run tests and build**

Run: `npm test && npm run build && find dist -type f | sort`

Expected: tests pass; output lists `index.html`, `styles.css`, `app.js`, and `og-moving-service.svg` only.

- [ ] **Step 5: Commit checkpoint**

Run: `git add public scripts src tests && git commit -m "build: harden production assets"`

### Task 5: Visual, accessibility, and release verification

**Files:**
- Modify: `README.md`
- Modify: `docs/virtual-moving-service-ia.md`

**Interfaces:**
- Consumes: generated `dist/` site
- Produces: run instructions and checked delivery criteria

- [ ] **Step 1: Write the failing release-documentation test**

Extend `tests/site-contract.test.mjs` to require `README.md` to document `npm test`, `npm run build`, and local static serving of `dist/`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test tests/site-contract.test.mjs`

Expected: FAIL because `README.md` does not exist.

- [ ] **Step 3: Add delivery instructions and QA checklist**

Create `README.md` with setup-free Node commands, static-server instructions, and the deployment hardening limits. Add a QA checklist to the IA doc for 360px, 390px, 430px, keyboard flow, error feedback, and OG preview validation.

- [ ] **Step 4: Run complete verification**

Run: `npm test && npm run build && git diff --check`

Expected: tests pass, build succeeds, and `git diff --check` reports no whitespace errors.

- [ ] **Step 5: Commit checkpoint and push**

Run: `git add README.md docs/virtual-moving-service-ia.md tests/site-contract.test.mjs && git commit -m "docs: add moving service delivery checklist" && git push -u origin main`
