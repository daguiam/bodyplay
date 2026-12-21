/**
 * @file main.js
 * @description Jump Race: a body-controlled kids' game. Each player gets a
 * horizontal lane with a blob runner; every real jump (seen by the phone
 * camera as the head rising above its slowly adapting baseline and coming
 * back down) moves that runner forward 1/25 of the track. First runner to the
 * chequered flag wins; the race also ends after 60 s.
 *
 * Players are head blobs with hand blobs drawn in the upper area. Menus are
 * chosen by holding a hand blob over a big button, or by tap/click.
 *
 * Main components:
 * - Game states: "loading", "lobby", "countdown", "play", "results", "error".
 * - Jump detection per player (`detectJump`) and runner tween/hop animation.
 * - Lanes, runners, finish line, HUD and results drawn on one canvas.
 * - Demo mode (`?demo=N`): simulated jumps per player for testing.
 */
(function (global) {
  "use strict";

  var Audio = global.BodyPlayAudio;
  var ROUND_MS = 60000;
  var COUNTDOWN_MS = 3000;
  var FINISH_HOLD_MS = 2200;
  var STEPS = 25;
  var JUMP_RISE = 0.35;
  var JUMP_MIN_GAP_MS = 250;
  var BASELINE_TAU_MS = 1500;
  var UP_TIMEOUT_MS = 1500;
  var CAMERA_KEY = "jogostv_bubblepop_camera_v1";
  var MIRROR_KEY = "jogostv_bubblepop_mirror_v1";
  var INK = "#2B2D42";
  var BG = "#FFF4E0";
  var CAMERA_BADGES = { front: "☺", back: "1×", wide: "0.5×" };
  var BODY_SCALE = 0.6;
  var MAX_PLAYERS = 6;
  var LANES_TOP = 0.45;
  var FONT = "'Nunito', 'Arial Rounded MT Bold', 'Helvetica Neue', sans-serif";

  var canvas = document.getElementById("game-canvas");
  var ctx = canvas.getContext("2d");
  var statusEl = document.getElementById("status-msg");
  var params = new URLSearchParams(global.location.search);
  var demoMode = (parseInt(params.get("demo"), 10) || 0) > 0;

  var W = 0, H = 0, U = 1;
  var state = "loading";
  var stateAt = 0;
  var lastNow = 0;
  var lastCountdown = -1;
  var wakeLock = null;
  var racers = [];
  var detectors = {};
  var winner = null;
  var finishAt = 0;
  var particles = [];

  var savedCamera = null;
  var savedMirror = null;
  try {
    savedCamera = global.localStorage.getItem(CAMERA_KEY);
    savedMirror = global.localStorage.getItem(MIRROR_KEY);
  } catch (e) { savedCamera = null; }
  if (params.get("mirror") === "1" || params.get("mirror") === "0") { savedMirror = params.get("mirror"); }
  var tracker = global.BodyTrack.create({
    canvas: canvas,
    camera: params.get("cam") || savedCamera || "wide",
    maxPlayers: MAX_PLAYERS,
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

  var lobbyMenu = global.HoverButtons.create({
    buttons: [
      { id: "exit", icon: "home", color: "#FF5A5F" },
      { id: "play", icon: "play", color: "#2BC48A" },
      { id: "camera", icon: "camera", color: "#1FB5FF" },
      { id: "mirror", icon: "mirror", color: "#7C5CFF" }
    ],
    onSelect: onMenu,
    onProgress: function (p) { Audio.hoverTick(p); }
  });
  var resultsMenu = global.HoverButtons.create({
    buttons: [
      { id: "menu", icon: "home", color: "#7C5CFF" },
      { id: "again", icon: "again", color: "#2BC48A" }
    ],
    onSelect: onMenu,
    onProgress: function (p) { Audio.hoverTick(p); }
  });

  /**
   * Handles a completed menu selection.
   *
   * @param {string} id Button id.
   */
  function onMenu(id) {
    Audio.select();
    if (id === "play" || id === "again") {
      setState("countdown");
    } else if (id === "camera") {
      var order = ["front", "back", "wide"];
      var next = order[(order.indexOf(tracker.cameraMode) + 1) % order.length];
      try { global.localStorage.setItem(CAMERA_KEY, next); } catch (e) { /* storage unavailable */ }
      tracker.setCamera(next);
      updateCameraLabel();
    } else if (id === "mirror") {
      tracker.mirror = !tracker.isMirrored();
      try { global.localStorage.setItem(MIRROR_KEY, tracker.mirror ? "1" : "0"); } catch (e) { /* storage unavailable */ }
      tracker.reset();
      updateCameraLabel();
    } else if (id === "menu") {
      setState("lobby");
    } else if (id === "exit") {
      global.location.href = "../index.html";
    }
  }

  /** Shows the camera (☺ front, 1× back, 0.5× wide) and mirror state (✓ / ✕) on the button badges. */
  function updateCameraLabel() {
    lobbyMenu.get("camera").badge = CAMERA_BADGES[tracker.cameraMode] || "";
    lobbyMenu.get("mirror").badge = tracker.isMirrored() ? "✓" : "✕";
    lobbyMenu.get("camera").icon = tracker.cameraMode === "wide" ? "wide" : "camera";
  }

  /**
   * Enters a game state and resets what that state needs.
   *
   * @param {string} next State name.
   */
  function setState(next) {
    state = next;
    stateAt = lastNow;
    if (next === "countdown") {
      racers = [];
      detectors = {};
      winner = null;
      particles = [];
      lastCountdown = -1;
    } else if (next === "play") {
      startRace();
    } else if (next === "results") {
      Audio.stopMusic();
      Audio.fanfare();
      resultsMenu.reset();
    } else if (next === "lobby") {
      Audio.stopMusic();
      lobbyMenu.reset();
    }
    layout();
  }

  /**
   * Builds one racer per player in view (one lane each). Returns to the lobby
   * when nobody is in view.
   */
  function startRace() {
    racers = tracker.players.map(function (p) {
      return {
        slot: p.slot, color: p.color, jumps: 0, shown: 0, hop: 0, lastJump: 0,
        finished: false, demoNext: lastNow + 700 + Math.random() * 900,
        demoRate: 0.6 + Math.random() * 0.8
      };
    });
    detectors = {};
    if (racers.length === 0) { setState("lobby"); return; }
    Audio.startMusic();
  }

  /** Resizes the canvas to the window (device-pixel sharp) and lays out menus. */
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

  /** Positions the lobby (home, play, camera, mirror) and results buttons for the current screen size. */
  function layout() {
    var big = 300 * U, small = 220 * U, mid = H * 0.36, side = 60 * U;
    var tool = 180 * U, gap = 24 * U;
    lobbyMenu.layout([
      { x: side, y: mid - small / 2, w: small, h: small },
      { x: W / 2 - big / 2, y: mid - big / 2, w: big, h: big },
      { x: W - side - tool, y: mid - tool - gap / 2, w: tool, h: tool },
      { x: W - side - tool, y: mid + gap / 2, w: tool, h: tool }
    ]);
    resultsMenu.layout([
      { x: side, y: mid - small / 2, w: small, h: small },
      { x: W - side - big, y: mid - big / 2, w: big, h: big }
    ]);
  }

  /**
   * Detects one jump of a player: the head must rise above its adapting
   * baseline by more than `JUMP_RISE` x shoulder width and then come back
   * down; jumps are at least `JUMP_MIN_GAP_MS` apart.
   *
   * @param {Object} p Tracked player.
   * @param {number} now Timestamp [ms].
   * @param {number} dt Frame time [ms].
   * @returns {boolean} True on the frame a jump completes.
   */
  function detectJump(p, now, dt) {
    var h = global.BodyTrack.headPoint(p);
    if (!h) { return false; }
    var d = detectors[p.slot];
    if (!d) { d = detectors[p.slot] = { base: h.y, up: false, upAt: 0, last: -1e9 }; }
    var thr = JUMP_RISE * p.size;
    var rise = d.base - h.y;
    if (!d.up) {
      d.base += (h.y - d.base) * (1 - Math.exp(-dt / BASELINE_TAU_MS));
      if (rise > thr) { d.up = true; d.upAt = now; }
      return false;
    }
    if (rise < thr * 0.5) {
      d.up = false;
      if (now - d.last >= JUMP_MIN_GAP_MS) { d.last = now; return true; }
    } else if (now - d.upAt > UP_TIMEOUT_MS) {
      d.up = false;
      d.base = h.y;
    }
    return false;
  }

  /**
   * Moves a racer one step: sound, hop, particles, win check.
   *
   * @param {Object} r Racer.
   * @param {number} now Timestamp [ms].
   */
  function registerJump(r, now) {
    if (r.finished || winner) { return; }
    r.jumps += 1;
    r.hop = 1;
    r.lastJump = now;
    Audio.pop(Math.min(7, Math.floor(r.jumps / STEPS * 8)), false);
    if (r.jumps >= STEPS) {
      r.finished = true;
      winner = r;
      finishAt = now;
      Audio.fanfare();
      for (var i = 0; i < 40; i++) {
        var a = Math.random() * Math.PI * 2, sp = (200 + Math.random() * 400) * U;
        particles.push({ x: 0, y: 0, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 200 * U, r: (5 + Math.random() * 8) * U, color: global.BodyTrack.COLORS[(i + r.slot) % global.BodyTrack.COLORS.length].hex, life: 1, atRacer: r });
      }
    }
  }

  /**
   * Returns the lane geometry for the current racers.
   *
   * @returns {{top:number,laneH:number,left:number,right:number}} Lane area [px].
   */
  function laneGeometry() {
    var top = H * LANES_TOP;
    var n = Math.max(1, racers.length);
    return { top: top, laneH: Math.min(170 * U, (H - top - 12 * U) / n), left: 150 * U, right: W - 190 * U };
  }

  /**
   * Advances jump detection (or simulated jumps in demo mode), tweens and effects.
   *
   * @param {number} now Timestamp [ms].
   * @param {number} dt Frame time [ms].
   */
  function updatePlay(now, dt) {
    var s = dt / 1000;
    racers.forEach(function (r) {
      var p = null;
      tracker.players.forEach(function (q) { if (q.slot === r.slot) { p = q; } });
      if (demoMode) {
        if (now >= r.demoNext) {
          r.demoNext = now + (400 + Math.random() * 1000) / r.demoRate;
          registerJump(r, now);
        }
      } else if (p && detectJump(p, now, dt)) {
        registerJump(r, now);
      }
      r.shown += (r.jumps / STEPS - r.shown) * (1 - Math.exp(-s * 9));
      r.hop = Math.max(0, r.hop - s / 0.45);
    });
    particles.forEach(function (q) {
      q.life -= s * 0.8;
      q.vy += 700 * U * s;
      q.x += q.vx * s;
      q.y += q.vy * s;
    });
    particles = particles.filter(function (q) { return q.life > 0; });
  }

  /** Draws the camera image washed out over the flat background. */
  function drawBackground() {
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, W, H);
    tracker.drawVideo(ctx, 0.6);
    ctx.fillStyle = "rgba(255, 244, 224, 0.35)";
    ctx.fillRect(0, 0, W, H);
  }

  /**
   * Draws bold centred text with an optional white outline.
   *
   * @param {string} str Text.
   * @param {number} x Centre x [px].
   * @param {number} y Centre y [px].
   * @param {number} size Font size [px].
   * @param {string} color Fill colour.
   * @param {string} [outline] Outline colour.
   */
  function text(str, x, y, size, color, outline) {
    ctx.font = "900 " + Math.round(size) + "px " + FONT;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if (outline) {
      ctx.lineJoin = "round";
      ctx.lineWidth = size * 0.18;
      ctx.strokeStyle = outline;
      ctx.strokeText(str, x, y);
    }
    ctx.fillStyle = color;
    ctx.fillText(str, x, y);
  }

  /** Draws every tracked player as a head blob with hand blobs, with a hello ring on join. */
  function drawPlayers() {
    tracker.players.forEach(function (p) {
      global.BodyTrack.drawHandBlobs(ctx, p, 1);
      global.BodyTrack.drawHeadBlob(ctx, p, 1);
      var age = lastNow - p.joinedAt;
      var hp = global.BodyTrack.headPoint(p);
      if (age < 1200 && hp) {
        ctx.save();
        ctx.globalAlpha = 1 - age / 1200;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 10 * U;
        ctx.beginPath();
        ctx.arc(hp.x, hp.y, hp.r * (1 + age / 400), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    });
  }

  /**
   * Draws a small blob face (player chip, runner and lobby pictures).
   *
   * @param {number} x Centre x [px].
   * @param {number} y Centre y [px].
   * @param {number} r Radius [px].
   * @param {string} color Fill colour.
   * @param {boolean} face Whether to draw eyes and a smile.
   */
  function drawMiniBlob(x, y, r, color, face) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * 0.92, 0, 0, Math.PI * 2);
    ctx.fill();
    if (!face) { return; }
    ctx.lineWidth = Math.max(3, r * 0.08);
    ctx.strokeStyle = "#FFFFFF";
    ctx.stroke();
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.arc(x - r * 0.32, y - r * 0.15, r * 0.2, 0, Math.PI * 2);
    ctx.arc(x + r * 0.32, y - r * 0.15, r * 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.arc(x - r * 0.3, y - r * 0.12, r * 0.1, 0, Math.PI * 2);
    ctx.arc(x + r * 0.34, y - r * 0.12, r * 0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(x, y + r * 0.15, r * 0.25, Math.PI * 0.15, Math.PI * 0.85);
    ctx.stroke();
  }

  /**
   * Draws a blob hand with an arrow pointing right (at a button beside it).
   *
   * @param {number} x Hand centre x [px].
   * @param {number} y Hand centre y [px].
   */
  function drawPointer(x, y) {
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.moveTo(x + 95 * U, y);
    ctx.lineTo(x + 50 * U, y - 34 * U);
    ctx.lineTo(x + 50 * U, y + 34 * U);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.arc(x, y, 46 * U, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#FFC233";
    ctx.beginPath();
    ctx.arc(x, y, 36 * U, 0, Math.PI * 2);
    ctx.fill();
  }

  /**
   * Draws an upward arrow.
   *
   * @param {number} x Centre x [px].
   * @param {number} y Centre y [px].
   * @param {number} s Height [px].
   * @param {string} color Fill colour.
   */
  function drawUpArrow(x, y, s, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, y - s / 2);
    ctx.lineTo(x + s * 0.45, y);
    ctx.lineTo(x + s * 0.17, y);
    ctx.lineTo(x + s * 0.17, y + s / 2);
    ctx.lineTo(x - s * 0.17, y + s / 2);
    ctx.lineTo(x - s * 0.17, y);
    ctx.lineTo(x - s * 0.45, y);
    ctx.closePath();
    ctx.fill();
  }

  /**
   * Draws a chequered strip (finish line).
   *
   * @param {number} x Left [px].
   * @param {number} y Top [px].
   * @param {number} w Width [px].
   * @param {number} h Height [px].
   */
  function drawChequered(x, y, w, h) {
    var cols = 2, cell = w / cols, rows = Math.max(2, Math.round(h / cell));
    var ch = h / rows;
    for (var i = 0; i < rows; i++) {
      for (var j = 0; j < cols; j++) {
        ctx.fillStyle = (i + j) % 2 ? "#FFFFFF" : INK;
        ctx.fillRect(x + j * cell, y + i * ch, cell, ch);
      }
    }
  }

  /**
   * Draws a runner: head blob with face and two tiny feet that alternate
   * while it moves, lifted by the hop animation.
   *
   * @param {Object} r Racer.
   * @param {number} x Centre x [px].
   * @param {number} ground Ground y [px].
   * @param {number} rad Head radius [px].
   * @param {number} now Timestamp [ms].
   */
  function drawRunner(r, x, ground, rad, now) {
    var moving = Math.abs(r.jumps / STEPS - r.shown) > 0.004;
    var hopY = Math.sin(Math.PI * (1 - r.hop)) * rad * 1.1 * (r.hop > 0 ? 1 : 0);
    var step = moving ? Math.sin(now / 70) : 0;
    var footR = rad * 0.28;
    var y = ground - footR * 1.6 - rad * 0.92 - hopY;
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.ellipse(x - rad * 0.42 + step * rad * 0.22, ground - footR * 0.8 - Math.max(0, -step) * footR * 0.8 - hopY * 0.6, footR * 1.3, footR, 0, 0, Math.PI * 2);
    ctx.ellipse(x + rad * 0.42 - step * rad * 0.22, ground - footR * 0.8 - Math.max(0, step) * footR * 0.8 - hopY * 0.6, footR * 1.3, footR, 0, 0, Math.PI * 2);
    ctx.fill();
    drawMiniBlob(x, y, rad, r.color, true);
    ctx.fillStyle = "rgba(43,45,66,0.15)";
    ctx.beginPath();
    ctx.ellipse(x, ground + 2 * U, rad * (0.9 - hopY / rad * 0.25), rad * 0.12, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  /**
   * Draws the lanes, finish line and runners.
   *
   * @param {number} now Timestamp [ms].
   */
  function drawLanes(now) {
    var g = laneGeometry();
    var rad = Math.min(46 * U, g.laneH * 0.3);
    racers.forEach(function (r, i) {
      var y0 = g.top + i * g.laneH;
      var pad = 5 * U;
      global.HoverButtons.roundRect(ctx, 30 * U, y0 + pad, W - 60 * U, g.laneH - 2 * pad, 24 * U);
      ctx.fillStyle = "rgba(255,255,255,0.62)";
      ctx.fill();
      ctx.lineWidth = 5 * U;
      ctx.strokeStyle = r.color;
      ctx.stroke();
      ctx.fillStyle = r.color;
      ctx.beginPath();
      ctx.arc(60 * U, y0 + g.laneH / 2, 18 * U, 0, Math.PI * 2);
      ctx.fill();
      var ground = y0 + g.laneH - pad - 8 * U;
      ctx.strokeStyle = "rgba(43,45,66,0.25)";
      ctx.lineWidth = 4 * U;
      ctx.setLineDash([16 * U, 14 * U]);
      ctx.beginPath();
      ctx.moveTo(g.left - 30 * U, ground + 4 * U);
      ctx.lineTo(g.right + 30 * U, ground + 4 * U);
      ctx.stroke();
      ctx.setLineDash([]);
      drawChequered(g.right + 30 * U, y0 + pad + 4 * U, 44 * U, g.laneH - 2 * pad - 8 * U);
      r.x = g.left + r.shown * (g.right - g.left);
      r.groundY = ground;
      r.rad = rad;
      drawRunner(r, r.x, ground, rad, now);
    });
    if (winner) {
      drawCrown(winner.x, winner.groundY - winner.rad * 2.9, winner.rad * 1.6);
    }
    particles.forEach(function (q) {
      if (q.atRacer && q.x === 0 && q.y === 0) { q.x = q.atRacer.x; q.y = q.atRacer.groundY - q.atRacer.rad; }
      ctx.globalAlpha = Math.max(0, q.life);
      ctx.fillStyle = q.color;
      ctx.beginPath();
      ctx.arc(q.x, q.y, q.r, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
  }

  /**
   * Draws the lobby with pictures instead of words: player blob chips,
   * a "walk in" hint while nobody is seen, and a bouncing hand pointing at
   * the play button once someone is.
   */
  function drawLobby() {
    var t = lastNow / 1000;
    var n = tracker.players.length;
    var chip = 70 * U, gap = 22 * U;
    var total = MAX_PLAYERS * chip + (MAX_PLAYERS - 1) * gap;
    var cy = H - 90 * U;
    for (var s = 0; s < MAX_PLAYERS; s++) {
      var cx = W / 2 - total / 2 + s * (chip + gap) + chip / 2;
      var here = tracker.players.some(function (p) { return p.slot === s; });
      drawMiniBlob(cx, cy + (here ? Math.sin(t * 6 + s) * 6 * U : 0), chip / 2, here ? global.BodyTrack.COLORS[s].hex : "rgba(43,45,66,0.14)", here);
    }
    if (n === 0) {
      var wx = W / 2 + Math.sin(t * 1.5) * 160 * U;
      ctx.save();
      ctx.setLineDash([18 * U, 14 * U]);
      ctx.lineWidth = 8 * U;
      ctx.strokeStyle = "rgba(43,45,66,0.35)";
      global.HoverButtons.roundRect(ctx, W / 2 - 300 * U, H / 2 - 120 * U, 600 * U, 380 * U, 40 * U);
      ctx.stroke();
      ctx.restore();
      drawMiniBlob(wx, H / 2 + 90 * U + Math.abs(Math.sin(t * 5)) * -20 * U, 95 * U, "#FFC233", true);
    } else {
      var b = lobbyMenu.get("play");
      drawPointer(b.x - 70 * U + Math.abs(Math.sin(t * 4)) * 30 * U, b.y + b.h / 2);
    }
    lobbyMenu.draw(ctx);
  }

  /**
   * Draws the play HUD: the round timer and a flag marker.
   *
   * @param {number} remaining Time left [ms].
   */
  function drawHud(remaining) {
    var r = 70 * U, cx = W / 2, cy = 30 * U + r;
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = remaining < 10000 ? "#FF5A5F" : "#2BC48A";
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r * 0.86, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (remaining / ROUND_MS));
    ctx.closePath();
    ctx.fill();
    text(String(Math.ceil(remaining / 1000)), cx, cy + 3 * U, r * 0.9, "#FFFFFF", INK);
  }

  /**
   * Draws the countdown number and the how-to pictogram.
   *
   * @param {number} elapsed Time since the countdown started [ms].
   */
  function drawCountdown(elapsed) {
    var n = 3 - Math.floor(elapsed / 1000);
    var frac = (elapsed % 1000) / 1000;
    var size = (240 + 110 * (1 - frac)) * U;
    var cy = H * 0.3;
    ctx.fillStyle = ["#2BC48A", "#FFC233", "#1FB5FF", "#FF5A5F"][Math.max(0, n)];
    ctx.beginPath();
    ctx.arc(W / 2, cy, size * 0.75, 0, Math.PI * 2);
    ctx.fill();
    text(n > 0 ? String(n) : "Já!", W / 2, cy + 8 * U, size * (n > 0 ? 1 : 0.6), "#FFFFFF");
    var bounce = Math.abs(Math.sin(lastNow / 260));
    drawMiniBlob(W / 2 - 330 * U, H * 0.3 + 40 * U - bounce * 60 * U, 60 * U, "#FF5A5F", true);
    drawUpArrow(W / 2 - 330 * U, H * 0.3 - 110 * U, 70 * U, "#2BC48A");
    drawChequered(W / 2 + 300 * U, H * 0.3 - 80 * U, 60 * U, 160 * U);
  }

  /** Draws the results: one bar per runner (jumps out of the track), crown on the best. */
  function drawResults() {
    var slots = racers;
    var best = Math.max.apply(null, racers.map(function (r) { return r.jumps; }).concat([1]));
    for (var st = -1; st <= 1; st++) {
      drawStar(W / 2 + st * 130 * U, 110 * U + Math.abs(st) * 25 * U, (st === 0 ? 75 : 55) * U);
    }
    var gap = 40 * U, base = H - 120 * U, maxH = H * 0.5;
    var barW = Math.min(200 * U, (W * 0.62 - gap * (slots.length - 1)) / Math.max(1, slots.length));
    var totalW = slots.length * barW + (slots.length - 1) * gap;
    var t = Math.min(1, (lastNow - stateAt) / 900);
    for (var i = 0; i < slots.length; i++) {
      var r = slots[i];
      var h = Math.max(30 * U, maxH * (r.jumps / STEPS) * t);
      var x = W / 2 - totalW / 2 + i * (barW + gap);
      global.HoverButtons.roundRect(ctx, x, base - h, barW, h, 28 * U);
      ctx.fillStyle = r.color;
      ctx.fill();
      text(String(r.jumps), x + barW / 2, base - h + 50 * U, Math.min(80 * U, barW * 0.45), "#FFFFFF");
      if (r.jumps === best && t >= 1) { drawCrown(x + barW / 2, base - h - 50 * U, Math.min(90 * U, barW * 0.6)); }
    }
    drawChequered(W / 2 - totalW / 2 - 70 * U, base - maxH, 36 * U, maxH);
    resultsMenu.draw(ctx);
  }

  /**
   * Draws a flat yellow star.
   *
   * @param {number} x Centre x [px].
   * @param {number} y Centre y [px].
   * @param {number} r Outer radius [px].
   */
  function drawStar(x, y, r) {
    ctx.fillStyle = "#FFC233";
    ctx.beginPath();
    for (var k = 0; k < 10; k++) {
      var rr = k % 2 ? r * 0.45 : r;
      var a = -Math.PI / 2 + k * Math.PI / 5;
      ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fill();
    ctx.lineWidth = Math.max(3, r * 0.1);
    ctx.strokeStyle = "#FFFFFF";
    ctx.stroke();
  }

  /**
   * Draws a flat yellow crown.
   *
   * @param {number} x Centre x [px].
   * @param {number} y Centre y [px].
   * @param {number} s Width [px].
   */
  function drawCrown(x, y, s) {
    ctx.fillStyle = "#FFC233";
    ctx.beginPath();
    ctx.moveTo(x - s / 2, y + s * 0.3);
    ctx.lineTo(x - s / 2, y - s * 0.25);
    ctx.lineTo(x - s / 4, y + s * 0.02);
    ctx.lineTo(x, y - s * 0.35);
    ctx.lineTo(x + s / 4, y + s * 0.02);
    ctx.lineTo(x + s / 2, y - s * 0.25);
    ctx.lineTo(x + s / 2, y + s * 0.3);
    ctx.closePath();
    ctx.fill();
  }

  /**
   * Main loop: tracking, state logic and drawing.
   *
   * @param {number} now requestAnimationFrame timestamp [ms].
   */
  function frame(now) {
    var dt = Math.min(100, lastNow ? now - lastNow : 16);
    lastNow = now;
    tracker.update(now);
    tracker.players.forEach(function (p) { if (p.isNew) { Audio.join(); } });
    var elapsed = now - stateAt;

    drawBackground();
    if (state === "lobby") {
      lobbyMenu.update(allHands(), dt);
      drawPlayers();
      drawLobby();
    } else if (state === "countdown") {
      var n = 3 - Math.floor(elapsed / 1000);
      if (n !== lastCountdown) { lastCountdown = n; Audio.countdown(Math.max(0, n)); }
      drawPlayers();
      drawCountdown(elapsed);
      if (elapsed >= COUNTDOWN_MS + 400) { setState("play"); }
    } else if (state === "play") {
      updatePlay(now, dt);
      drawLanes(now);
      drawPlayers();
      drawHud(Math.max(0, ROUND_MS - elapsed));
      if (elapsed >= ROUND_MS || (winner && now - finishAt >= FINISH_HOLD_MS)) { setState("results"); }
    } else if (state === "results") {
      resultsMenu.update(allHands(), dt);
      drawPlayers();
      drawResults();
    } else {
      drawPlayers();
    }
    global.requestAnimationFrame(frame);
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

  /** Keeps the screen awake while the game is visible (where supported). */
  function keepAwake() {
    if (!navigator.wakeLock || document.visibilityState !== "visible") { return; }
    navigator.wakeLock.request("screen").then(function (l) { wakeLock = l; }).catch(function () { wakeLock = null; });
  }

  /**
   * Handles a tap or click: starts audio and presses the menu button under it.
   *
   * @param {PointerEvent} e Pointer event.
   */
  function onPointer(e) {
    unlockAudio();
    var r = canvas.getBoundingClientRect();
    var x = e.clientX - r.left, y = e.clientY - r.top;
    if (state === "lobby") { lobbyMenu.tap(x, y); }
    else if (state === "results") { resultsMenu.tap(x, y); }
  }

  /** Tries to start audio; browsers may need a touch first. */
  function unlockAudio() {
    Audio.unlock();
    document.getElementById("sound-hint").classList.toggle("hidden", Audio.isRunning());
  }

  resize();
  updateCameraLabel();
  global.addEventListener("resize", resize);
  canvas.addEventListener("pointerdown", onPointer);
  global.addEventListener("pointerdown", unlockAudio);
  global.addEventListener("touchend", unlockAudio);
  global.addEventListener("keydown", function (e) {
    if (e.key === "Escape" || e.key === "Backspace" || e.keyCode === 10009) { global.location.href = "../index.html"; }
  });
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible" && !wakeLock) { keepAwake(); }
    if (document.visibilityState !== "visible") { wakeLock = null; }
  });
  unlockAudio();
  global.setTimeout(unlockAudio, 400);
  keepAwake();
  global.requestAnimationFrame(frame);
  tracker.start().then(function () {
    updateCameraLabel();
    setState("lobby");
  }).catch(function () {
    state = "error";
  });
})(window);
