const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { APP_SHELL, buildOfflineManifest, serializeOfflineManifest } = require("../../../scripts/generate-offline-manifest.js");

const root = path.resolve(__dirname, "../../..");

function createRelease(label, { ignoreStatus = false, beforeAccents = false } = {}) {
  const files = new Map([...APP_SHELL, "sw.js", "robots.txt", "sitemap.xml"].map(filename => [filename, fs.readFileSync(path.join(root, filename))]));
  for (const filename of ["index.html", "es.html", "en.html"]) {
    files.set(filename, Buffer.from(files.get(filename).toString().replace("<html ", `<html data-release="${label}" `)));
  }
  files.set("app-storage.js", Buffer.from(`globalThis.__storageRelease = "${label}";\n${files.get("app-storage.js")}`));
  files.set("app.js", Buffer.from(`if (globalThis.__storageRelease !== "${label}") throw new Error("Mixed offline releases");\n${files.get("app.js")}`));
  if (ignoreStatus) {
    files.set("sw.js", Buffer.from(`self.addEventListener("message", event => { if (event.data?.type === "OFFLINE_STATUS") event.stopImmediatePropagation(); });\n${files.get("sw.js")}`));
  }
  if (beforeAccents) {
    files.set("core.js", Buffer.from(`${files.get("core.js")}\nglobalThis.WORD_SEARCH_CORE = { ...globalThis.WORD_SEARCH_CORE, spellingVersion: () => 3 };\n`));
  }
  const manifest = buildOfflineManifest(filename => files.get(filename));
  if (beforeAccents) {
    // The installed release does not intercept the new entry point.
    manifest.assets = manifest.assets.filter(asset => !asset.url.startsWith("./accents."));
    files.delete("accents.html");
    files.delete("accents.js");
  }
  files.set("offline-manifest.js", Buffer.from(serializeOfflineManifest(manifest)));
  return { files, manifest };
}

async function startOfflineServer({ maxUrlLength = Infinity } = {}) {
  const releases = { one: createRelease("one"), two: createRelease("two"), legacy: createRelease("legacy", { ignoreStatus: true }) };
  // A new worker next to a stale offline-manifest.js from the CDN: it reuses the
  // active release's revision, and therefore its cache name.
  const staleManifestFiles = new Map(releases.one.files);
  staleManifestFiles.set("sw.js", Buffer.concat([releases.one.files.get("sw.js"), Buffer.from("\n// newer worker\n")]));
  releases.staleManifest = { files: staleManifestFiles, manifest: releases.one.manifest };
  let current = releases.one;
  let failure = null;
  let held = false;
  const pending = new Set();
  const requests = [];
  const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml" };
  const server = http.createServer(async (request, response) => {
    if (request.url.length > maxUrlLength) {
      response.writeHead(414, { "Content-Type": "text/plain" });
      response.end("URI Too Long");
      return;
    }
    const url = new URL(request.url, "http://localhost");
    const filename = url.pathname.replace(/^\/word-search\//, "") || "index.html";
    requests.push(filename);
    const workerDownload = request.headers["sec-fetch-dest"] === "empty";
    if (held && workerDownload) await new Promise(resolve => pending.add(resolve));
    if (filename === "app-storage.js" && workerDownload && failure === "disconnect") {
      request.socket.destroy();
      return;
    }
    // A successful HTTP response with the previous release's bytes models a
    // stale edge cache. Only content integrity can detect it.
    const files = filename === "app-storage.js" && failure === "integrity" ? releases.one.files : current.files;
    const content = files.get(filename);
    response.writeHead(content ? 200 : 404, { "Content-Type": mime[path.extname(filename)] || "text/plain", "Cache-Control": "no-store" });
    response.end(content || "Not found");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/word-search/`,
    releases,
    requests,
    publish(label, fail = null) {
      if (label === "beforeAccents") releases.beforeAccents = createRelease(label, { beforeAccents: true });
      current = releases[label];
      failure = fail;
    },
    holdDownloads() { held = true; },
    releaseDownloads() { held = false; for (const resolve of pending) resolve(); pending.clear(); },
    async close() {
      held = false;
      for (const resolve of pending) resolve();
      pending.clear();
      await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    },
  };
}

module.exports = { startOfflineServer };
