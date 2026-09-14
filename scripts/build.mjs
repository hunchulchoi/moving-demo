import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = new URL("..", import.meta.url);
const source = new URL("../src/", import.meta.url);
const output = new URL("../dist/", import.meta.url);
const sourceRoot = fileURLToPath(source);

const compact = (content) => content
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/\s{2,}/g, " ")
  .trim();

async function* walk(dirUrl) {
  const dirPath = fileURLToPath(dirUrl);
  for (const entry of await readdir(dirPath, { withFileTypes: true })) {
    const childPath = join(dirPath, entry.name);
    const childUrl = new URL(entry.name + (entry.isDirectory() ? "/" : ""), dirUrl);
    if (entry.isDirectory()) yield* walk(childUrl);
    else yield { path: childPath, relative: relative(sourceRoot, childPath).split("\\").join("/") };
  }
}

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });

const styles = await readFile(new URL("styles.css", source), "utf8");
const stylesheetVersion = createHash("sha256").update(compact(styles)).digest("hex").slice(0, 12);
const app = await readFile(new URL("app.js", source), "utf8");
const estimatePolicy = await readFile(new URL("estimate-policy.mjs", source), "utf8");
const estimatePolicyVersion = createHash("sha256").update(compact(estimatePolicy)).digest("hex").slice(0, 12);
const productionApp = app
  .replace(/window\.MovingEstimate\s*=\s*\{[\s\S]*?\};/, "")
  .replace("./estimate-policy.mjs", `./estimate-policy.mjs?v=${estimatePolicyVersion}`);
const appVersion = createHash("sha256").update(compact(productionApp)).digest("hex").slice(0, 12);

for await (const file of walk(source)) {
  if (!/\.(html|css|js|mjs)$/.test(file.relative)) continue;
  let content = await readFile(file.path, "utf8");
  if (file.relative.endsWith(".html")) {
    content = content.replaceAll("__ASSET_VERSION__", stylesheetVersion).replaceAll("__APP_VERSION__", appVersion);
  }
  if (file.relative === "app.js") content = productionApp;
  const outPath = join(fileURLToPath(output), file.relative);
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, compact(content));
}

const publicDir = new URL("../public/", import.meta.url);
try {
  await cp(publicDir, output, { recursive: true });
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

await readFile(join(root.pathname, ".gitignore"), "utf8");
