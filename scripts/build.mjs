import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";

const root = new URL("..", import.meta.url);
const source = new URL("../src/", import.meta.url);
const output = new URL("../dist/", import.meta.url);

const compact = (content) => content
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/\s{2,}/g, " ")
  .trim();

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });

const styles = await readFile(new URL("styles.css", source), "utf8");
const stylesheetVersion = createHash("sha256").update(compact(styles)).digest("hex").slice(0, 12);
const app = await readFile(new URL("app.js", source), "utf8");
const productionApp = app.replace(/window\.MovingEstimate\s*=\s*\{[\s\S]*?\};/, "");
const appVersion = createHash("sha256").update(compact(productionApp)).digest("hex").slice(0, 12);

for (const file of ["index.html", "privacy.html", "about.html", "terms.html", "styles.css", "app.js", "work-cases.mjs"]) {
  let content = await readFile(new URL(file, source), "utf8");
  if (file.endsWith(".html")) content = content.replaceAll("__ASSET_VERSION__", stylesheetVersion).replaceAll("__APP_VERSION__", appVersion);
  if (file === "app.js") content = productionApp;
  await writeFile(new URL(file, output), compact(content));
}

const publicDir = new URL("../public/", import.meta.url);
try {
  await cp(publicDir, output, { recursive: true });
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

await readFile(join(root.pathname, ".gitignore"), "utf8");
