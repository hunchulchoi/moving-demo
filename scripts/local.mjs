import { createServer, request } from "node:http";
import { readFile, createReadStream, watch, existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const dist = join(root, "dist");
const port = Number(process.env.PORT || 4173);
const apiPort = Number(process.env.API_PORT || 8788);

const mime = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml",
  ".json": "application/json; charset=utf-8",
  ".ico": "image/x-icon",
};

if (!existsSync(join(dist, "index.html"))) {
  console.error("dist/ 없음 — 먼저 `npm run build` 실행");
  process.exit(1);
}

// --- mock-api child ---
let api;
const startApi = () => {
  api = spawn(process.execPath, [join(root, "mock-api", "server.mjs")], {
    env: { ...process.env, PORT: String(apiPort) },
    stdio: ["ignore", "inherit", "inherit"],
  });
  api.on("exit", (code) => {
    if (code && code !== 0 && !api.restarting) {
      console.error(`mock-api 종료됨 (code ${code})`);
      process.exit(code);
    }
  });
};
const restartApi = () => {
  api.restarting = true;
  api.once("exit", () => startApi());
  api.kill("SIGTERM");
};
startApi();

// --- live reload: rebuild + SSE broadcast ---
const sseClients = new Set();
const reloadSnippet =
  '<script>new EventSource("/__reload").onmessage=()=>location.reload()</script>';

const rebuild = () =>
  new Promise((done) => {
    spawn(process.execPath, [join(root, "scripts", "build.mjs")], {
      stdio: "inherit",
    }).on("exit", done);
  });

let rebuilding = false;
let pending = false;
const debounce = (fn, ms) => {
  let t;
  return () => {
    clearTimeout(t);
    t = setTimeout(fn, ms);
  };
};

const onSourceChange = debounce(async () => {
  if (rebuilding) return (pending = true);
  rebuilding = true;
  console.log("[live] 변경 감지 — 재빌드");
  await rebuild();
  rebuilding = false;
  for (const res of sseClients) res.write("data: reload\n\n");
  if (pending) ((pending = false), onSourceChange());
}, 150);

const onApiChange = debounce(() => {
  console.log("[live] mock-api 변경 — 재시작");
  restartApi();
}, 150);

for (const [dir, fn] of [
  ["src", onSourceChange],
  ["public", onSourceChange],
  ["mock-api", onApiChange],
]) {
  try {
    watch(join(root, dir), { recursive: true }, fn);
  } catch {
    console.warn(`[live] watch 실패: ${dir}/`);
  }
}

const shutdown = () => {
  api.kill("SIGTERM");
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");

  if (url.pathname === "/__reload") {
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    res.write(":ok\n\n");
    sseClients.add(res);
    req.on("close", () => sseClients.delete(res));
    return;
  }

  if (url.pathname.startsWith("/api/")) {
    const proxy = request(
      {
        host: "127.0.0.1",
        port: apiPort,
        path: url.pathname + url.search,
        method: req.method,
        headers: { ...req.headers, host: `127.0.0.1:${apiPort}` },
      },
      (pr) => {
        res.writeHead(pr.statusCode, pr.headers);
        pr.pipe(res);
      },
    );
    proxy.on("error", () => {
      res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
      res.end("mock-api 연결 실패");
    });
    req.pipe(proxy);
    return;
  }

  const pathname = decodeURIComponent(url.pathname);
  const extensionless = {
    "/reviews": "/reviews.html",
    "/notices": "/notices.html",
  };
  let resolvedPath = pathname === "/" ? "/index.html" : pathname;
  if (extensionless[resolvedPath]) resolvedPath = extensionless[resolvedPath];
  else if (/^\/reviews\/[A-Za-z0-9-]+$/.test(resolvedPath)) resolvedPath = `${resolvedPath}.html`;
  else if (/^\/services\/[A-Za-z0-9-]+$/.test(resolvedPath)) resolvedPath = `${resolvedPath}.html`;

  const fp = join(dist, resolvedPath);
  if (fp !== dist && !fp.startsWith(dist + sep)) {
    res.writeHead(403);
    return res.end();
  }

  readFile(fp, (err, data) => {
    if (err) {
      const stream = createReadStream(join(dist, "404.html"));
      stream.on("error", () => {
        if (!res.headersSent) res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
        res.end("404 Not Found");
      });
      res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
      return stream.pipe(res);
    }
    const type = mime[extname(fp)] || "application/octet-stream";
    if (type.startsWith("text/html")) {
      data = Buffer.from(
        data.toString("utf8").replace("</body>", `${reloadSnippet}</body>`),
      );
    }
    res.writeHead(200, { "content-type": type });
    res.end(data);
  });
}).listen(port, "127.0.0.1", () => {
  console.log(`local dev: http://127.0.0.1:${port}  (/api → 127.0.0.1:${apiPort}, live reload on)`);
});
