import assert from "node:assert/strict";
import { access, readFile, stat } from "node:fs/promises";
import test from "node:test";

test("public landing includes share metadata and the estimate landmark", async () => {
  const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");

  assert.match(html, /<link rel="canonical" href="https:\/\/ongim\.devfor\.link\/"/);
  assert.match(html, /property="og:title"/);
  assert.match(html, /property="og:description"/);
  assert.match(html, /property="og:image"/);
  assert.match(html, /https:\/\/ongim\.devfor\.link\/og-moving-service\.jpg/);
  assert.match(html, /<main/);
  assert.match(html, /id="estimate-flow"/);
});

test("public landing exposes truthful WebSite structured data", async () => {
  const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");

  assert.match(html, /<script type="application\/ld\+json">/);
  assert.match(html, /"@type": "WebSite"/);
  assert.match(html, /"name": "옮김"/);
  assert.match(html, /"url": "https:\/\/ongim\.devfor\.link\/"/);
  assert.match(html, /"description": "원룸, 가정, 보관, 소형 사무실 이사를 조건부터 확인하고 상담을 준비하세요\."/);
});

test("deployment exposes the landing through ongim.devfor.link on Traefik", async () => {
  const compose = await readFile(new URL("../compose.yaml", import.meta.url), "utf8");

  assert.match(compose, /traefik\.docker\.network:\s*traefik_default/);
  assert.match(compose, /Host\(`ongim\.devfor\.link`\)/);
  assert.match(compose, /traefik\.http\.routers\.ongim\.tls:\s*"true"/);
});

