import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const ext = join(root, "extension");
const esbuild = createRequire(import.meta.url)(join(root, "vendor-src", "node_modules", "esbuild"));

const text = p => readFileSync(join(ext, p), "utf8").replace(/\r\n?/g, "\n");
const sri = t => `'sha256-${createHash("sha256").update(t, "utf8").digest("base64")}'`;
const version = process.argv[2] || JSON.parse(text("manifest.json")).version;

const guard = 'if(window.top!==window.self){window.stop();document.documentElement.textContent=""}addEventListener("pageshow",function(e){if(e.persisted)location.reload()})';
const css = text("app.css");
const qr = text("lib/qrcode.js");
const jsqr = text("lib/jsQR.js");
const built = await esbuild.build({
  entryPoints: [join(ext, "app.js")],
  bundle: true,
  format: "iife",
  target: "es2022",
  banner: { js: '"use strict";' },
  write: false,
  logLevel: "warning"
});
const app = built.outputFiles[0].text.replace(/\r\n?/g, "\n");

for (const t of [guard, css, qr, jsqr, app]) {
  if (/<\/(script|style)/i.test(t)) throw new Error("unsafe inline content");
}

const icon = readFileSync(join(ext, "icons", "icon-32.png")).toString("base64");
const csp = [
  "default-src 'none'",
  "script-src 'wasm-unsafe-eval' " + [guard, qr, jsqr, app].map(sri).join(" "),
  "style-src " + sri(css),
  "img-src data: blob:",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'"
].join("; ");

const head = `<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">
<meta name="theme-color" content="#000000">
<title>QRsend</title>
<link rel="icon" type="image/png" href="data:image/png;base64,${icon}">
<style>${css}</style>
<script>${guard}</script>
`;

let html = text("app.html").replace(/(<span id="ver">)[^<]*/, `$1v${version}`);
const a = html.indexOf('<meta charset="utf-8">');
const b = html.indexOf("</head>");
const tail = html.match(/<script src="lib\/qrcode\.js"><\/script>[\s\S]*?<\/body>/);
if (a < 0 || b < 0 || !tail) throw new Error("app.html layout changed");
html = html.slice(0, a) + head + html.slice(b);
html = html.replace(tail[0], () => `<script>${qr}</script>\n<script>${jsqr}</script>\n<script>${app}</script>\n</body>`);

mkdirSync(join(root, "dist"), { recursive: true });
const out = join(root, "dist", `QRsend-${version}.html`);
writeFileSync(out, html);
console.log(out);
console.log(createHash("sha256").update(html).digest("hex"));
