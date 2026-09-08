import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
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

for (const file of ["index.html", "styles.css", "app.js"]) {
  let content = await readFile(new URL(file, source), "utf8");
  if (file === "app.js") content = content.replace(/window\.MovingEstimate\s*=\s*\{[\s\S]*?\};/, "");
  await writeFile(new URL(file, output), compact(content));
}

const publicDir = new URL("../public/", import.meta.url);
try {
  await cp(publicDir, output, { recursive: true });
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

await readFile(join(root.pathname, ".gitignore"), "utf8");
