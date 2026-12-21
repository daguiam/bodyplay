/**
 * @file picker.js
 * @description BodyPlay game picker: nine big game tiles chosen by holding a
 * hand blob over a tile or by tapping it, with the players drawn as head and
 * hand blobs over the washed-out camera image.
 *
 * Main components:
 * - `HoverButtons` set holding the home button and the nine tiles (card and
 *   dwell fill drawn by `HoverButtons`, pictograms and names drawn here).
 * - `PICTOGRAMS`: one canvas drawing function per game.
 * - Camera and mirror choices read from `localStorage`; the camera image can
 *   be hidden with `jogostv_bodyplay_camera_bg_v1` = "0".
 */
(function (global) {
  "use strict";

  var Audio = global.BodyPlayAudio;
  var CAMERA_KEY = "jogostv_bubblepop_camera_v1";
  var MIRROR_KEY = "jogostv_bubblepop_mirror_v1";
  var CAMERA_BG_KEY = "jogostv_bodyplay_camera_bg_v1";
  var INK = "#2B2D42";
  var BG = "#FFF4E0";
  var FONT = "'Nunito', 'Arial Rounded MT Bold', 'Helvetica Neue', sans-serif";
  var BODY_SCALE = 0.6;
  var HOME_URL = "../../index.html";
  var GAMES = [
    { id: "eggcarry", label: "Egg Carry", color: "#FF6FB5" },
    { id: "butterfly", label: "Butterfly", color: "#FFC233" },
    { id: "stretcher", label: "Team Stretcher", color: "#2BC48A" },
    { id: "bubblepop", label: "Bubble Pop", color: "#1FB5FF" },
    { id: "freezedance", label: "Freeze Dance", color: "#7C5CFF" },
    { id: "copyshape", label: "Copy the Shape", color: "#FF8A3D" },
    { id: "walldodge", label: "Wall Dodge", color: "#2BC48A" },
    { id: "monsters", label: "Mirror Monsters", color: "#FF5A5F" },
    { id: "jumprace", label: "Jump Race", color: "#1FB5FF" }
  ];

  var canvas = document.getElementById("game-canvas");
  var ctx = canvas.getContext("2d");
  var statusEl = document.getElementById("status-msg");
  var params = new URLSearchParams(global.location.search);

  var W = 0, H = 0, U = 1;
  var lastNow = 0;
  var leaving = false;

  var savedCamera = null;
  var savedMirror = null;
  var showCamera = true;
  try {
    savedCamera = global.localStorage.getItem(CAMERA_KEY);
    savedMirror = global.localStorage.getItem(MIRROR_KEY);
    showCamera = global.localStorage.getItem(CAMERA_BG_KEY) !== "0";
  } catch (e) { savedCamera = null; }
  if (params.get("mirror") === "1" || params.get("mirror") === "0") { savedMirror = params.get("mirror"); }
  var tracker = global.BodyTrack.create({
    canvas: canvas,
    camera: params.get("cam") || savedCamera || "wide",
    maxPlayers: 6,
    model: params.get("model") || "full",
    mirror: savedMirror === "1" ? true : (savedMirror === "0" ? false : null),
    bodyScale: parseFloat(params.get("scale")) || BODY_SCALE,
    demo: parseInt(params.get("demo"), 10) || 0,
    onStatus: function (s, msg) {
      statusEl.textContent = msg;
      statusEl.classList.toggle("hidden", s === "ready");
      statusEl.classList.toggle("error", s === "error");
    }
  });

  var buttonSpecs = [{ id: "home", icon: "home", color: "#FF5A5F" }];
  GAMES.forEach(function (g) { buttonSpecs.push({ id: g.id, icon: "", color: g.color }); });
  var menu = global.HoverButtons.create({
    buttons: buttonSpecs,
    onSelect: onSelect,
    onProgress: function (p) { Audio.hoverTick(p); }
  });

  /**
   * Navigates to a game page, or to the hub for the home button.
   *
   * @param {string} id Button id: "home" or a game folder name.
   */
  function onSelect(id) {
    if (leaving) { return; }
    leaving = true;
    Audio.select();
    global.location.href = id === "home" ? HOME_URL : id + "/index.html";
  }

  /** Resizes the canvas to the window (device-pixel sharp) and lays out the buttons. */
  function resize() {
    var dpr = Math.min(global.devicePixelRatio || 1, 2);
    W = global.innerWidth;
    H = global.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = W + "px";
    canvas.style.height = H + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    U = Math.min(W / 1920, H / 1080);
    layout();
  }

  /** Positions the home button in the top strip and the 3x3 tile grid below it. */
  function layout() {
    var strip = 120 * U, margin = 90 * U, gap = 28 * U, bottom = 36 * U;
    var home = 100 * U;
    var tileW = (W - 2 * margin - 2 * gap) / 3;
    var tileH = (H - strip - bottom - 2 * gap) / 3;
    var rects = [{ x: margin, y: (strip - home) / 2 + 4 * U, w: home, h: home }];
    for (var i = 0; i < GAMES.length; i++) {
      rects.push({
        x: margin + (i % 3) * (tileW + gap),
        y: strip + Math.floor(i / 3) * (tileH + gap),
        w: tileW,
        h: tileH
      });
    }
    menu.layout(rects);
  }

  /**
   * Returns every tracked hand point.
   *
   * @returns {Array<{x:number,y:number}>} Hand points [px].
   */
  function allHands() {
    var hands = [];
    tracker.players.forEach(function (p) { hands = hands.concat(global.BodyTrack.handPoints(p)); });
    return hands;
  }

  /** Draws the flat background and, unless hidden, the washed-out camera image. */
  function drawBackground() {
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, W, H);
    if (showCamera) {
      tracker.drawVideo(ctx, 0.6);
      ctx.fillStyle = "rgba(255, 244, 224, 0.35)";
      ctx.fillRect(0, 0, W, H);
    }
  }

  /** Draws every tracked player as hand blobs then a head blob. */
  function drawPlayers() {
    tracker.players.forEach(function (p) {
      global.BodyTrack.drawHandBlobs(ctx, p, 1);
      global.BodyTrack.drawHeadBlob(ctx, p, 1);
    });
  }

  /**
   * Strokes a polyline with round caps.
   *
   * @param {Array<number>} pts Flat list x0, y0, x1, y1, ... [px].
   */
  function line(pts) {
    ctx.beginPath();
    ctx.moveTo(pts[0], pts[1]);
    for (var i = 2; i < pts.length; i += 2) { ctx.lineTo(pts[i], pts[i + 1]); }
    ctx.stroke();
  }

  /**
   * Fills a circle.
   *
   * @param {number} x Centre x [px].
   * @param {number} y Centre y [px].
   * @param {number} r Radius [px].
   * @param {string} color Fill colour.
   */
  function disc(x, y, r, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  /**
   * Fills a five-point star.
   *
   * @param {number} x Centre x [px].
   * @param {number} y Centre y [px].
   * @param {number} r Outer radius [px].
   * @param {string} color Fill colour.
   */
  function star(x, y, r, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    for (var i = 0; i < 10; i++) {
      var a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.45 : r;
      ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fill();
  }

  /** Pictogram drawing functions, `(cx, cy, s)` with the centre and the box size [px]. */
  var PICTOGRAMS = {
    eggcarry: function (cx, cy, s) {
      ctx.fillStyle = "#FF8A3D";
      ctx.beginPath(); ctx.ellipse(cx, cy + s * 0.38, s * 0.42, s * 0.12, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#B5651D"; ctx.lineWidth = s * 0.03; ctx.lineCap = "round";
      line([cx - s * 0.3, cy + s * 0.36, cx - s * 0.1, cy + s * 0.42]);
      line([cx + s * 0.3, cy + s * 0.36, cx + s * 0.1, cy + s * 0.42]);
      ctx.fillStyle = "#7C5CFF";
      ctx.beginPath(); ctx.ellipse(cx - s * 0.2, cy + s * 0.02, s * 0.15, s * 0.11, 0.3, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(cx + s * 0.2, cy + s * 0.02, s * 0.15, s * 0.11, -0.3, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#FFFFFF"; ctx.strokeStyle = INK; ctx.lineWidth = s * 0.035;
      ctx.beginPath(); ctx.ellipse(cx, cy - s * 0.13, s * 0.16, s * 0.21, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      disc(cx - s * 0.05, cy - s * 0.2, s * 0.03, "#FFC233");
      disc(cx + s * 0.06, cy - s * 0.08, s * 0.025, "#FF5A5F");
    },
    butterfly: function (cx, cy, s) {
      ctx.fillStyle = "#1FB5FF";
      ctx.beginPath(); ctx.ellipse(cx, cy + s * 0.34, s * 0.3, s * 0.13, 0, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(cx - s * 0.26, cy + s * 0.3, s * 0.1, s * 0.07, -0.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#FF5A5F";
      ctx.beginPath(); ctx.ellipse(cx - s * 0.2, cy - s * 0.12, s * 0.2, s * 0.26, -0.5, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(cx + s * 0.2, cy - s * 0.12, s * 0.2, s * 0.26, 0.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#7C5CFF";
      ctx.beginPath(); ctx.ellipse(cx - s * 0.14, cy + s * 0.14, s * 0.12, s * 0.15, 0.5, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(cx + s * 0.14, cy + s * 0.14, s * 0.12, s * 0.15, -0.5, 0, Math.PI * 2); ctx.fill();
      disc(cx - s * 0.22, cy - s * 0.14, s * 0.06, "#FFFFFF");
      disc(cx + s * 0.22, cy - s * 0.14, s * 0.06, "#FFFFFF");
      ctx.fillStyle = INK;
      ctx.beginPath(); ctx.ellipse(cx, cy, s * 0.04, s * 0.22, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = INK; ctx.lineWidth = s * 0.025; ctx.lineCap = "round";
      line([cx - s * 0.01, cy - s * 0.2, cx - s * 0.1, cy - s * 0.4]);
      line([cx + s * 0.01, cy - s * 0.2, cx + s * 0.1, cy - s * 0.4]);
    },
    stretcher: function (cx, cy, s) {
      ctx.fillStyle = "#FF5A5F";
      disc(cx - s * 0.4, cy + s * 0.12, s * 0.13, "#FF5A5F");
      disc(cx + s * 0.4, cy + s * 0.12, s * 0.13, "#7C5CFF");
      disc(cx - s * 0.4, cy + s * 0.37, s * 0.1, "#FF5A5F");
      disc(cx + s * 0.4, cy + s * 0.37, s * 0.1, "#7C5CFF");
      ctx.strokeStyle = INK; ctx.lineWidth = s * 0.06; ctx.lineCap = "round";
      line([cx - s * 0.4, cy + s * 0.12, cx + s * 0.4, cy + s * 0.12]);
      ctx.fillStyle = "#FFC233";
      ctx.beginPath(); ctx.ellipse(cx, cy - s * 0.04, s * 0.22, s * 0.13, 0, 0, Math.PI * 2); ctx.fill();
      disc(cx - s * 0.2, cy - s * 0.1, s * 0.11, "#FFC233");
      disc(cx - s * 0.28, cy - s * 0.2, s * 0.04, "#FFC233");
      disc(cx - s * 0.13, cy - s * 0.21, s * 0.04, "#FFC233");
      ctx.strokeStyle = INK; ctx.lineWidth = s * 0.02;
      line([cx - s * 0.26, cy - s * 0.1, cx - s * 0.2, cy - s * 0.08]);
      line([cx - s * 0.16, cy - s * 0.11, cx - s * 0.1, cy - s * 0.09]);
      ctx.fillStyle = INK; ctx.font = "900 " + Math.round(s * 0.2) + "px " + FONT;
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("z", cx + s * 0.18, cy - s * 0.27);
      ctx.font = "900 " + Math.round(s * 0.14) + "px " + FONT;
      ctx.fillText("z", cx + s * 0.32, cy - s * 0.4);
    },
    bubblepop: function (cx, cy, s) {
      disc(cx - s * 0.05, cy + s * 0.08, s * 0.3, "#FFFFFF");
      disc(cx - s * 0.05, cy + s * 0.08, s * 0.25, "#1FB5FF");
      disc(cx - s * 0.15, cy - s * 0.02, s * 0.06, "#FFFFFF");
      star(cx + s * 0.3, cy - s * 0.3, s * 0.17, "#FFC233");
      disc(cx - s * 0.33, cy - s * 0.28, s * 0.12, "#FF5A5F");
      disc(cx - s * 0.33, cy - s * 0.4, s * 0.04, "#2BC48A");
      disc(cx + s * 0.34, cy + s * 0.3, s * 0.08, "#7C5CFF");
    },
    freezedance: function (cx, cy, s) {
      ctx.strokeStyle = INK;
      ctx.lineWidth = s * 0.07;
      ctx.lineCap = "round";
      line([cx - s * 0.32, cy + s * 0.25, cx - s * 0.32, cy - s * 0.3, cx - s * 0.02, cy - s * 0.38, cx - s * 0.02, cy + s * 0.17]);
      ctx.fillStyle = INK;
      ctx.beginPath(); ctx.ellipse(cx - s * 0.4, cy + s * 0.27, s * 0.12, s * 0.09, -0.4, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(cx - s * 0.1, cy + s * 0.19, s * 0.12, s * 0.09, -0.4, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#1FB5FF";
      ctx.lineWidth = s * 0.06;
      for (var i = 0; i < 3; i++) {
        var a = i * Math.PI / 3, dx = Math.cos(a) * s * 0.26, dy = Math.sin(a) * s * 0.26;
        line([cx + s * 0.3 - dx, cy + s * 0.05 - dy, cx + s * 0.3 + dx, cy + s * 0.05 + dy]);
      }
    },
    copyshape: function (cx, cy, s) {
      var strokes = [[0, -0.18, 0, 0.12], [0, -0.08, -0.3, -0.4], [0, -0.08, 0.3, -0.4], [0, 0.12, -0.2, 0.42], [0, 0.12, 0.2, 0.42]];
      var pass = [[INK, 0.12], ["#FFFFFF", 0.05]];
      ctx.lineCap = "round";
      pass.forEach(function (p) {
        ctx.strokeStyle = p[0];
        ctx.lineWidth = s * p[1];
        ctx.beginPath(); ctx.arc(cx, cy - s * 0.3, s * 0.12, 0, Math.PI * 2); ctx.stroke();
        strokes.forEach(function (q) { line([cx + q[0] * s, cy + q[1] * s, cx + q[2] * s, cy + q[3] * s]); });
      });
    },
    walldodge: function (cx, cy, s) {
      ctx.fillStyle = INK;
      ctx.fillRect(cx - s * 0.42, cy - s * 0.4, s * 0.84, s * 0.8);
      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath(); ctx.arc(cx, cy - s * 0.1, s * 0.15, Math.PI, 0); ctx.lineTo(cx + s * 0.15, cy + s * 0.4); ctx.lineTo(cx - s * 0.15, cy + s * 0.4); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = "#FFC233";
      ctx.lineWidth = s * 0.04;
      line([cx - s * 0.42, cy - s * 0.2, cx - s * 0.18, cy - s * 0.2]);
      line([cx + s * 0.18, cy - s * 0.2, cx + s * 0.42, cy - s * 0.2]);
      line([cx - s * 0.42, cy + s * 0.05, cx - s * 0.18, cy + s * 0.05]);
      line([cx + s * 0.18, cy + s * 0.05, cx + s * 0.42, cy + s * 0.05]);
    },
    monsters: function (cx, cy, s) {
      ctx.fillStyle = INK;
      ctx.beginPath(); ctx.moveTo(cx - s * 0.3, cy - s * 0.2); ctx.lineTo(cx - s * 0.38, cy - s * 0.45); ctx.lineTo(cx - s * 0.12, cy - s * 0.3); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.moveTo(cx + s * 0.3, cy - s * 0.2); ctx.lineTo(cx + s * 0.38, cy - s * 0.45); ctx.lineTo(cx + s * 0.12, cy - s * 0.3); ctx.closePath(); ctx.fill();
      disc(cx, cy + s * 0.05, s * 0.4, "#7C5CFF");
      disc(cx - s * 0.15, cy - s * 0.05, s * 0.11, "#FFFFFF");
      disc(cx + s * 0.15, cy - s * 0.05, s * 0.11, "#FFFFFF");
      disc(cx - s * 0.14, cy - s * 0.03, s * 0.05, INK);
      disc(cx + s * 0.16, cy - s * 0.03, s * 0.05, INK);
      ctx.fillStyle = INK;
      ctx.beginPath(); ctx.arc(cx, cy + s * 0.12, s * 0.2, 0, Math.PI); ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(cx - s * 0.12, cy + s * 0.12, s * 0.07, s * 0.07);
      ctx.fillRect(cx + s * 0.05, cy + s * 0.12, s * 0.07, s * 0.07);
    },
    jumprace: function (cx, cy, s) {
      ctx.strokeStyle = INK;
      ctx.lineWidth = s * 0.06;
      ctx.lineCap = "round";
      line([cx - s * 0.45, cy + s * 0.4, cx + s * 0.45, cy + s * 0.4]);
      line([cx + s * 0.3, cy + s * 0.4, cx + s * 0.3, cy - s * 0.35]);
      ctx.fillStyle = "#FF5A5F";
      ctx.beginPath(); ctx.moveTo(cx + s * 0.3, cy - s * 0.35); ctx.lineTo(cx + s * 0.05, cy - s * 0.25); ctx.lineTo(cx + s * 0.3, cy - s * 0.12); ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath(); ctx.ellipse(cx - s * 0.22, cy + s * 0.37, s * 0.12, s * 0.025, 0, 0, Math.PI * 2); ctx.fill();
      disc(cx - s * 0.2, cy - s * 0.05, s * 0.2, "#2BC48A");
      disc(cx - s * 0.26, cy - s * 0.08, s * 0.035, "#FFFFFF");
      disc(cx - s * 0.14, cy - s * 0.08, s * 0.035, "#FFFFFF");
      disc(cx - s * 0.42, cy - s * 0.25, s * 0.07, "#2BC48A");
      disc(cx + s * 0.02, cy - s * 0.25, s * 0.07, "#2BC48A");
    }
  };

  /** Draws each tile's pictogram and name on top of the card drawn by `HoverButtons`. */
  function drawTiles() {
    GAMES.forEach(function (g) {
      var b = menu.get(g.id);
      var grow = b.hot ? 1.06 : 1;
      var w = b.w * grow, h = b.h * grow;
      var x = b.x - (w - b.w) / 2, y = b.y - (h - b.h) / 2;
      ctx.save();
      PICTOGRAMS[g.id](x + w / 2, y + h * 0.42, Math.min(w * 0.5, h * 0.62));
      ctx.restore();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = b.progress > 0.9 ? "#FFFFFF" : INK;
      ctx.font = "900 " + Math.round(Math.min(w * 0.085, h * 0.15)) + "px " + FONT;
      ctx.fillText(g.label, x + w / 2, y + h * 0.86);
    });
  }

  /** Draws the flat "BodyPlay" title in the top strip. */
  function drawTitle() {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "900 " + Math.round(84 * U) + "px " + FONT;
    ctx.lineJoin = "round";
    ctx.lineWidth = 14 * U;
    ctx.strokeStyle = "#FFFFFF";
    ctx.strokeText("BodyPlay", W / 2, 64 * U);
    ctx.fillStyle = "#FF5A5F";
    ctx.fillText("BodyPlay", W / 2, 64 * U);
  }

  /**
   * Main loop: tracking, menu dwell and drawing.
   *
   * @param {number} now requestAnimationFrame timestamp [ms].
   */
  function frame(now) {
    var dt = Math.min(100, lastNow ? now - lastNow : 16);
    lastNow = now;
    tracker.update(now);
    tracker.players.forEach(function (p) { if (p.isNew) { Audio.join(); } });
    drawBackground();
    if (!leaving) { menu.update(allHands(), dt); }
    drawTitle();
    menu.draw(ctx);
    drawTiles();
    drawPlayers();
    global.requestAnimationFrame(frame);
  }

  /**
   * Handles a tap or click: starts audio and presses the button under it.
   *
   * @param {PointerEvent} e Pointer event.
   */
  function onPointer(e) {
    unlockAudio();
    var r = canvas.getBoundingClientRect();
    menu.tap(e.clientX - r.left, e.clientY - r.top);
  }

  /** Tries to start audio; browsers may need a touch first. */
  function unlockAudio() {
    Audio.unlock();
    document.getElementById("sound-hint").classList.toggle("hidden", Audio.isRunning());
  }

  /** Keeps the screen awake while the page is visible (where supported). */
  function keepAwake() {
    if (!navigator.wakeLock || document.visibilityState !== "visible") { return; }
    navigator.wakeLock.request("screen").catch(function () { /* not granted */ });
  }

  resize();
  global.addEventListener("resize", resize);
  canvas.addEventListener("pointerdown", onPointer);
  global.addEventListener("pointerdown", unlockAudio);
  global.addEventListener("touchend", unlockAudio);
  global.addEventListener("keydown", function (e) {
    if (e.key === "Escape" || e.key === "Backspace" || e.keyCode === 10009) { onSelect("home"); }
  });
  unlockAudio();
  global.setTimeout(unlockAudio, 400);
  keepAwake();
  global.requestAnimationFrame(frame);
  tracker.start().catch(function () { /* status element shows the error */ });
})(window);
