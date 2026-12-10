import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const version = JSON.parse(readFileSync(join(root, "extension", "manifest.json"), "utf8")).version;
const src = readFileSync(join(root, "extension", "app.html"), "utf8").replace(/\r\n?/g, "\n").replace(/(<span id="ver">)[^<]*/, `$1v${version}`);

const guard = 'if(window.top!==window.self){window.stop();document.documentElement.textContent=""}addEventListener("pageshow",function(e){if(e.persisted)location.reload()})';
const hash = createHash("sha256").update(guard, "utf8").digest("base64");
const csp = `default-src 'self'; script-src 'self' 'wasm-unsafe-eval' 'sha256-${hash}'; object-src 'none'; style-src 'self'; img-src 'self' blob: data:; connect-src 'none'; base-uri 'none'; form-action 'none'`;

const head = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">
<meta name="theme-color" content="#000000">
<meta name="description" content="Send text and files between devices with animated QR codes.">
<title>QRsend</title>
<link rel="icon" type="image/png" href="extension/icons/icon-32.png">
<link rel="apple-touch-icon" href="extension/icons/icon-128.png">
<link rel="stylesheet" href="extension/app.css">
<script>${guard}</script>
</head>
`;

const i = src.indexOf("<body>");
if (i < 0) throw new Error("app.html layout changed");
const body = src
  .slice(i)
  .replace('src="lib/qrcode.js"', 'src="extension/lib/qrcode.js"')
  .replace('src="lib/jsQR.js"', 'src="extension/lib/jsQR.js"')
  .replace('src="app.js"', 'src="extension/app.js"');

writeFileSync(join(root, "index.html"), head + body);
console.log("index.html", createHash("sha256").update(head + body).digest("hex"));
