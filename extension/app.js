import * as P from "./protocol.js";

import * as E from "./e2ee.js";

import { createDecoder } from "./decoder.js";

const $ = id => document.getElementById(id);

const fmtSize = n => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`;

const fmtTime = s => s < 90 ? `${Math.ceil(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`;

const setText = (el, text, cls = "") => {
  el.textContent = text;
  el.className = "status" + (cls ? " " + cls : "");
};

const showErr = (el, msg) => {
  el.textContent = msg || "";
  el.hidden = !msg;
};

for (const el of document.querySelectorAll(".error")) el.onclick = () => {
  el.hidden = true;
};

try {
  const rt = typeof browser !== "undefined" ? browser : chrome;
  $("ver").textContent = "v" + rt.runtime.getManifest().version;
} catch {}

const CHUNK = 272;

function observeStage(stage, onFit) {
  const fit = () => {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    stage.style.setProperty("--side", Math.floor(Math.min(w, h, innerWidth >= 900 && innerHeight >= 560 ? 640 : 440)) + "px");
    if (onFit) onFit();
  };
  new ResizeObserver(fit).observe(stage);
}

const stageSide = stage => parseFloat(stage.style.getPropertyValue("--side")) || 240;

function confirmTap(btn, needsConfirm, run) {
  const label = btn.querySelector("span");
  const disarm = () => {
    clearTimeout(btn._t);
    btn.classList.remove("armed");
    label.textContent = btn.dataset.label;
  };
  btn.onclick = () => {
    if (btn.classList.contains("armed") || !needsConfirm()) {
      disarm();
      run();
      return;
    }
    btn.classList.add("armed");
    label.textContent = "Erase?";
    clearTimeout(btn._t);
    btn._t = setTimeout(disarm, 3e3);
  };
  return disarm;
}

const ZOOM_PRESETS = [ 1, 2, 3, 5 ], DIGITAL_ZOOM_MAX = 5;

function makeScanner({video: video, box: box, zoomBox: zoomBox, isActive: isActive, onBytes: onBytes, onError: onError, onChange: onChange}) {
  const sc = {
    stream: null,
    running: false,
    starting: false,
    timer: null,
    gen: 0,
    z: 1,
    zmax: DIGITAL_ZOOM_MAX,
    hw: null,
    roi: null,
    miss: 0,
    vfc: 0,
    busy: 0,
    peak: 0,
    dec: null
  };
  const work = document.createElement("canvas");
  const ctx = work.getContext("2d", {
    willReadFrequently: true
  });
  const chips = ZOOM_PRESETS.map(v => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = v + "×";
    b.onclick = () => setZoom(v);
    zoomBox.appendChild(b);
    return [ v, b ];
  });
  const zval = document.createElement("span");
  zval.className = "zval";
  zoomBox.appendChild(zval);
  function setZoom(z) {
    z = Math.min(sc.zmax, Math.max(1, z));
    sc.z = z;
    sc.roi = null;
    sc.peak = 0;
    if (sc.hw) {
      video.style.transform = "";
      sc.hw.tr.applyConstraints({
        advanced: [ {
          zoom: Math.min(sc.hw.max, Math.max(sc.hw.min, z))
        } ]
      }).catch(() => {});
    } else video.style.transform = z > 1 ? `scale(${z})` : "";
    for (const [v, b] of chips) {
      b.hidden = v > sc.zmax;
      b.classList.toggle("on", Math.abs(v - z) < .05);
    }
    zval.textContent = z.toFixed(1) + "×";
    zval.hidden = chips.some(([v, b]) => b.classList.contains("on"));
  }
  async function controls() {
    const tr = sc.stream && sc.stream.getVideoTracks()[0];
    sc.hw = null;
    sc.zmax = DIGITAL_ZOOM_MAX;
    if (tr) {
      try {
        await tr.applyConstraints({
          advanced: [ {
            focusMode: "continuous"
          } ]
        });
      } catch {}
      try {
        const caps = tr.getCapabilities ? tr.getCapabilities() : {};
        if (caps.zoom && caps.zoom.max > caps.zoom.min) {
          await tr.applyConstraints({
            advanced: [ {
              zoom: Math.max(caps.zoom.min, 1)
            } ]
          });
          if (typeof tr.getSettings().zoom === "number") {
            sc.hw = {
              tr: tr,
              min: caps.zoom.min,
              max: caps.zoom.max
            };
            sc.zmax = Math.min(8, caps.zoom.max);
          }
        }
      } catch {
        sc.hw = null;
        sc.zmax = DIGITAL_ZOOM_MAX;
      }
    }
    setZoom(sc.z);
    zoomBox.hidden = false;
  }
  const pts = new Map;
  let d0 = 0, z0 = 1;
  const dist = () => {
    const [a, b] = [ ...pts.values() ];
    return Math.hypot(a[0] - b[0], a[1] - b[1]);
  };
  box.addEventListener("pointerdown", e => {
    if (!sc.running || e.target.closest(".zoombar, .banner")) return;
    pts.set(e.pointerId, [ e.clientX, e.clientY ]);
    try {
      box.setPointerCapture(e.pointerId);
    } catch {}
    if (pts.size === 2) {
      d0 = dist();
      z0 = sc.z;
    }
  });
  box.addEventListener("pointermove", e => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, [ e.clientX, e.clientY ]);
    if (pts.size === 2 && d0 > 0) setZoom(z0 * dist() / d0);
  });
  const pointerUp = e => {
    pts.delete(e.pointerId);
    d0 = pts.size === 2 ? dist() : 0;
    z0 = sc.z;
  };
  box.addEventListener("pointerup", pointerUp);
  box.addEventListener("pointercancel", pointerUp);
  box.addEventListener("wheel", e => {
    if (!sc.running) return;
    e.preventDefault();
    setZoom(sc.z * (e.deltaY < 0 ? 1.12 : 1 / 1.12));
  }, {
    passive: false
  });
  function roiRect(base) {
    const r = sc.roi;
    if (!r) return null;
    const x0 = Math.max(base.sx, r.x), y0 = Math.max(base.sy, r.y);
    const x1 = Math.min(base.sx + base.sw, r.x + r.w), y1 = Math.min(base.sy + base.sh, r.y + r.h);
    if (x1 - x0 < 128 || y1 - y0 < 128) return null;
    return {
      sx: x0,
      sy: y0,
      sw: x1 - x0,
      sh: y1 - y0
    };
  }
  async function scan(rect, cap) {
    const k = Math.min(1, cap / Math.max(rect.sw, rect.sh));
    const w = Math.round(rect.sw * k), h = Math.round(rect.sh * k);
    if (work.width !== w || work.height !== h) {
      work.width = w;
      work.height = h;
    }
    ctx.drawImage(video, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, w, h);
    const img = ctx.getImageData(0, 0, w, h);
    return {
      codes: await sc.dec.decode(img),
      kx: w / rect.sw,
      ky: h / rect.sh
    };
  }
  function track(codes, rect, kx, ky, vw, vh) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const code of codes) for (const c of code.corners) {
      const x = rect.sx + c.x / kx, y = rect.sy + c.y / ky;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    const side = Math.min(vw, vh, Math.max(256, Math.ceil(Math.max(x1 - x0, y1 - y0) * 1.6 / 64) * 64));
    sc.roi = {
      x: Math.min(vw - side, Math.max(0, Math.round((x0 + x1) / 2 - side / 2))),
      y: Math.min(vh - side, Math.max(0, Math.round((y0 + y1) / 2 - side / 2))),
      w: side,
      h: side
    };
  }
  function next() {
    if (!sc.running) return;
    const hasVfc = typeof video.requestVideoFrameCallback === "function";
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      clearTimeout(sc.timer);
      if (sc.vfc) video.cancelVideoFrameCallback(sc.vfc);
      sc.vfc = 0;
      loop();
    };
    if (hasVfc) sc.vfc = video.requestVideoFrameCallback(go);
    sc.timer = setTimeout(go, hasVfc ? 250 : 30);
  }
  async function loop() {
    if (!sc.running || sc.busy === sc.gen) return;
    const gen = sc.gen;
    sc.busy = gen;
    try {
      if (video.readyState >= 2 && video.videoWidth) {
        const vw = video.videoWidth, vh = video.videoHeight;
        const base = {
          sx: 0,
          sy: 0,
          sw: vw,
          sh: vh
        };
        if (!sc.hw && sc.z > 1) {
          base.sw = base.sh = Math.min(vw, vh) / sc.z;
          base.sx = (vw - base.sw) / 2;
          base.sy = (vh - base.sh) / 2;
        }
        const rect = roiRect(base) || base;
        const full = rect === base;
        const res = await scan(rect, full ? 1280 : 960);
        if (gen !== sc.gen || !sc.running) return;
        if (res.codes.length) {
          sc.miss = 0;
          if (res.codes.length >= sc.peak || !sc.roi) {
            sc.peak = res.codes.length;
            track(res.codes, rect, res.kx, res.ky, vw, vh);
          }
          for (const code of res.codes) onBytes(code.bytes, code.text);
        } else if (!full && ++sc.miss > 5) {
          sc.roi = null;
          sc.peak = 0;
          sc.miss = 0;
        }
      }
    } catch (e) {} finally {
      if (sc.busy === gen) sc.busy = 0;
    }
    if (gen === sc.gen) next();
  }
  sc.start = async () => {
    if (sc.running || sc.starting) return;
    sc.starting = true;
    const gen = ++sc.gen;
    try {
      onError("");
      if (!navigator.mediaDevices?.getUserMedia) return onError("Camera is not available.");
      const decoding = createDecoder();
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: {
              ideal: "environment"
            },
            width: {
              ideal: 1920
            },
            height: {
              ideal: 1080
            }
          },
          audio: false
        });
      } catch {
        return onError("Camera access denied.");
      }
      if (gen !== sc.gen || !isActive()) {
        for (const t of stream.getTracks()) t.stop();
        return;
      }
      sc.stream = stream;
      video.srcObject = stream;
      try {
        await video.play();
      } catch {}
      await controls();
      sc.dec = await decoding;
      if (gen !== sc.gen || !isActive()) {
        for (const t of stream.getTracks()) t.stop();
        if (sc.stream === stream) sc.stream = null;
        video.srcObject = null;
        return;
      }
      sc.running = true;
      box.classList.add("on");
      onChange();
      loop();
    } finally {
      sc.starting = false;
    }
  };
  sc.stop = () => {
    sc.gen++;
    zoomBox.hidden = true;
    sc.hw = null;
    video.style.transform = "";
    box.classList.remove("on", "locked");
    sc.running = false;
    sc.roi = null;
    sc.peak = 0;
    sc.miss = 0;
    clearTimeout(sc.timer);
    if (sc.vfc) video.cancelVideoFrameCallback(sc.vfc);
    sc.vfc = 0;
    if (sc.stream) {
      for (const t of sc.stream.getTracks()) t.stop();
      sc.stream = null;
    }
    video.srcObject = null;
    onChange();
  };
  return sc;
}

let cur = "home";

function show(name, push = true) {
  const prev = cur;
  for (const s of document.querySelectorAll(".screen")) s.classList.toggle("active", s.id === "screen-" + name);
  closeAdv();
  disarmBack();
  if (prev === "send" && name !== "send") wipeSend();
  if (prev === "recv" && name !== "recv") {
    R.cam.stop();
    recvLeave();
    renderRecv(true);
  }
  if (push && name !== cur && name !== "home") history.pushState({
    s: name
  }, "");
  cur = name;
  if (name === "send" && S.session) requestAnimationFrame(renderSlot);
}

let backT = null;

function disarmBack() {
  clearTimeout(backT);
  backT = null;
  for (const id of [ "send-back", "recv-back" ]) $(id).classList.remove("armed");
}

function navBack() {
  if (cur === "home") return;
  if (cur === "send" && S.step === "key") {
    cancelKeyStep();
    return;
  }
  if (!backT) {
    $(cur === "send" ? "send-back" : "recv-back").classList.add("armed");
    backT = setTimeout(disarmBack, 3e3);
    return;
  }
  disarmBack();
  goHome();
}

function goHome() {
  if (history.state && history.state.s && history.state.s !== "home") history.back(); else show("home", false);
}

history.replaceState({
  s: "home"
}, "");

function route(st) {
  const name = st && st.s || "home";
  show(name, false);
  if (name === "send") {
    setSendStep(!S.session ? "compose" : "player");
    requestAnimationFrame(renderSlot);
  }
}

window.addEventListener("popstate", e => route(e.state));

$("go-send").onclick = () => {
  show("send");
  setSendStep(S.session ? "player" : "compose");
};

$("go-recv").onclick = () => show("recv");

$("send-back").onclick = navBack;

$("recv-back").onclick = navBack;

let advFor = null;

function openAdv(which) {
  advFor = which;
  $("e2ee").checked = which === "send" ? S.e2ee : R.e2ee;
  $("adv-send-opts").hidden = which !== "send";
  markChunk();
  document.body.classList.add("adv-open");
  $("adv").hidden = false;
  $("adv-scrim").hidden = false;
  $("e2ee").focus();
}

function closeAdv() {
  advFor = null;
  document.body.classList.remove("adv-open");
  $("adv").hidden = true;
  $("adv-scrim").hidden = true;
}

function markAdvButtons() {
  for (const [id, on] of [ [ "adv-send", S.e2ee ], [ "adv-recv", R.e2ee ] ]) {
    const b = $(id);
    b.classList.toggle("on", on);
    b.querySelector("use").setAttribute("href", on ? "#i-lock" : "#i-sliders");
    b.title = on ? "Advanced · E2EE" : "Advanced";
  }
}

$("adv-send").onclick = () => openAdv("send");

$("adv-recv").onclick = () => openAdv("recv");

$("adv-close").onclick = closeAdv;

function markChunk() {
  for (const b of $("opt-chunk").children) b.setAttribute("aria-checked", String(+b.dataset.v === S.chunk));
  for (const b of $("opt-lanes").children) b.setAttribute("aria-checked", String(+b.dataset.v === S.lanes));
}

$("opt-lanes").onclick = e => {
  const b = e.target.closest("button[data-v]");
  if (!b) return;
  S.lanes = +b.dataset.v;
  markChunk();
  saveSettings();
  if (S.file) setFile(S.file);
  if (S.session) {
    S.slot = Math.min(S.slot, S.session.slotCount - 1);
    renderSlot();
  }
};

$("opt-chunk").onclick = e => {
  const b = e.target.closest("button[data-v]");
  if (!b) return;
  S.chunk = +b.dataset.v;
  markChunk();
  saveSettings();
  if (S.file) setFile(S.file);
};

$("adv-scrim").onclick = closeAdv;

document.addEventListener("keydown", e => {
  if (e.key === "Escape" && !$("adv").hidden) closeAdv();
});

$("e2ee").onchange = async e => {
  const on = e.target.checked, which = advFor;
  closeAdv();
  if (which === "send") sendSetE2ee(on); else if (which === "recv") await recvSetE2ee(on);
};

const qrMap = new Map;

const verCache = new Map;

function qrVersion(len) {
  let v = verCache.get(len);
  if (!v) {
    const q = qrcode(0, "M");
    q.addData("a".repeat(len), "Byte");
    q.make();
    v = (q.getModuleCount() - 17) / 4;
    verCache.set(len, v);
  }
  return v;
}

function getQR(key, bytes, maxLen) {
  let qr = qrMap.get(key);
  if (!qr) {
    let str = "";
    for (let i = 0; i < bytes.length; i++) str += String.fromCharCode(bytes[i]);
    qr = qrcode(qrVersion(Math.max(maxLen || 0, bytes.length)), "M");
    qr.addData(str, "Byte");
    qr.make();
    if (qrMap.size >= 24) qrMap.delete(qrMap.keys().next().value);
    qrMap.set(key, qr);
  }
  return qr;
}

function drawQRs(canvas, qrs, box) {
  const area = typeof box === "number" ? {
    w: box,
    h: box
  } : box;
  const n = qrs[0].getModuleCount(), quiet = 4, total = n + quiet * 2;
  const dpr = window.devicePixelRatio || 1;
  let cols = 1, rows = qrs.length, best = 0;
  for (let c = qrs.length; c >= 1; c--) {
    if (qrs.length % c) continue;
    const rr = qrs.length / c;
    const fit = Math.min(area.w / (c * total), area.h / (rr * total));
    if (fit > best * 1.0001) {
      best = fit;
      cols = c;
      rows = rr;
    }
  }
  const cell = Math.max(1, Math.min(area.w * dpr / (cols * total), area.h * dpr / (rows * total)));
  const edge = k => Math.round(k * cell);
  const w = edge(cols * total), h = edge(rows * total);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    canvas.style.width = w / dpr + "px";
    canvas.style.height = h / dpr + "px";
  }
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "#000";
  for (let i = 0; i < qrs.length; i++) {
    const qr = qrs[i];
    const bx = i % cols * total + quiet, by = Math.floor(i / cols) * total + quiet;
    for (let r = 0; r < n; r++) {
      const y0 = edge(by + r), y1 = edge(by + r + 1);
      let c = 0;
      while (c < n) {
        if (!qr.isDark(r, c)) {
          c++;
          continue;
        }
        let e = c + 1;
        while (e < n && qr.isDark(r, e)) e++;
        const x0 = edge(bx + c);
        ctx.fillRect(x0, y0, edge(bx + e) - x0, y1 - y0);
        c = e;
      }
    }
  }
  return cell;
}

function drawQR(canvas, qr, box) {
  return drawQRs(canvas, [ qr ], box);
}

async function wake(on) {
  try {
    if (on) {
      if (!S.wake && navigator.wakeLock) {
        const w = await navigator.wakeLock.request("screen");
        w.addEventListener("release", () => {
          if (S.wake === w) S.wake = null;
        });
        S.wake = w;
      }
    } else if (S.wake) {
      await S.wake.release();
      S.wake = null;
    }
  } catch {
    S.wake = null;
  }
}

const S = {
  transport: null,
  sha: null,
  mode: P.MODE.TEXT,
  keyId: null,
  session: null,
  playing: false,
  slot: 0,
  loops: 0,
  timer: null,
  wake: null,
  fps: 5,
  lanes: 1,
  due: 0,
  size: 85,
  busy: false,
  step: "compose",
  e2ee: false,
  peer: null,
  file: null,
  chunk: 272,
  zinfo: ""
};

const KEY = "qrsend.settings";

function saveSettings() {
  try {
    localStorage.setItem(KEY, JSON.stringify({
      fps: S.fps,
      size: S.size,
      chunk: S.chunk,
      lanes: S.lanes
    }));
  } catch {}
}

function applySettings(o) {
  if (o.fps >= .5 && o.fps <= 30) S.fps = o.fps;
  if (o.size >= 30 && o.size <= 100) S.size = o.size;
  if ([ 47, 91, 165, 272, 545, 1044, 1523 ].includes(o.chunk)) S.chunk = o.chunk;
  if ([ 1, 2, 4 ].includes(o.lanes)) S.lanes = o.lanes;
}

function syncSettingsUi() {
  $("fps").value = S.fps;
  $("fps-val").textContent = S.fps + " fps";
  $("size").value = S.size;
  $("size-val").textContent = S.size + "%";
  $("kfps").value = S.fps;
  $("kfps-val").textContent = S.fps + " fps";
  $("ksize").value = S.size;
  $("ksize-val").textContent = S.size + "%";
}

try {
  applySettings(JSON.parse(localStorage.getItem(KEY)) || {});
} catch {}

syncSettingsUi();

observeStage($("stage"), () => {
  if (S.session) renderSlot();
});

observeStage($("kstage"));

function makeZoomable(stage) {
  const plate = stage.querySelector(".plate");
  plate.title = "Click to enlarge";
  plate.tabIndex = 0;
  plate.setAttribute("role", "button");
  const toggle = () => stage.classList.toggle("zoomed");
  stage.addEventListener("click", e => {
    if (stage.classList.contains("zoomed") || e.target.closest(".plate")) toggle();
  });
  plate.addEventListener("keydown", e => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      toggle();
    }
  });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && stage.classList.contains("zoomed")) stage.classList.remove("zoomed");
  });
  new ResizeObserver(() => {
    if (!stage.getClientRects().length) stage.classList.remove("zoomed");
  }).observe(stage);
}

makeZoomable($("stage"));

makeZoomable($("rkstage"));

function qrBox(stage) {
  const k = stage.classList.contains("zoomed") ? 1 : S.size / 100;
  return {
    w: Math.max(96, Math.floor((stage.clientWidth - 28) * k)),
    h: Math.max(96, Math.floor((stage.clientHeight - 28) * k))
  };
}

const TOO_SMALL = " · too small to scan: raise Size, or use fewer lanes / a smaller chunk";

function updateCounter() {
  const n = Array.from($("msg").value).length;
  $("msg-count").textContent = S.file ? fmtSize(S.file.size) : `${n.toLocaleString("en-US")} chars`;
  $("prepare").disabled = n === 0 && !S.file;
}

function updatePrepareLabel() {
  $("prepare").textContent = S.e2ee ? "Next: scan key" : "Prepare QR";
}

$("msg").addEventListener("input", updateCounter);

$("clear").onclick = () => {
  if (S.file) {
    setFile(null);
    return;
  }
  $("msg").value = "";
  updateCounter();
  $("msg").focus();
};

const FILE_OVERHEAD = 7e4;

function setFile(f) {
  S.file = f;
  $("msg-box").hidden = !!f;
  $("file-card").hidden = !f;
  $("pick-file").querySelector("span").textContent = f ? "Another file" : "File";
  $("clear").textContent = f ? "Remove file" : "Clear";
  if (f) {
    $("file-name").textContent = P.sanitizeFileName(f.name);
    const frames = Math.ceil(f.size / S.chunk);
    $("file-meta").textContent = `${fmtSize(f.size)} · ${frames.toLocaleString("en-US")} frames · ≈ ${fmtTime(frames / (S.fps * S.lanes))}`;
  }
  showErr($("send-err"), "");
  updateCounter();
}

$("pick-file").onclick = () => $("file-input").click();

$("file-input").onchange = e => {
  const f = e.target.files && e.target.files[0];
  e.target.value = "";
  if (!f) return;
  if (f.size === 0) {
    showErr($("send-err"), "The file is empty.");
    return;
  }
  if (f.size + FILE_OVERHEAD > P.LIMITS.maxTransport) {
    showErr($("send-err"), `The file (${fmtSize(f.size)}) is over 4 GB.`);
    return;
  }
  setFile(f);
};

function dropPeer() {
  if (S.peer) {
    E.wipe(S.peer);
    S.peer = null;
  }
}

function sendSetE2ee(on) {
  S.e2ee = on;
  if (!on) dropPeer();
  markAdvButtons();
  updatePrepareLabel();
}

function updateSendChip() {
  const chip = $("send-e2ee"), on = !!S.session && S.mode === P.MODE.E2EE && !!S.keyId;
  chip.classList.toggle("off", !on);
  if (on) chip.lastElementChild.textContent = "E2EE · " + P.formatId(S.keyId);
}

function setSendStep(step) {
  S.step = step;
  const player = step === "player", key = step === "key", compose = step === "compose";
  $("compose").hidden = !compose;
  $("keystep").hidden = !key;
  $("player").hidden = !player;
  $("adv-send").hidden = !compose;
  if (!key && KS.cam.running) KS.cam.stop();
  if (!key) {
    KS.asm.reset();
    KS.note = "";
  }
  updateSendChip();
}

function wipeSend() {
  senderStop();
  if (KS.cam.running) KS.cam.stop();
  KS.asm.reset();
  KS.note = "";
  KS.hits = [];
  dropPeer();
  if (S.transport) E.wipe(S.transport);
  S.session = null;
  S.transport = null;
  S.sha = null;
  S.keyId = null;
  S.mode = P.MODE.TEXT;
  S.slot = 0;
  S.loops = 0;
  S.zinfo = "";
  qrMap.clear();
  const c = $("qr");
  c.getContext("2d").clearRect(0, 0, c.width, c.height);
  $("msg").value = "";
  setFile(null);
  setText($("send-status"), "");
  $("send-stats").textContent = "";
  $("send-meter").classList.add("off");
  $("send-bar").style.width = "0";
  showErr($("send-err"), "");
  setSendStep("compose");
  updatePlayBtn();
}

function senderStop() {
  S.playing = false;
  clearTimeout(S.timer);
  wake(false);
  updatePlayBtn();
}

function pauseSend(msg) {
  senderStop();
  setText($("send-status"), msg);
  renderSlot();
}

function updatePlayBtn() {
  const b = $("play");
  b.querySelector("span").textContent = S.playing ? "Pause" : S.slot > 0 || S.loops > 0 ? "Resume" : "Start";
  b.querySelector("use").setAttribute("href", S.playing ? "#i-pause" : "#i-play");
}

$("prepare").onclick = prepare;

async function prepare() {
  const text = $("msg").value, file = S.file;
  if (S.busy || !text && !file) return;
  if (S.e2ee && !S.peer) return startKeyStep();
  S.busy = true;
  const btn = $("prepare");
  btn.disabled = true;
  btn.textContent = "Preparing…";
  showErr($("send-err"), "");
  let data = null;
  try {
    let meta, zdata = null;
    if (file) {
      try {
        data = new Uint8Array(await file.arrayBuffer());
      } catch (e) {
        throw new Error("could not read the file (" + (e?.name === "NotReadableError" ? "it was changed or is unavailable" : "out of memory?") + ")");
      }
      meta = {
        k: "file",
        n: P.sanitizeFileName(file.name).slice(0, 255),
        t: (file.type || "").slice(0, 100),
        s: data.length
      };
    } else {
      data = (new TextEncoder).encode(text);
      meta = {};
    }
    S.zinfo = "";
    if (file) {
      setText($("send-status"), "Compressing…");
      zdata = await P.deflate(data);
      if (zdata) {
        S.zinfo = ` · compressed to ${fmtSize(zdata.length)}`;
        meta.z = "dr";
      }
    }
    const container = P.packContainer(meta, zdata || data);
    let transport = container, mode = P.MODE.TEXT, keyId = null;
    if (S.e2ee) {
      try {
        ({transport: transport, keyId: keyId} = await E.seal(S.peer, container));
        mode = P.MODE.E2EE;
      } catch (e) {
        throw new Error("key rejected, scan it again");
      } finally {
        E.wipe(container);
        dropPeer();
      }
    }
    const sha = await P.sha256(transport);
    Object.assign(S, {
      transport: transport,
      mode: mode,
      keyId: keyId,
      sha: sha
    });
    buildSession();
    setSendStep("player");
  } catch (e) {
    showErr($("send-err"), (S.file ? "Could not prepare the file: " : "Could not prepare the text: ") + (e?.message || e));
  } finally {
    E.wipe(data);
    S.busy = false;
    updatePrepareLabel();
    updateCounter();
  }
}

function buildSession() {
  senderStop();
  S.session = new P.SenderSession(S.transport, S.sha, S.chunk, {
    mode: S.mode,
    keyId: S.keyId,
    fountain: true
  });
  S.slot = 0;
  S.loops = 0;
  setText($("send-status"), "Ready. Press Start.");
  updatePlayBtn();
  updateSendChip();
  requestAnimationFrame(renderSlot);
}

function laneCount() {
  return S.session ? Math.max(1, Math.min(S.lanes, S.session.slotCount)) : 1;
}

function lanePlan(slot, loops) {
  const ses = S.session, out = [];
  let sl = slot, lp = loops;
  for (let i = 0; i < laneCount(); i++) {
    out.push({
      slot: sl,
      lap: lp,
      f: ses.frameAtSlot(sl, lp)
    });
    if (++sl >= ses.slotCount) {
      sl = 0;
      lp++;
    }
  }
  return {
    items: out,
    slot: sl,
    loops: lp
  };
}

function planQRs(plan) {
  const ses = S.session;
  return plan.items.map(it => getQR(ses.sid + ":" + ses.salt + ":" + it.lap + ":" + it.slot, it.f.bytes, ses.maxFrameLen));
}

function renderSlot() {
  const ses = S.session;
  if (!ses || !$("stage").clientWidth) return;
  const plan = lanePlan(S.slot, S.loops);
  const f = plan.items[0].f;
  let cell = 99;
  try {
    cell = drawQRs($("qr"), planQRs(plan), qrBox($("stage")));
  } catch (e) {
    senderStop();
    showErr($("send-err"), "Could not build the QR code: " + (e?.message || e));
    return;
  }
  const started = S.playing || S.slot > 0 || S.loops > 0;
  const pct = S.slot / ses.slotCount * 100, cycle = fmtTime(ses.slotCount / (S.fps * plan.items.length));
  $("send-meter").classList.toggle("off", !started);
  $("send-bar").style.width = pct.toFixed(1) + "%";
  $("send-stats").textContent = started ? `${f.kind === "header" ? "Header" : `${f.index + 1}/${ses.totalChunks}`} · lap ${S.loops + 1} · ≈ ${cycle}` : `${ses.totalChunks} frames · ≈ ${cycle}${S.zinfo}` + (cell < 2 ? TOO_SMALL : "");
  return plan;
}

function armTick(first) {
  clearTimeout(S.timer);
  const iv = 1e3 / S.fps, now = performance.now();
  S.due = first ? now + iv : S.due + iv;
  if (S.due < now - iv) S.due = now;
  S.timer = setTimeout(tick, Math.max(0, S.due - now));
}

function tick() {
  if (!S.playing) return;
  const next = lanePlan(S.slot, S.loops);
  S.slot = next.slot;
  S.loops = next.loops;
  const plan = renderSlot();
  if (plan && S.playing) {
    try {
      planQRs(lanePlan(S.slot, S.loops));
    } catch {}
  }
  if (S.playing) armTick(false);
}

$("play").onclick = () => {
  if (!S.session) return;
  if (S.playing) pauseSend("Paused"); else {
    S.playing = true;
    wake(true);
    updatePlayBtn();
    setText($("send-status"), "Sending", "ok");
    armTick(true);
  }
};

$("restart").onclick = () => {
  if (!S.session) return;
  senderStop();
  S.slot = 0;
  S.loops = 0;
  S.session.reseed();
  updatePlayBtn();
  setText($("send-status"), "Ready. Press Start.");
  renderSlot();
};

const onFps = e => {
  S.fps = parseFloat(e.target.value);
  syncSettingsUi();
  saveSettings();
  if (S.playing) armTick(true);
  if (K.timer) {
    clearTimeout(K.timer);
    K.timer = setTimeout(keyStep, 1e3 / Math.min(S.fps, 10));
  }
  if (S.file) setFile(S.file);
  renderSlot();
};

const onSize = e => {
  S.size = +e.target.value;
  syncSettingsUi();
  saveSettings();
  renderSlot();
  keyDraw();
};

$("fps").oninput = onFps;

$("kfps").oninput = onFps;

$("size").oninput = onSize;

$("ksize").oninput = onSize;

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && (S.playing || K.timer)) wake(true);
});

const KS = {
  asm: new P.Assembler,
  hits: [],
  note: "",
  busy: false,
  lastUi: 0
};

KS.cam = makeScanner({
  video: $("kvideo"),
  box: $("kscanner"),
  zoomBox: $("kzoom-box"),
  isActive: () => cur === "send" && S.step === "key",
  onBytes: b => onKeyBytes(b),
  onError: m => showErr($("send-err"), m),
  onChange: () => renderKey(true)
});

function startKeyStep() {
  setSendStep("key");
  KS.asm.reset();
  KS.note = "";
  KS.hits = [];
  renderKey(true);
  KS.cam.start();
}

function cancelKeyStep() {
  setSendStep("compose");
  showErr($("send-err"), "");
}

$("key-cancel").onclick = cancelKeyStep;

$("key-start").onclick = () => {
  if (KS.cam.running) KS.cam.stop(); else KS.cam.start();
};

function onKeyBytes(bytes) {
  if (KS.busy) return;
  const ev = KS.asm.accept(bytes);
  const okKey = h => h.mode === P.MODE.KEY && h.totalSize === E.PK_LEN;
  switch (ev.kind) {
   case "header":
    if (!okKey(ev.header)) {
      KS.asm.reset();
      KS.note = "This is not a key. The receiver must turn on E2EE in Advanced.";
    } else KS.note = "";
    renderKey(true);
    return;

   case "other":
    if (okKey(ev.header)) {
      KS.asm.adopt(ev.header);
      KS.hits = [];
    }
    break;

   case "chunk":
   case "dup":
    KS.hits.push(performance.now());
    break;

   case "complete":
    KS.hits.push(performance.now());
    finishKey();
    return;

   default:
    break;
  }
  renderKey(false);
}

async function finishKey() {
  KS.busy = true;
  KS.cam.stop();
  try {
    setText($("key-status"), "Checking key…");
    if (!await KS.asm.verify()) {
      KS.asm.reset();
      KS.note = "Key error. Scan it again.";
      renderKey(true);
      return;
    }
    S.peer = KS.asm.buf.slice();
    KS.asm.reset();
    setSendStep("compose");
    await prepare();
  } catch (e) {
    dropPeer();
    setSendStep("compose");
    showErr($("send-err"), "Key rejected: " + (e?.message || e));
  } finally {
    KS.busy = false;
  }
}

function renderKey(force) {
  const now = performance.now();
  if (!force && now - KS.lastUi < 100) return;
  KS.lastUi = now;
  const a = KS.asm, h = a.header;
  KS.hits = KS.hits.filter(t => now - t < 2e3);
  $("kscanner").classList.toggle("locked", KS.cam.running && KS.hits.length > 0);
  $("key-meter").classList.toggle("off", !h);
  drawMapOn($("kmap"), a);
  if (!KS.busy) {
    if (KS.note) setText($("key-status"), KS.note, "bad"); else if (!h) setText($("key-status"), KS.cam.running ? "Point the camera at the key QR code." : "Press “Scan key”."); else setText($("key-status"), `Receiving key… ${Math.floor(a.count / h.totalChunks * 100)}%`, "ok");
  }
  $("key-stats").textContent = h ? `${a.count}/${h.totalChunks}` : "";
  const b = $("key-start");
  b.querySelector("span").textContent = KS.cam.running ? "Stop" : "Scan key";
  b.querySelector("use").setAttribute("href", KS.cam.running ? "#i-pause" : "#i-play");
}

function drawMapOn(c, a) {
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, c.width, c.height);
  if (!a.header) return;
  if (a.fountain) {
    ctx.fillStyle = "rgba(109,255,43,.85)";
    ctx.fillRect(0, 0, Math.round(c.width * a.progress), c.height);
    return;
  }
  const n = a.header.totalChunks, cols = c.width;
  for (let x = 0; x < cols; x++) {
    const s = Math.floor(x * n / cols), e = Math.max(s + 1, Math.floor((x + 1) * n / cols));
    let got = 0;
    for (let i = s; i < e && i < n; i++) got += a.have[i];
    const frac = got / (Math.min(e, n) - s);
    if (frac > 0) {
      ctx.fillStyle = `rgba(109,255,43,${.25 + .75 * frac})`;
      ctx.fillRect(x, 0, 1, c.height);
    }
  }
}

const IDLE_TEXT = "Point the camera at the QR code.";

const R = {
  asm: new P.Assembler,
  done: false,
  busy: false,
  pending: null,
  lastUi: 0,
  hits: [],
  file: null,
  fileData: null,
  fileName: "",
  view: "scan",
  e2ee: false,
  key: null,
  note: ""
};

R.cam = makeScanner({
  video: $("video"),
  box: $("scanner"),
  zoomBox: $("zoom-box"),
  isActive: () => cur === "recv" && R.view === "scan",
  onBytes: (b, t) => onFrame(b, t),
  onError: m => showErr($("recv-err"), m),
  onChange: () => {
    setScanBtn();
  }
});

observeStage($("rstage"));

observeStage($("rkstage"), () => keyDraw());

const K = {
  session: null,
  slot: 0,
  timer: null
};

function keyDraw() {
  if (!K.session || !$("rkstage").clientWidth) return;
  const f = K.session.frameAtSlot(K.slot);
  try {
    drawQR($("kqr"), getQR("k" + K.session.sid + ":" + K.slot, f.bytes, K.session.maxFrameLen), qrBox($("rkstage")));
  } catch {}
}

function startKeyLoop() {
  stopKeyLoop();
  wake(true);
  keyStep();
}

function keyStep() {
  if (!K.session) return;
  keyDraw();
  K.slot = (K.slot + 1) % K.session.slotCount;
  K.timer = setTimeout(keyStep, 1e3 / Math.min(S.fps, 10));
}

function stopKeyLoop() {
  clearTimeout(K.timer);
  K.timer = null;
  wake(false);
}

function applyView() {
  const v = R.view;
  $("rstage").hidden = v !== "scan";
  $("rkstage").hidden = v !== "key";
  $("kdock").hidden = v !== "key";
  $("result").hidden = v !== "done";
  $("scan-start").hidden = v !== "scan";
  $("key-go").hidden = v !== "key";
  $("copy").hidden = v !== "done";
}

function recvClearResult() {
  R.file = null;
  $("res-text").value = "";
  if (R.fileData) {
    R.fileData.fill(0);
    R.fileData = null;
  }
  R.fileName = "";
  $("res-file").hidden = true;
  $("res-textbox").hidden = false;
  const lab = $("copy");
  lab.querySelector("span").textContent = "Copy text";
  lab.querySelector("use").setAttribute("href", "#i-file");
}

function recvClearStream() {
  R.cam.stop();
  R.asm.reset();
  R.pending = null;
  R.done = false;
  R.hits = [];
  R.note = "";
  $("switch-box").hidden = true;
  showErr($("recv-err"), "");
}

function recvReset() {
  recvClearStream();
  recvClearResult();
  if (R.e2ee) {
    recvNewKey();
    return;
  }
  R.view = "scan";
  applyView();
  renderRecv(true);
}

const disarmReset = confirmTap($("scan-reset"), () => R.asm.count > 0 || !!R.file, recvReset);

function destroyKey() {
  if (R.key) {
    R.key.destroy();
    R.key = null;
  }
}

function recvEndE2ee() {
  stopKeyLoop();
  K.session = null;
  destroyKey();
  R.e2ee = false;
  markAdvButtons();
}

async function recvSetE2ee(on) {
  if (R.busy || on === R.e2ee) return;
  recvClearStream();
  recvClearResult();
  if (!on) {
    recvEndE2ee();
    R.view = "scan";
    applyView();
    renderRecv(true);
    return;
  }
  R.e2ee = true;
  markAdvButtons();
  await recvNewKey();
}

async function recvNewKey() {
  stopKeyLoop();
  destroyKey();
  try {
    R.key = await E.EphemeralKey.create(() => recvKeyExpired());
    K.session = new P.SenderSession(R.key.pk, await P.sha256(R.key.pk), Math.min(CHUNK, S.chunk), {
      mode: P.MODE.KEY
    });
  } catch (e) {
    destroyKey();
    R.e2ee = false;
    markAdvButtons();
    R.view = "scan";
    applyView();
    renderRecv(true);
    showErr($("recv-err"), "Could not create the key: " + (e?.message || e));
    return;
  }
  K.slot = 0;
  R.view = "key";
  applyView();
  renderRecv(true);
  requestAnimationFrame(startKeyLoop);
}

function recvKeyExpired() {
  R.key = null;
  stopKeyLoop();
  K.session = null;
  recvClearStream();
  R.view = "scan";
  applyView();
  R.note = "The key expired (15 min). Press “Reset”.";
  renderRecv(true);
}

function recvLeave() {
  disarmReset();
  if (R.e2ee) recvEndE2ee();
  recvClearStream();
  recvClearResult();
  R.view = "scan";
  applyView();
}

$("key-go").onclick = () => {
  stopKeyLoop();
  R.view = "scan";
  applyView();
  renderRecv(true);
  R.cam.start();
};

function setScanBtn() {
  const b = $("scan-start");
  b.querySelector("span").textContent = R.cam.running ? "Stop" : R.done ? "Retry" : R.asm.header ? "Resume" : "Start receiving";
  b.querySelector("use").setAttribute("href", R.cam.running ? "#i-pause" : "#i-play");
}

$("scan-start").onclick = () => {
  if (R.cam.running) {
    R.cam.stop();
    renderRecv(true);
  } else if (R.done) {
    recvClearStream();
    R.view = "scan";
    applyView();
    renderRecv(true);
    R.cam.start();
  } else R.cam.start();
};

function recvCheckHeader(h) {
  if (h.mode === P.MODE.KEY) return "This is a receiver key. Point the camera at the sender screen.";
  if (R.e2ee) {
    if (h.mode !== P.MODE.E2EE) return "The transfer is not encrypted. Rejected.";
    if (!R.key) return "The key was already used or expired. Press “Reset”.";
    if (!P.bytesEqual(h.keyId, R.key.id)) return "The transfer is for a different key. Press “Reset”.";
    return "";
  }
  if (h.mode === P.MODE.E2EE) return "The transfer is encrypted. Turn on E2EE in Advanced.";
  return "";
}

function decodeAny(bytes, text) {
  try {
    return new TextDecoder("utf-8", {
      fatal: true
    }).decode(bytes);
  } catch {}
  if (typeof text === "string" && text.length) return text;
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

function openRaw(bytes, text) {
  R.done = true;
  R.cam.stop();
  R.hits = [];
  R.file = true;
  R.view = "done";
  applyView();
  $("res-text").value = decodeAny(bytes, text);
  setText($("recv-status"), "Done", "ok");
  try {
    navigator.vibrate && navigator.vibrate(120);
  } catch {}
  showErr($("recv-err"), "");
  renderRecv(true);
}

function onFrame(bytes, text) {
  if (R.done || R.busy) return;
  const ev = R.asm.accept(bytes);
  switch (ev.kind) {
   case "foreign":
    if (!R.asm.header && !R.e2ee && bytes.length) openRaw(bytes, text);
    return;

   case "header":
    {
      const bad = recvCheckHeader(ev.header);
      if (bad) {
        R.asm.reset();
        R.hits = [];
        R.note = bad;
      } else R.note = "";
      renderRecv(true);
      return;
    }

   case "nomem":
    R.hits = [];
    R.note = `Not enough memory for ${fmtSize(ev.header.totalSize)}.`;
    renderRecv(true);
    return;

   case "other":
    if (!recvCheckHeader(ev.header)) {
      R.pending = ev.header;
      $("switch-box").hidden = false;
    }
    break;

   case "chunk":
   case "dup":
    R.hits.push(performance.now());
    break;

   case "complete":
    R.hits.push(performance.now());
    finishReceive();
    return;

   default:
    break;
  }
  renderRecv(false);
}

$("switch-btn").onclick = () => {
  if (!R.pending) return;
  const nh = R.pending;
  try {
    R.asm.adopt(nh);
  } catch {
    R.asm.reset();
    R.pending = null;
    $("switch-box").hidden = true;
    R.note = `Not enough memory for ${fmtSize(nh.totalSize)}.`;
    renderRecv(true);
    return;
  }
  R.pending = null;
  R.hits = [];
  $("switch-box").hidden = true;
  renderRecv(true);
};

function renderRecv(force) {
  const now = performance.now();
  if (!force && now - R.lastUi < 100) return;
  R.lastUi = now;
  const a = R.asm, h = a.header;
  R.hits = R.hits.filter(t => now - t < 2e3);
  const rate = R.hits.length / 2;
  const pct = a.progress * 100;
  const chip = $("recv-e2ee");
  chip.classList.toggle("off", !R.e2ee);
  if (R.e2ee) chip.lastElementChild.textContent = R.key ? "E2EE · " + P.formatId(R.key.id) : "E2EE";
  $("recv-meter").classList.toggle("off", !h || R.view === "key");
  $("scanner").classList.toggle("locked", R.cam.running && rate > 0);
  drawMapOn($("map"), a);
  if (R.view === "key") {
    setText($("recv-status"), "Show this QR code to the sender.", "ok");
    $("recv-stats").textContent = "One-time key";
    setScanBtn();
    return;
  }
  if (!R.done) {
    if (!h) setText($("recv-status"), R.note || (R.cam.running ? "Looking for a QR code…" : IDLE_TEXT), R.note ? "bad" : ""); else if (!R.cam.running) setText($("recv-status"), "Paused"); else if (a.count === 0 && !a.stats.syms) setText($("recv-status"), `Header received · ${fmtSize(h.totalSize)}`, "ok"); else if (a.fountain && a.stats.loss > .45) setText($("recv-status"), `Receiving… ${pct.toFixed(0)}% · too fast, lower the speed`); else setText($("recv-status"), `Receiving… ${pct.toFixed(0)}%`, "ok");
  }
  const loss = R.cam.running && a.fountain ? a.stats.loss : null;
  $("recv-stats").textContent = h ? (a.fountain ? `${a.stats.syms}/≈${Math.ceil(h.totalChunks * P.LIMITS.expectOverhead)}` : `${a.count}/${h.totalChunks}`) + (a.stats.corrupt ? ` · corrupt ${a.stats.corrupt}` : "") + (R.cam.running ? ` · ${rate.toFixed(1)}/s` : "") + (loss !== null ? ` · missed ${Math.round(loss * 100)}%` : "") : "";
  setScanBtn();
}

async function finishReceive() {
  R.busy = true;
  R.cam.stop();
  renderRecv(true);
  setText($("recv-status"), "Verifying…");
  let plain = null;
  try {
    if (!await R.asm.verify()) {
      R.done = true;
      setScanBtn();
      setText($("recv-status"), "Checksum mismatch. Press “Retry”.", "bad");
      return;
    }
    R.done = true;
    const e2ee = R.asm.header.mode === P.MODE.E2EE;
    if (e2ee) {
      setText($("recv-status"), "Decrypting…");
      try {
        plain = await R.key.open(R.asm.buf);
      } catch {
        setText($("recv-status"), "Decryption failed. Press “Retry”.", "bad");
        setScanBtn();
        return;
      }
    } else plain = R.asm.buf;
    await openText(plain, e2ee);
  } catch (e) {
    R.done = true;
    setScanBtn();
    setText($("recv-status"), "Error: " + (e?.message || e), "bad");
  } finally {
    if (plain) E.wipe(plain);
    R.busy = false;
  }
}

async function openText(plain, e2ee) {
  try {
    const f = P.Assembler.parseContainer(plain);
    if (f.compressed) {
      setText($("recv-status"), "Unpacking…");
      f.data = await P.inflate(f.data, f.size);
    }
    if (f.kind === "file") return openFile(f, e2ee);
    const text = new TextDecoder("utf-8", {
      fatal: true
    }).decode(f.data);
    R.file = true;
    R.view = "done";
    applyView();
    $("res-text").value = text;
    setText($("recv-status"), "Done", "ok");
    if (e2ee) {
      destroyKey();
      renderRecv(true);
    }
    try {
      navigator.vibrate && navigator.vibrate(120);
    } catch {}
    showErr($("recv-err"), "");
  } catch (e) {
    showErr($("recv-err"), "Could not open the data: " + (e?.message === "size mismatch" ? "size mismatch" : "not text, or corrupted") + ".");
    setScanBtn();
  }
}

function openFile(f, e2ee) {
  R.fileData = f.data.slice();
  R.fileName = P.sanitizeFileName(f.name);
  R.file = true;
  R.view = "done";
  applyView();
  $("res-textbox").hidden = true;
  $("res-file").hidden = false;
  $("res-name").textContent = R.fileName;
  $("res-meta").textContent = fmtSize(R.fileData.length) + (f.mime ? " · " + f.mime : "");
  const b = $("copy");
  b.querySelector("span").textContent = "Save file";
  b.querySelector("use").setAttribute("href", "#i-down");
  setText($("recv-status"), "File received", "ok");
  if (e2ee) {
    destroyKey();
    renderRecv(true);
  }
  try {
    navigator.vibrate && navigator.vibrate(120);
  } catch {}
  showErr($("recv-err"), "");
}

async function saveFile() {
  if (!R.fileData) return;
  const label = $("copy").querySelector("span");
  try {
    const url = URL.createObjectURL(new Blob([ R.fileData ], {
      type: "application/octet-stream"
    }));
    const a = document.createElement("a");
    a.href = url;
    a.download = R.fileName || "file";
    a.rel = "noopener";
    a.hidden = true;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 6e4);
    label.textContent = "Saved";
  } catch (e) {
    label.textContent = "Save failed";
    showErr($("recv-err"), "Could not save: " + (e?.message || e));
  }
  setTimeout(() => {
    label.textContent = "Save file";
  }, 2500);
}

$("copy").onclick = async () => {
  if (R.fileData) return saveFile();
  const t = $("res-text").value, label = $("copy").querySelector("span");
  let ok = false;
  try {
    await navigator.clipboard.writeText(t);
    ok = true;
  } catch {}
  if (!ok) {
    const el = $("res-text");
    el.focus();
    el.select();
    try {
      ok = document.execCommand("copy");
    } catch {}
  }
  label.textContent = ok ? "Copied" : "Not copied";
  setTimeout(() => {
    label.textContent = "Copy text";
  }, 2e3);
};

window.addEventListener("pagehide", () => {
  R.cam.stop();
  KS.cam.stop();
  senderStop();
  dropPeer();
  recvEndE2ee();
});

markAdvButtons();

updatePrepareLabel();

updateCounter();

applyView();

renderRecv(true);