test("production mock API is reachable from the nginx container network", async () => {
  const compose = await readFile(new URL("../compose.yaml", import.meta.url), "utf8");
  const server = await readFile(new URL("../mock-api/server.mjs", import.meta.url), "utf8");

  assert.match(compose, /mock-api:[\s\S]*?environment:\s*\n\s*HOST:\s*0\.0\.0\.0/);
  assert.match(server, /const host = process\.env\.HOST \|\| "127\.0\.0\.1"/);
  assert.match(server, /server\.listen\(port, host/);
});

test("container build includes build-script inputs", async () => {
  const dockerfile = await readFile(new URL("../Dockerfile", import.meta.url), "utf8");
  const nginx = await readFile(new URL("../nginx.conf", import.meta.url), "utf8");

  assert.match(dockerfile, /COPY \.gitignore \.\//);
  assert.match(dockerfile, /COPY nginx\.conf/);
  assert.match(nginx, /Content-Security-Policy/);
  assert.match(nginx, /img-src 'self' data: blob:/);
  assert.match(nginx, /client_max_body_size 11m;/);
  assert.match(nginx, /X-Frame-Options/);
  assert.match(nginx, /X-Content-Type-Options/);
  assert.match(nginx, /error_page 404 \/404\.html/);
  assert.match(nginx, /location ~\* \\\.\(\?:css\|js(?:\|mjs)?\)\$/);
  assert.match(nginx, /expires 1y/);
  assert.match(nginx, /location = \/index\.html/);
  assert.match(nginx, /expires -1/);
});

test("production serves extensionless review and service detail routes", async () => {
  const nginx = await readFile(new URL("../nginx.conf", import.meta.url), "utf8");

  assert.match(nginx, /location \/reviews\/ \{[\s\S]*?try_files \$uri \$uri\.html =404/);
  assert.match(nginx, /location \/services\/ \{[\s\S]*?try_files \$uri \$uri\.html =404/);
  assert.doesNotMatch(nginx, /location \^~ \/(?:reviews|services)\//);
});

test("landing HTML is briefly cacheable while hashed assets retain their long cache lifetime", async () => {
  const nginx = await readFile(new URL("../nginx.conf", import.meta.url), "utf8");
  const indexLocation = nginx.match(/location = \/index\.html \{([\s\S]*?)\n  \}/)?.[1];
  const rootLocation = nginx.match(/location = \/ \{([\s\S]*?)\n  \}/)?.[1];

  assert.ok(indexLocation, "expected a dedicated /index.html cache policy");
  assert.ok(rootLocation, "expected a dedicated / cache policy");
  assert.match(indexLocation, /expires 5m/);
  assert.match(rootLocation, /expires 5m/);
  assert.doesNotMatch(indexLocation, /expires -1/);
  assert.doesNotMatch(rootLocation, /expires -1/);
  assert.match(nginx, /location ~\* \\\.\(\?:css\|js(?:\|mjs)?\)\$ \{[\s\S]*?expires 1y/);
});

test("deployment ships a branded recovery page for unknown URLs", async () => {
  const page = await readFile(new URL("../public/404.html", import.meta.url), "utf8");

  assert.match(page, /찾으시는 페이지를 찾지 못했어요/);
  assert.match(page, /href="\/#estimate-flow"/);
  assert.match(page, /href="\/favicon-ongim\.png"/);
  assert.match(page, /href="\/404\.css"/);
  assert.match(page, /src="\/mascot-ongim\.webp"/);
});

test("release instructions explain verification, build, and local static serving", async () => {
  const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");

  assert.match(readme, /npm test/);
  assert.match(readme, /npm run build/);
  assert.match(readme, /dist/);
  assert.match(readme, /http\.server|static server/i);
});

test("landing uses the navy and coral brand assets", async () => {
  const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");

  assert.match(html, /favicon-ongim\.png/);
  assert.match(html, /mascot-ongim\.webp/);
  assert.match(css, /#182B49/i);
  assert.match(css, /#F26A4F/i);
});

test("landing provides a keyboard skip link to its main content", async () => {
  const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");

  assert.match(html, /<a class="skip-link" href="#main-content">본문으로 건너뛰기<\/a>/);
  assert.match(html, /<main id="main-content" tabindex="-1">/);
  assert.match(css, /\.skip-link:focus/);
});

test("mobile hero keeps its Korean headline within a compact display scale", async () => {
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");

  assert.match(css, /@media \(max-width: 700px\)[\s\S]*?h1 \{ font-size: 1\.75rem; \}/);
});

test("mobile conversion links and FAQ summaries retain 44px touch targets", async () => {
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");

  assert.match(css, /\.service-grid a, \.policy a \{[^}]*min-height: 44px/);
  assert.match(css, /\.faq summary \{[^}]*min-height: 44px/);
});

test("header estimate CTA provides a brief, motion-reduced-friendly attention cue", async () => {
  const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");

  assert.match(html, /<a class="header-cta" href="#estimate-flow"><span>견적 시작<\/span><\/a>/);
  assert.match(css, /\.header-cta \{[^}]*background: conic-gradient\(from var\(--cta-ring-angle\)/);
  assert.match(css, /animation: header-cta-pulse 2\.4s var\(--ease-out\) 1\.2s 2, header-cta-ring 3\.2s linear infinite;/);
  assert.match(css, /@property --cta-ring-angle/);
  assert.match(css, /@keyframes header-cta-ring/);
  assert.match(css, /@keyframes header-cta-pulse/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.header-cta[^}]*animation: none;/);
});

test("landing explains the moving decision before asking for contact details", async () => {
  const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");

  for (const heading of [
    "내 상황에 맞는 이사",
    "비용을 바꾸는 조건",
    "이용 절차",
    "최근 작업 사례",
    "보장과 품질 기준",
    "자주 묻는 질문",
    "이사 전후에도 필요한 서비스",
  ]) {
    assert.match(html, new RegExp(heading));
  }

  assert.match(html, /class="header-cta" href="#estimate-flow"/);
  assert.match(html, /href="#estimate-flow"[^>]*>이사 견적 시작하기/);
  const hero = html.match(/<section class="hero"[\s\S]*?<\/section>/)?.[0];
  assert.ok(hero, "expected a hero section");
  assert.doesNotMatch(hero, /이사 견적 시작하기|button-primary/);
});

test("estimate flow gathers conditions before contact information", async () => {
  const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");
  for (const name of ["moveType", "moveSize", "origin", "destination", "moveDate", "name", "phone"]) {
    assert.match(html, new RegExp(`name="${name}"`));
  }
  assert.match(html, /aria-live="polite"/);
  assert.ok(html.indexOf('name="moveType"') < html.indexOf('name="phone"'));
  assert.match(html, /name="phone"[^>]*inputmode="tel"/);
  assert.ok(html.includes('pattern="01[0-9]-\\d{3,4}-\\d{4}"'));
});

test("estimate flow rejects identical locations and limits the move date to one year", async () => {
  const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");
  const app = await readFile(new URL("../src/app.js", import.meta.url), "utf8");

  assert.match(html, /id="move-date-error"/);
  assert.match(app, /syncDistinctAddressValidity/);
  assert.match(app, /const isFieldInvalid = \(field\) =>/);
  assert.match(app, /fieldsForStep\(step\)\.find\(isFieldInvalid\)/);
  assert.match(app, /출발지와 도착지는 서로 다른 위치/);
  assert.match(app, /dateInput\.min = toLocalISODate\(today\)/);
  assert.match(app, /dateInput\.max = toLocalISODate\(addOneCalendarYear\(today\)\)/);
});

test("estimate flow exposes recoverable error and completion states", async () => {
  const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");
  const app = await readFile(new URL("../src/app.js", import.meta.url), "utf8");

  assert.match(html, /id="form-status"[^>]*aria-live="polite"/);
  assert.match(html, /data-action="reset"/);
  assert.match(app, /aria-invalid/);
  assert.match(app, /견적 요청이 접수되었습니다\. 담당자가 확인 후 연락처로 견적금액을 안내/);
});

test("estimate flow checks eligibility without showing a mock price and keeps three exception paths", async () => {
  const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");
  const app = await readFile(new URL("../src/app.js", import.meta.url), "utf8");
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");

  assert.doesNotMatch(html, /id="estimate-preview"|모의 견적 금액|데모용 모의 금액/);
  assert.match(html, /id="estimate-exception"/);
  assert.match(html, /data-action="retry-check"/);
  assert.match(app, /fetch\("\/api\/estimates\/check"/);
  assert.doesNotMatch(app, /price\.min|price\.max|formatWon|showEstimatePreview/);
  assert.match(app, /showEstimateException\("date-unset"/);
  assert.match(app, /showEstimateException\("missing-address"/);
  assert.match(app, /showEstimateException\("network-failure"/);
  assert.match(css, /\.estimate-state/);
  assert.match(css, /background: #fff;/);
});

test("estimate completion promises review before a price is sent", async () => {
  const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");

  assert.match(html, /접수해주신 내용을 저희가 확인한 뒤, 남겨주신 연락처로 견적금액을 보내드리겠습니다/);
  assert.match(html, /견적 확인 중/);
  assert.match(html, /접수하신 순서대로 내용을 확인하고, 확인이 끝나는 대로 견적금액을 안내/);
});

test("photo upload exposes policy, thumbnail fallback, enlarged preview, delete, and retry", async () => {
  const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");
  const app = await readFile(new URL("../src/app.js", import.meta.url), "utf8");

  assert.match(html, /선택 · JPG·PNG·WebP·HEIC · 장당 10MB · 총 30MB · 최대 10장/);
  assert.match(html, /id="photo-preview"/);
  assert.match(app, /validatePhotoSelection\(photos, files\)/);
  assert.match(app, /dataset\.photoPreview/);
  assert.match(app, /dataset\.photoRetry/);
  assert.match(app, /dataset\.photoRemove/);
  assert.match(app, /previewStatus: "loading"/);
  assert.match(app, /photo\.previewStatus = "error"/);
  assert.match(app, /URL\.revokeObjectURL/);
  assert.match(app, /"x-upload-session": uploadSession/);
  assert.match(app, /photo\.discarded \|\| !photos\.includes\(photo\)/);
  assert.match(app, /estimateCheckRequest/);
  assert.match(app, /estimateDialog\?\.addEventListener\("cancel"/);
  assert.match(app, /estimateDialog\?\.addEventListener\("close", \(\) => \{[\s\S]*?clearPhotos\(\);/);
});

test("address and date fields stay read-only and open search or picker on click", async () => {
  const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");
  const app = await readFile(new URL("../src/app.js", import.meta.url), "utf8");

  assert.match(app, /const completedTarget = targetName/);
  assert.match(app, /completedTarget}Detail/);
  assert.match(app, /clearFieldError\(target\)/);
  assert.match(html, /id="move-date-display"[^>]*readonly/);
  assert.match(html, /id="origin"[^>]*readonly/);
  assert.match(html, /id="destination"[^>]*readonly/);
  assert.match(app, /dateDisplay\.addEventListener\("click", \(\) => openDatePicker\(\)\)/);
  assert.match(app, /openPostcode\(input\.name\)/);
  assert.match(app, /parseMoveDate\(dateDisplay\.value/);
});

test("estimate step transitions move keyboard focus to the new step", async () => {
  const app = await readFile(new URL("../src/app.js", import.meta.url), "utf8");

  assert.match(app, /const render = \(\{ focusStep = false \} = \{\}\)/);
  assert.match(app, /target\?\.focus\(\{ preventScroll: true \}\)/);
  assert.match(app, /field\.tabIndex >= 0/);
  assert.match(app, /render\(\{ focusStep: true \}\)/);
});

test("estimate step transitions do not delay the next input or animate the modal scroll", async () => {
  const app = await readFile(new URL("../src/app.js", import.meta.url), "utf8");
  const advanceStep = app.match(/const advanceStep = \(\) => \{([\s\S]*?)\n\};\n\nconst syncChoiceButtons/)?.[1];
  const scrollLatestPrompt = app.match(/const scrollLatestPrompt = \(\) => \{([\s\S]*?)\n\};\n\nconst advanceStep/)?.[1];

  assert.ok(advanceStep, "expected an estimate step transition function");
  assert.match(advanceStep, /current \+= 1/);
  assert.match(advanceStep, /render\(\{ focusStep: true \}\)/);
  assert.doesNotMatch(advanceStep, /setTimeout/);
  assert.doesNotMatch(advanceStep, /appendChat/);
  assert.doesNotMatch(advanceStep, /behavior:\s*"smooth"/);
  assert.ok(scrollLatestPrompt, "expected a modal prompt scrolling function");
  assert.match(scrollLatestPrompt, /behavior:\s*"instant"/);
  assert.doesNotMatch(scrollLatestPrompt, /behavior:\s*"smooth"/);
  assert.doesNotMatch(app, /detailInput\.scrollIntoView\([^)]*behavior:\s*"smooth"/);
});

test("estimate chat history keeps completed mascot questions without repeating the current bot prompt", async () => {
  const app = await readFile(new URL("../src/app.js", import.meta.url), "utf8");
  const messages = app.match(/const buildChatMessages = \(\) => \{([\s\S]*?)\n\};\n\nconst syncChatThread/)?.[1];

  assert.ok(messages, "expected a chat history builder");
  assert.match(messages, /current >= 1 && form\.elements\.moveType\.value/);
  assert.match(messages, /role: "bot", text: "어떤 이사를 준비하세요\?"/);
  assert.match(messages, /role: "bot", text: "짐은 어느 정도예요\?"/);
  assert.match(messages, /role: "bot", text: "출발지와 도착지를 알려주세요\. 주소 검색으로 고르면 됩니다\."/);
  assert.doesNotMatch(messages, /current === 0[\s\S]*?role: "bot"/);
});

test("estimate flow allows an undecided moving date without bypassing other conditions", async () => {
  const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");
  const app = await readFile(new URL("../src/app.js", import.meta.url), "utf8");

  assert.match(html, /name="dateUnknown"/);
  assert.match(app, /syncDateFlexibility/);
  assert.match(app, /안내받을 연락처를 알려주세요/);
});

test("estimate flow asks before restoring locally saved non-contact conditions", async () => {
  const app = await readFile(new URL("../src/app.js", import.meta.url), "utf8");

  assert.match(app, /const promptToRestoreDraft = async \(\) =>/);
  assert.match(app, /await openAlertDialog\(\{[\s\S]*?title: "작성 중인 견적이 있습니다"/);
  assert.match(app, /confirmLabel: "이어서 작성하기"/);
  assert.match(app, /cancelLabel: "삭제하기"/);
  assert.match(app, /if \(!shouldRestore\) \{\s*clearDraft\(\)/);
  assert.match(app, /restoreDraft\(draft\);\s*render\(\);\s*openEstimate\(\)/);
  assert.match(app, /draft\.currentStep = current/);
  assert.match(app, /sessionStorage/);
  assert.match(app, /localStorage/);
  assert.match(app, /moveType/);
  assert.match(app, /moveDate/);
  assert.doesNotMatch(app, /window\.confirm/);
  assert.doesNotMatch(app, /sessionStorage[\s\S]{0,500}phone/);
});

test("completion lets users copy or share only their moving conditions", async () => {
  const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");
  const app = await readFile(new URL("../src/app.js", import.meta.url), "utf8");

  assert.match(html, /data-action="copy-summary"/);
  assert.match(html, /data-action="share-summary"/);
  assert.match(html, /id="condition-summary"/);
  assert.match(app, /navigator\.clipboard\.writeText/);
  assert.match(app, /navigator\.share/);
  assert.match(app, /이사 조건 요약/);
  const summaryBuilder = app.match(/const buildConditionSummary = \(\) => \[([\s\S]*?)\n\]\.join/)?.[1];
  assert.ok(summaryBuilder, "expected a conditions-only summary builder");
  assert.doesNotMatch(summaryBuilder, /phone|elements\.name/);
});

test("production build ships a share image without development inspection code", async () => {
  const output = await readFile(new URL("../dist/app.js", import.meta.url), "utf8");
  await access(new URL("../dist/og-moving-service.svg", import.meta.url));
  await access(new URL("../dist/og-moving-service.jpg", import.meta.url));
  await access(new URL("../dist/favicon-ongim.png", import.meta.url));
  await access(new URL("../dist/mascot-ongim.webp", import.meta.url));
  assert.doesNotMatch(output, /MovingEstimate/);
});

test("production build exposes only the real public URL to search crawlers", async () => {
  const robots = await readFile(new URL("../dist/robots.txt", import.meta.url), "utf8");
  const sitemap = await readFile(new URL("../dist/sitemap.xml", import.meta.url), "utf8");

  assert.match(robots, /Sitemap: https:\/\/ongim\.devfor\.link\/sitemap\.xml/);
  assert.match(sitemap, /<loc>https:\/\/ongim\.devfor\.link\/<\/loc>/);
  assert.match(sitemap, /<loc>https:\/\/ongim\.devfor\.link\/privacy\.html<\/loc>/);
  assert.match(sitemap, /<loc>https:\/\/ongim\.devfor\.link\/about\.html<\/loc>/);
  assert.match(sitemap, /<loc>https:\/\/ongim\.devfor\.link\/terms\.html<\/loc>/);
  assert.match(sitemap, /<loc>https:\/\/ongim\.devfor\.link\/reviews<\/loc>/);
  assert.match(sitemap, /<loc>https:\/\/ongim\.devfor\.link\/notices<\/loc>/);
  assert.match(sitemap, /<loc>https:\/\/ongim\.devfor\.link\/services\/studio<\/loc>/);
  assert.doesNotMatch(sitemap, /강남/);
});

test("production build versions stylesheet and script URLs to avoid stale CDN assets", async () => {
  const output = await readFile(new URL("../dist/index.html", import.meta.url), "utf8");
  const app = await readFile(new URL("../dist/app.js", import.meta.url), "utf8");

  assert.match(output, /href="styles\.css\?v=[a-f0-9]{12}"/);
  assert.match(output, /src="app\.js\?v=[a-f0-9]{12}"/);
  assert.match(app, /\.\/estimate-policy\.mjs\?v=[a-f0-9]{12}/);
  assert.doesNotMatch(output, /__ASSET_VERSION__/);
  assert.doesNotMatch(output, /__APP_VERSION__/);
});

test("address step offers Kakao postcode search with a keyboard-safe in-page chooser", async () => {
  const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");
  const app = await readFile(new URL("../src/app.js", import.meta.url), "utf8");
  const nginx = await readFile(new URL("../nginx.conf", import.meta.url), "utf8");

  assert.doesNotMatch(html, /postcode\.v2\.js/);
  assert.match(html, /data-address-target="origin"/);
  assert.match(html, /data-address-target="destination"/);
  assert.match(html, /name="originDetail"/);
  assert.match(html, /name="destinationDetail"/);
  assert.match(html, /<dialog id="postcode-dialog"/);
  assert.match(app, /new window\.kakao\.Postcode/);
  assert.match(app, /const POSTCODE_SCRIPT_URL = "https:\/\/t1\.kakaocdn\.net\/mapjsapi\/bundle\/postcode\/prod\/postcode\.v2\.js"/);
  assert.match(app, /document\.createElement\("script"\)/);
  assert.match(app, /script\.async = true/);
  assert.match(app, /await loadPostcode\(\)/);
  assert.match(app, /originDetail/);
  assert.match(app, /destinationDetail/);
  assert.match(nginx, /https:\/\/t1\.kakaocdn\.net/);
});

test("SweetAlert2 is loaded only after an interaction without using native confirmation dialogs", async () => {
  const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");
  const app = await readFile(new URL("../src/app.js", import.meta.url), "utf8");

  assert.doesNotMatch(html, /sweetalert2\.all\.min\.js/);
  assert.match(app, /const SWEETALERT_SCRIPT_URL = "vendor\/sweetalert2\.all\.min\.js"/);
  assert.match(app, /const loadSweetAlert = \(\) =>/);
  assert.match(app, /await loadSweetAlert\(\)/);
  assert.match(app, /return undefined/);
  assert.doesNotMatch(app, /window\.confirm/);
});

test("modal and sticky navigation backdrops avoid expensive blur compositing", async () => {
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");

  assert.doesNotMatch(css, /backdrop-filter/);
  assert.match(css, /\.estimate-modal::backdrop \{[^}]*background: rgb\(24 43 73 \/ 0\.5\)/);
});

test("hero mascot does not keep animating after the page becomes idle", async () => {
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  const mascotRule = css.match(/\.hero-mascot \{([\s\S]*?)\n\}/)?.[1];

  assert.ok(mascotRule, "expected a hero mascot rule");
  assert.doesNotMatch(mascotRule, /animation:/);
  assert.doesNotMatch(css, /mascot-float/);
});

test("hero mascot stays within the initial-page image budget", async () => {
  const mascot = await stat(new URL("../public/mascot-ongim.webp", import.meta.url));
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");

  assert.ok(mascot.size <= 90 * 1024, `expected mascot ≤90 KiB, received ${mascot.size} bytes`);
  assert.match(css, /\.hero-mascot \{[^}]*height: auto;[^}]*aspect-ratio: 840 \/ 868;[^}]*object-fit: contain;/);
});

test("hero mascot selects an appropriately sized source and defers chat-only imagery", async () => {
  const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");
  const app = await readFile(new URL("../src/app.js", import.meta.url), "utf8");
  const mobileMascot = await stat(new URL("../public/mascot-ongim-560.webp", import.meta.url));
  const chatMascot = await stat(new URL("../public/mascot-ongim-420.webp", import.meta.url));

  assert.match(html, /class="hero-mascot reveal-scale"[^>]*srcset="mascot-ongim-420\.webp 420w, mascot-ongim-560\.webp 560w, mascot-ongim\.webp 840w"/);
  assert.match(html, /class="hero-mascot reveal-scale"[^>]*sizes="\(max-width: 700px\) 70vw, 420px"/);
  assert.match(html, /class="hero-mascot reveal-scale"[^>]*width="840"[^>]*height="868"/);
  assert.match(html, /class="chat-mascot" src="mascot-ongim-420\.webp"[^>]*loading="lazy"/);
  assert.match(app, /mascot\.src = "mascot-ongim-420\.webp"/);
  assert.match(app, /mascot\.loading = "lazy"/);
  assert.ok(mobileMascot.size < 32 * 1024, `expected mobile mascot <32 KiB, received ${mobileMascot.size} bytes`);
  assert.ok(chatMascot.size < 24 * 1024, `expected chat mascot <24 KiB, received ${chatMascot.size} bytes`);
});

test("landing footer and estimate consent expose the privacy policy", async () => {
  const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");
  const footer = html.match(/<footer class="site-footer"[\s\S]*?<\/footer>/)?.[0];
  const consentStep = html.match(/<fieldset data-step="4"[\s\S]*?<\/fieldset>/)?.[0];

  assert.ok(footer, "expected a site footer");
  assert.match(footer, /href="about\.html">회사 소개<\/a>/);
  assert.match(footer, /href="\/reviews">후기<\/a>/);
  assert.match(footer, /href="\/notices">공지<\/a>/);
  assert.match(footer, /href="terms\.html">이용약관<\/a>/);
  assert.match(footer, /href="privacy\.html">개인정보 처리방침<\/a>/);
  assert.ok(consentStep, "expected a contact and consent step");
  assert.match(consentStep, /name="consent"/);
  assert.match(consentStep, /href="privacy\.html"[^>]*>개인정보 처리방침<\/a>/);
  assert.doesNotMatch(consentStep, /<label class="check">[\s\S]*href="privacy\.html"[\s\S]*<\/label>/);
});

test("privacy policy page publishes collection rules and share metadata", async () => {
  const html = await readFile(new URL("../src/privacy.html", import.meta.url), "utf8");

  assert.match(html, /<title>개인정보 처리방침 \| 옮김<\/title>/);
  assert.match(html, /<link rel="canonical" href="https:\/\/ongim\.devfor\.link\/privacy\.html"/);
  assert.match(html, /property="og:title"/);
  assert.match(html, /property="og:description"/);
  assert.match(html, /property="og:url" content="https:\/\/ongim\.devfor\.link\/privacy\.html"/);
  assert.match(html, /<h1[^>]*>개인정보 처리방침<\/h1>/);
  for (const heading of ["처리 목적", "처리하는 개인정보", "보유 기간", "제3자 제공", "정보주체의 권리"]) {
    assert.match(html, new RegExp(heading));
  }
  assert.match(html, /<footer class="site-footer"/);
  assert.match(html, /href="\/"|href="index\.html"/);
});

test("privacy policy links keep 44px touch targets", async () => {
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");

  assert.match(css, /\.site-footer a \{[^}]*min-height: 44px/);
  assert.match(css, /\.consent-policy \{[^}]*min-height: 44px/);
});

test("deployment caches the privacy policy HTML briefly", async () => {
  const nginx = await readFile(new URL("../nginx.conf", import.meta.url), "utf8");
  const privacyLocation = nginx.match(/location = \/privacy\.html \{([\s\S]*?)\n  \}/)?.[1];

  assert.ok(privacyLocation, "expected a dedicated /privacy.html cache policy");
  assert.match(privacyLocation, /expires 5m/);
  assert.doesNotMatch(privacyLocation, /expires -1/);
});

test("production build versions the privacy policy stylesheet", async () => {
  const output = await readFile(new URL("../dist/privacy.html", import.meta.url), "utf8");

  assert.match(output, /href="styles\.css\?v=[a-f0-9]{12}"/);
  assert.doesNotMatch(output, /__ASSET_VERSION__/);
});

test("about page introduces the service and history without unverified claims", async () => {
  const html = await readFile(new URL("../src/about.html", import.meta.url), "utf8");

  assert.match(html, /<title>회사 소개 \| 옮김<\/title>/);
  assert.match(html, /<link rel="canonical" href="https:\/\/ongim\.devfor\.link\/about\.html"/);
  assert.match(html, /property="og:url" content="https:\/\/ongim\.devfor\.link\/about\.html"/);
  assert.match(html, /<h1[^>]*>회사 소개<\/h1>/);
  for (const heading of ["하는 일", "연혁", "운영 원칙"]) {
    assert.match(html, new RegExp(heading));
  }
  assert.match(html, /원룸·소형 이사/);
  assert.match(html, /가정 이사/);
  assert.match(html, /보관 이사/);
  assert.match(html, /소형 사무실 이사/);
  assert.match(html, /입주청소/);
  assert.match(html, /데모/);
  assert.doesNotMatch(html, /사업자등록/);
  assert.doesNotMatch(html, /보험금|보장액/);
  assert.match(html, /href="about\.html" aria-current="page">회사 소개<\/a>/);
  assert.match(html, /href="\/reviews">후기<\/a>/);
  assert.match(html, /href="\/notices">공지<\/a>/);
  assert.match(html, /href="terms\.html">이용약관<\/a>/);
  assert.match(html, /href="\/#estimate-flow"/);
});

test("terms page publishes service rules separately from the privacy policy", async () => {
  const html = await readFile(new URL("../src/terms.html", import.meta.url), "utf8");

  assert.match(html, /<title>이용약관 \| 옮김<\/title>/);
  assert.match(html, /<link rel="canonical" href="https:\/\/ongim\.devfor\.link\/terms\.html"/);
  assert.match(html, /property="og:url" content="https:\/\/ongim\.devfor\.link\/terms\.html"/);
  assert.match(html, /<h1[^>]*>이용약관<\/h1>/);
  for (const heading of ["목적", "서비스 내용", "견적·상담", "책임의 한계", "준거법"]) {
    assert.match(html, new RegExp(heading));
  }
  assert.match(html, /privacy\.html/);
  assert.doesNotMatch(html, /사업자등록/);
  assert.match(html, /href="terms\.html" aria-current="page">이용약관<\/a>/);
  assert.match(html, /href="\/reviews">후기<\/a>/);
  assert.match(html, /href="\/notices">공지<\/a>/);
  assert.match(html, /href="privacy\.html">개인정보 처리방침<\/a>/);
});

test("deployment caches about and terms HTML briefly", async () => {
  const nginx = await readFile(new URL("../nginx.conf", import.meta.url), "utf8");

  for (const path of ["about", "terms"]) {
    const location = nginx.match(new RegExp(`location = \\/${path}\\.html \\{([\\s\\S]*?)\\n  \\}`))?.[1];
    assert.ok(location, `expected a dedicated /${path}.html cache policy`);
    assert.match(location, /expires 5m/);
    assert.doesNotMatch(location, /expires -1/);
  }
});

test("production build versions about and terms stylesheets", async () => {
  for (const file of ["about.html", "terms.html"]) {
    const output = await readFile(new URL(`../dist/${file}`, import.meta.url), "utf8");
    assert.match(output, /href="styles\.css\?v=[a-f0-9]{12}"/);
    assert.doesNotMatch(output, /__ASSET_VERSION__/);
  }
});

test("reviews page lists demo work cases with date area service and verification metadata", async () => {
  const html = await readFile(new URL("../src/reviews.html", import.meta.url), "utf8");

  assert.match(html, /<title>후기·작업 사례 \| 옮김<\/title>/);
  assert.match(html, /<link rel="canonical" href="https:\/\/ongim\.devfor\.link\/reviews"/);
  assert.match(html, /property="og:url" content="https:\/\/ongim\.devfor\.link\/reviews"/);
  assert.match(html, /데모 콘텐츠/);
  assert.match(html, /고객 후기/);
  assert.match(html, /href="\/reviews\/family"/);
  assert.match(html, /서울 성동구 → 경기 하남시/);
  assert.match(html, /가정 이사/);
  assert.doesNotMatch(html, /★★|별점 4|평점 4|보험금/);
  assert.match(html, /href="\/reviews" aria-current="page">후기<\/a>/);
  assert.match(html, /href="\/notices">공지<\/a>/);
  assert.match(html, /header-cta" href="\/#estimate-flow"/);
});

test("review detail pages publish readable metadata without inventing testimonials", async () => {
  const html = await readFile(new URL("../src/reviews/family.html", import.meta.url), "utf8");

  assert.match(html, /<link rel="canonical" href="https:\/\/ongim\.devfor\.link\/reviews\/family"/);
  assert.match(html, /2026\.09\.10/);
  assert.match(html, /서울 성동구 → 경기 하남시/);
  assert.match(html, /가정 이사/);
  assert.match(html, /데모 콘텐츠/);
  assert.match(html, /고객 후기가 아니라/);
  assert.match(html, /href="\.\.\/styles\.css\?v=__ASSET_VERSION__"/);
  assert.match(html, /header-cta" href="\/#estimate-flow"/);
});

test("notices page shows an honest empty state without fake notices", async () => {
  const html = await readFile(new URL("../src/notices.html", import.meta.url), "utf8");

  assert.match(html, /<title>공지 \| 옮김<\/title>/);
  assert.match(html, /<link rel="canonical" href="https:\/\/ongim\.devfor\.link\/notices"/);
  assert.match(html, /등록된 공지가 없습니다/);
  assert.match(html, /class="empty-state"/);
  assert.doesNotMatch(html, /임시 공지|테스트 공지|Lorem/);
  assert.match(html, /href="\/notices" aria-current="page">공지<\/a>/);
  assert.match(html, /header-cta" href="\/#estimate-flow"/);
});

test("service detail pages explain scope process price factors and FAQ", async () => {
  for (const [slug, title] of [
    ["studio", "원룸·소형 이사"],
    ["family", "가정 이사"],
    ["storage", "보관 이사"],
    ["office", "소형 사무실 이사"],
  ]) {
    const html = await readFile(new URL(`../src/services/${slug}.html`, import.meta.url), "utf8");
    assert.match(html, new RegExp(`<title>${title} \\| 옮김</title>`));
    assert.match(html, new RegExp(`canonical" href="https://ongim\\.devfor\\.link/services/${slug}"`));
    for (const heading of ["적합한 상황", "서비스 범위", "가격에 영향을 주는 조건", "이용 절차", "자주 묻는 질문"]) {
      assert.match(html, new RegExp(heading));
    }
    assert.match(html, /href="\/#estimate-flow"/);
    assert.doesNotMatch(html, /보험금|보장액|인증서|고객만족도/);
  }
});

test("landing service cards link to service detail pages", async () => {
  const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");

  assert.match(html, /href="\/services\/studio">자세히 보기<\/a>/);
  assert.match(html, /href="\/services\/family">자세히 보기<\/a>/);
  assert.match(html, /href="\/services\/storage">자세히 보기<\/a>/);
  assert.match(html, /href="\/services\/office">자세히 보기<\/a>/);
});

test("page background uses ivory while estimate chat keeps lilac white and yellow surfaces", async () => {
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");

  assert.match(css, /--ivory:\s*#fffff0/i);
  assert.match(css, /body \{[^}]*background:\s*var\(--ivory\)/);
  assert.doesNotMatch(css, /body \{[^}]*radial-gradient/);
  assert.match(css, /dialog\.estimate-modal \{[^}]*background:\s*#ede7f6/);
  assert.match(css, /\.bot-bubble \{[^}]*background:\s*#fff/);
  assert.match(css, /\.user-bubble \{[^}]*background:\s*#fee500/);
  assert.match(css, /\.choice-row button::before \{[^}]*counter\(choice\)/);
});

test("deployment caches reviews notices and service HTML briefly", async () => {
  const nginx = await readFile(new URL("../nginx.conf", import.meta.url), "utf8");

  for (const path of ["reviews", "notices"]) {
    const htmlLocation = nginx.match(new RegExp(`location = \\/${path}\\.html \\{([\\s\\S]*?)\\n  \\}`))?.[1];
    const prettyLocation = nginx.match(new RegExp(`location = \\/${path} \\{([\\s\\S]*?)\\n  \\}`))?.[1];
    assert.ok(htmlLocation, `expected a dedicated /${path}.html cache policy`);
    assert.ok(prettyLocation, `expected a dedicated /${path} route`);
    assert.match(htmlLocation, /expires 5m/);
    assert.match(prettyLocation, /expires 5m/);
    assert.match(prettyLocation, new RegExp(`try_files /${path}\\.html =404`));
  }
  assert.match(nginx, /location \/reviews\/ \{[\s\S]*?expires 5m;[\s\S]*?try_files \$uri \$uri\.html =404/);
  assert.match(nginx, /location \/services\/ \{[\s\S]*?expires 5m;[\s\S]*?try_files \$uri \$uri\.html =404/);
});

test("production build versions reviews notices and nested page stylesheets", async () => {
  for (const file of ["reviews.html", "notices.html", "reviews/family.html", "services/studio.html"]) {
    const output = await readFile(new URL(`../dist/${file}`, import.meta.url), "utf8");
    assert.match(output, /href="(?:\.\.\/)?styles\.css\?v=[a-f0-9]{12}"/);
    assert.doesNotMatch(output, /__ASSET_VERSION__/);
  }
});

test("work case cards expose date area service type and verification metadata", async () => {
  const app = await readFile(new URL("../src/app.js", import.meta.url), "utf8");

  assert.match(app, /\$\{item\.date\} · \$\{item\.area\} · \$\{item\.service\}/);
  assert.match(app, /case-verification/);
  assert.match(app, /item\.verification/);
  assert.match(app, /`\/reviews\/\$\{item\.id\}`/);
});

test("local static server maps extensionless public routes to HTML files", async () => {
  const local = await readFile(new URL("../scripts/local.mjs", import.meta.url), "utf8");

  assert.match(local, /"\/reviews": "\/reviews\.html"/);
  assert.match(local, /"\/notices": "\/notices\.html"/);
  assert.match(local, /\\\/reviews\\\/\[A-Za-z0-9-\]\+/);
  assert.match(local, /\\\/services\\\/\[A-Za-z0-9-\]\+/);
});

test("trust bar reports three unverified operating facts with an explicit as-of date", async () => {
  const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");

  assert.match(html, /aria-label="운영 검증 상태"/);
  for (const item of ["운송 허가", "적재물 보험", "보상 기준"]) assert.match(html, new RegExp(item));
  assert.equal((html.match(/class="proof-status"/g) || []).length, 3);
  assert.match(html, /상태 기준일 2026\.09\.14/);
  assert.match(html, /확인되지 않은 허가·보험·보상 조건은 보장으로 표시하지 않습니다/);
});

test("Kakao consultation widget keeps an honest fallback into the saved web estimate", async () => {
  const html = await readFile(new URL("../src/index.html", import.meta.url), "utf8");
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");

  assert.match(html, /<details class="consult-widget">/);
  assert.match(html, /카카오 채널 URL이 확인되지 않아/);
  assert.match(html, /href="#estimate-flow">웹 견적 이어가기<\/a>/);
  assert.doesNotMatch(html, /pf\.kakao\.com|open\.kakao\.com/);
  assert.match(css, /\.consult-widget summary \{[^}]*min-height: 48px/);
  assert.match(css, /body\.modal-open \.consult-widget \{ display: none; \}/);
});
