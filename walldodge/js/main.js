/**
 * @file main.js
 * @description Wall Dodge: a body-controlled kids' game. A coloured wall grows
 * towards the players with rounded holes cut out; when it arrives, each
 * player's head and both hands must lie inside a hole to score. Seen by the
 * phone camera; each player is a head blob with two open-hand blobs.
 *
 * The body is the main interface: players join by stepping into view (each
 * gets a colour), and menus are chosen by holding a hand blob over a big button;
 * the buttons can also be tapped or clicked.
 * Flat, playful visuals drawn on one full-screen canvas.
 *
 * Main components:
 * - Game states: "loading", "lobby", "countdown", "play", "results", "error".
 * - Wall layouts (`LAYOUTS`), offscreen wall rendering with cut-out holes,
 *   ghost outlines, approach / hold phases and the arrival check.
 * - Per-player splat and happy-bounce effects.
 * - Lobby, HUD and results screens with `HoverButtons` menus.
 * - Camera and mirror choice saved in `localStorage`.
 */
(function (global) {
  "use strict";

  var Audio = global.BodyPlayAudio;
  var WALLS_PER_GAME = 12;
  var COUNTDOWN_MS = 3000;
  var HOLD_MS = 1600;
  var FADE_MS = 400;
  var MARGIN = 0.3;
  var CAMERA_KEY = "jogostv_bubblepop_camera_v1";
  var MIRROR_KEY = "jogostv_bubblepop_mirror_v1";
  var INK = "#2B2D42";
  var BG = "#FFF4E0";
  var WALL_COLORS = ["#FF5A5F", "#1FB5FF", "#FFC233", "#7C5CFF", "#2BC48A", "#FF8A3D", "#FF6FB5"];
  var CAMERA_BADGES = { front: "☺", back: "1×", wide: "0.5×" };
  var BODY_SCALE = 0.6;
  var MAX_PLAYERS = 6;
  var FONT = "'Nunito', 'Arial Rounded MT Bold', 'Helvetica Neue', sans-serif";

  /**
   * Hole layouts. Each hole: centre `x`, `y`, size `w`, `h` (fractions of the
   * screen width / height) and corner roundness `r` (0 square .. 1 pill).
   */
  var LAYOUTS = [
    [{ x: 0.5, y: 0.22, w: 0.34, h: 0.3, r: 0.6 }],
    [{ x: 0.5, y: 0.78, w: 0.5, h: 0.36, r: 0.6 }],
    [{ x: 0.24, y: 0.5, w: 0.3, h: 0.7, r: 0.5 }],
    [{ x: 0.76, y: 0.5, w: 0.3, h: 0.7, r: 0.5 }],
    [{ x: 0.2, y: 0.5, w: 0.26, h: 0.72, r: 0.5 }, { x: 0.8, y: 0.5, w: 0.26, h: 0.72, r: 0.5 }],
    [{ x: 0.5, y: 0.5, w: 0.8, h: 0.5, r: 0.5 }],
    [{ x: 0.5, y: 0.5, w: 0.14, h: 0.88, r: 1 }],
    [{ x: 0.5, y: 0.5, w: 0.4, h: 0.71, r: 1 }],
    [{ x: 0.2, y: 0.3, w: 0.22, h: 0.4, r: 0.6 }, { x: 0.5, y: 0.7, w: 0.3, h: 0.4, r: 0.6 }, { x: 0.82, y: 0.35, w: 0.2, h: 0.45, r: 0.6 }],
    [{ x: 0.25, y: 0.25, w: 0.34, h: 0.34, r: 0.6 }, { x: 0.75, y: 0.75, w: 0.34, h: 0.34, r: 0.6 }]
  ];

  var canvas = document.getElementById("game-canvas");
  var ctx = canvas.getContext("2d");
  var statusEl = document.getElementById("status-msg");
  var params = new URLSearchParams(global.location.search);

  var W = 0, H = 0, U = 1, dpr = 1;
  var state = "loading";
  var stateAt = 0;
  var lastNow = 0;
  var particles = [];
  var floaters = [];
  var scores = [0, 0, 0, 0, 0, 0];
  var played = [false, false, false, false, false, false];
  var fx = [null, null, null, null, null, null];
  var order = [];
  var wallIdx = 0;
  var wall = null;
  var flashAt = -10000;
  var noteIdx = 0;
  var lastCountdown = -1;
  var wakeLock = null;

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
      var cams = ["front", "back", "wide"];
      var next = cams[(cams.indexOf(tracker.cameraMode) + 1) % cams.length];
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
      particles = []; floaters = [];
      scores = [0, 0, 0, 0, 0, 0];
      played = [false, false, false, false, false, false];
      fx = [null, null, null, null, null, null];
      lastCountdown = -1;
      wall = null;
      wallIdx = 0;
      order = shuffledLayouts();
    } else if (next === "play") {
      Audio.startMusic();
      startWall(lastNow);
    } else if (next === "results") {
      Audio.stopMusic();
      Audio.fanfare();
      resultsMenu.reset();
      wall = null;
    } else if (next === "lobby") {
      Audio.stopMusic();
      lobbyMenu.reset();
    }
    layout();
  }

  /** Resizes the canvas to the window (device-pixel sharp), rebuilds the wall and lays out menus. */
  function resize() {
    dpr = Math.min(global.devicePixelRatio || 1, 2);
    W = global.innerWidth;
    H = global.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = W + "px";
    canvas.style.height = H + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    U = Math.min(W / 1920, H / 1080);
    if (wall) { wall.off = renderWall(wall); }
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
   * Builds the layout order of a game: every preset once in random order,
   * repeating a shuffled copy until there are enough walls, never the same
   * layout twice in a row.
   *
   * @returns {number[]} Layout indices, length `WALLS_PER_GAME`.
   */
  function shuffledLayouts() {
    var out = [];
    while (out.length < WALLS_PER_GAME) {
      var bag = LAYOUTS.map(function (l, i) { return i; });
      for (var i = bag.length - 1; i > 0; i--) {
        var j = Math.floor(Math.random() * (i + 1));
        var t = bag[i]; bag[i] = bag[j]; bag[j] = t;
      }
      if (out.length && bag[0] === out[out.length - 1]) { bag.push(bag.shift()); }
      out = out.concat(bag);
    }
    return out.slice(0, WALLS_PER_GAME);
  }

  /**
   * Approach time of a wall; each wall is a little faster than the last.
   *
   * @param {number} idx Wall index, 0-based.
   * @returns {number} Approach duration [ms].
   */
  function approachMs(idx) {
    return Math.max(2400, 4000 - idx * 130);
  }

  /**
   * Starts the next wall: picks its layout and colour and renders it.
   *
   * @param {number} now Current time [ms].
   */
  function startWall(now) {
    wall = {
      holes: LAYOUTS[order[wallIdx]],
      color: WALL_COLORS[(wallIdx * 3 + 1) % WALL_COLORS.length],
      start: now,
      dur: approachMs(wallIdx),
      checked: false,
      off: null
    };
    wall.off = renderWall(wall);
  }

  /**
   * Adds a hole's rounded-rectangle path (full-screen coordinates) to a context.
   *
   * @param {CanvasRenderingContext2D} c Target context.
   * @param {Object} h Hole from `LAYOUTS`.
   */
  function holePath(c, h) {
    var hw = h.w * W, hh = h.h * H;
    global.HoverButtons.roundRect(c, h.x * W - hw / 2, h.y * H - hh / 2, hw, hh, Math.max(1, h.r * Math.min(hw, hh) / 2));
  }

  /**
   * Draws a wall at full size on an offscreen canvas: flat colour with brick
   * lines, holes cut out (destination-out) and a rim inside each hole.
   *
   * @param {Object} w Wall (colour and holes).
   * @returns {HTMLCanvasElement} Offscreen canvas, same pixel size as the main canvas.
   */
  function renderWall(w) {
    var off = document.createElement("canvas");
    off.width = canvas.width;
    off.height = canvas.height;
    var c = off.getContext("2d");
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = w.color;
    c.fillRect(0, 0, W, H);
    c.fillStyle = "rgba(255,255,255,0.22)";
    var bh = H / 8;
    for (var row = 0; row < 8; row++) {
      c.fillRect(0, row * bh, W, 5 * U);
      for (var x = (row % 2) * bh * 1.2; x < W; x += bh * 2.4) { c.fillRect(x, row * bh, 5 * U, bh); }
    }
    c.globalCompositeOperation = "destination-out";
    c.fillStyle = "#000000";
    w.holes.forEach(function (h) { holePath(c, h); c.fill(); });
    c.globalCompositeOperation = "destination-over";
    c.strokeStyle = INK;
    c.lineWidth = 24 * U;
    w.holes.forEach(function (h) { holePath(c, h); c.stroke(); });
    c.globalCompositeOperation = "source-over";
    return off;
  }

  /**
   * Signed distance from a point to a hole's rounded rectangle.
   *
   * @param {Object} h Hole from `LAYOUTS`.
   * @param {number} px Point x [px].
   * @param {number} py Point y [px].
   * @returns {number} Distance [px]; negative inside the hole.
   */
  function holeDistance(h, px, py) {
    var hw = h.w * W / 2, hh = h.h * H / 2;
    var rr = Math.max(1, h.r * Math.min(hw, hh));
    var qx = Math.abs(px - h.x * W) - (hw - rr);
    var qy = Math.abs(py - h.y * H) - (hh - rr);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rr;
  }

  /**
   * Tells whether a contact point lies inside any hole, allowing a margin.
   *
   * @param {Object} w Wall.
   * @param {{x:number,y:number,r:number}} pt Point and radius [px].
   * @returns {boolean} True when inside a hole (margin 0.3 x radius).
   */
  function pointPasses(w, pt) {
    return w.holes.some(function (h) { return holeDistance(h, pt.x, pt.y) <= MARGIN * pt.r; });
  }

  /**
   * Checks every player against the arrived wall: pass scores and bounces,
   * fail splats; the wall flashes if anybody failed.
   *
   * @param {number} now Current time [ms].
   */
  function checkWall(now) {
    var anyFail = false;
    tracker.players.forEach(function (p) {
      var pts = global.BodyTrack.handPoints(p);
      var hd = global.BodyTrack.headPoint(p);
      if (hd) { pts.push(hd); }
      if (!pts.length) { return; }
      played[p.slot] = true;
      var ok = pts.every(function (pt) { return pointPasses(wall, pt); });
      var at = hd || pts[0];
      if (ok) {
        scores[p.slot] += 1;
        fx[p.slot] = { kind: "happy", at: now };
        Audio.pop(noteIdx, false);
        noteIdx = (noteIdx + 1) % 8;
        particles.push({ ring: true, x: at.x, y: at.y, r: at.r, color: p.color, life: 1 });
        floaters.push({ x: at.x, y: at.y - at.r, text: "+1", color: p.color, life: 1 });
        for (var i = 0; i < 8; i++) {
          var a = (i / 8) * Math.PI * 2;
          particles.push({ x: at.x, y: at.y, vx: Math.cos(a) * 320 * U, vy: Math.sin(a) * 320 * U - 120 * U, r: 9 * U, color: p.color, life: 1 });
        }
      } else {
        anyFail = true;
        fx[p.slot] = { kind: "splat", at: now };
        Audio.hoverTick(0.9);
      }
    });
    if (anyFail) { flashAt = now; }
  }

  /**
   * Advances the wall phases (approach, hold, next wall) and effects.
   *
   * @param {number} dt Frame time [ms].
   * @param {number} now Current time [ms].
   */
  function updatePlay(dt, now) {
    if (wall) {
      var t = now - wall.start;
      if (!wall.checked && t >= wall.dur) {
        wall.checked = true;
        checkWall(now);
      }
      if (t >= wall.dur + HOLD_MS) {
        wallIdx++;
        if (wallIdx >= WALLS_PER_GAME) { setState("results"); return; }
        startWall(now);
      }
    }
    updateEffects(dt / 1000);
  }

  /**
   * Advances particles and floating score texts.
   *
   * @param {number} s Frame time [s].
   */
  function updateEffects(s) {
    particles.forEach(function (p) {
      p.life -= s * (p.ring ? 2.5 : 1.8);
      if (p.ring) { p.r += 260 * U * s; return; }
      p.x += p.vx * s; p.y += p.vy * s; p.vy += 600 * U * s;
    });
    particles = particles.filter(function (p) { return p.life > 0; });
    floaters.forEach(function (f) { f.life -= s * 1.2; f.y -= 120 * U * s; });
    floaters = floaters.filter(function (f) { return f.life > 0; });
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

  /** Draws the camera image washed out over the flat background. */
  function drawBackground() {
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, W, H);
    tracker.drawVideo(ctx, 0.6);
    ctx.fillStyle = "rgba(255, 244, 224, 0.35)";
    ctx.fillRect(0, 0, W, H);
  }

  /**
   * Draws the floor strip and the faint dashed ghost outlines of the holes
   * at their final size, fading in as the wall approaches.
   */
  function drawGhosts() {
    ctx.fillStyle = "rgba(43,45,66,0.18)";
    for (var x = 0; x < W; x += 60 * U) { ctx.fillRect(x, H - 12 * U, 36 * U, 12 * U); }
    if (!wall) { return; }
    var t = (lastNow - wall.start) / wall.dur;
    if (t >= 1) { return; }
    ctx.save();
    ctx.globalAlpha = 0.3 + 0.2 * Math.max(0, t);
    ctx.setLineDash([22 * U, 16 * U]);
    ctx.lineWidth = 8 * U;
    ctx.strokeStyle = wall.color;
    wall.holes.forEach(function (h) { holePath(ctx, h); ctx.stroke(); });
    ctx.restore();
  }

  /** Draws the current wall at its approach scale around the screen centre, fading out at the end of the hold. */
  function drawWall() {
    if (!wall || !wall.off) { return; }
    var t = lastNow - wall.start;
    var e = Math.min(1, t / wall.dur);
    var k = 0.1 + 0.9 * Math.pow(e, 2.2);
    var fade = t > wall.dur + HOLD_MS - FADE_MS ? Math.max(0, (wall.dur + HOLD_MS - t) / FADE_MS) : 1;
    ctx.save();
    ctx.globalAlpha = 0.95 * fade;
    ctx.drawImage(wall.off, W / 2 - W * k / 2, H / 2 - H * k / 2, W * k, H * k);
    ctx.restore();
    var since = lastNow - flashAt;
    if (since < 350) {
      ctx.fillStyle = "rgba(255,90,95," + (0.45 * (1 - since / 350)).toFixed(3) + ")";
      ctx.fillRect(0, 0, W, H);
    }
  }

  /** Draws pop particles, rings and floating score texts. */
  function drawEffects() {
    particles.forEach(function (p) {
      ctx.globalAlpha = Math.max(0, p.life);
      if (p.ring) {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 8 * U;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
    });
    ctx.globalAlpha = 1;
    floaters.forEach(function (f) {
      ctx.globalAlpha = Math.max(0, f.life);
      text(f.text, f.x, f.y, 70 * U, f.color, "#FFFFFF");
    });
    ctx.globalAlpha = 1;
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

  /**
   * Draws a coloured splat star behind a squashed head.
   *
   * @param {number} x Centre x [px].
   * @param {number} y Centre y [px].
   * @param {number} r Radius [px].
   * @param {string} color Fill colour.
   */
  function drawSplat(x, y, r, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    for (var k = 0; k < 16; k++) {
      var rr = r * (k % 2 ? 1.15 : 1.6 + (k % 4) * 0.12);
      var a = k * Math.PI / 8;
      ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fill();
  }

  /**
   * Draws every tracked player as a head blob with hand blobs, with a hello
   * ring on join, a squash and splat after failing a wall and a bounce after
   * passing.
   */
  function drawPlayers() {
    tracker.players.forEach(function (p) {
      var hp = global.BodyTrack.headPoint(p);
      var e = fx[p.slot];
      var age = e ? lastNow - e.at : 0;
      ctx.save();
      if (e && e.kind === "splat" && age < 1000 && hp) {
        var a = Math.exp(-age / 260) * Math.cos(age / 45) * 0.45;
        ctx.globalAlpha = 1;
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - age / 1000) * 0.8;
        drawSplat(hp.x, hp.y, hp.r * 0.9, p.color);
        ctx.restore();
        ctx.translate(hp.x, hp.y + hp.r * 0.5);
        ctx.scale(1 + a, 1 - a);
        ctx.translate(-hp.x, -(hp.y + hp.r * 0.5));
      } else if (e && e.kind === "happy" && age < 1000) {
        ctx.translate(0, -Math.abs(Math.sin(age / 100)) * 45 * U * (1 - age / 1000));
      }
      global.BodyTrack.drawHandBlobs(ctx, p, 1);
      global.BodyTrack.drawHeadBlob(ctx, p, 1);
      ctx.restore();
      var jage = lastNow - p.joinedAt;
      if (jage < 1200 && hp) {
        ctx.save();
        ctx.globalAlpha = 1 - jage / 1200;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 10 * U;
        ctx.beginPath();
        ctx.arc(hp.x, hp.y, hp.r * (1 + jage / 400), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    });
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
   * Draws a small blob face (player chip and lobby pictures).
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
   * Returns the colour slots that have played or are in view.
   *
   * @returns {number[]} Slot indices, ascending.
   */
  function activeSlots() {
    var out = [];
    for (var s = 0; s < MAX_PLAYERS; s++) {
      if (played[s] || tracker.players.some(function (p) { return p.slot === s; })) { out.push(s); }
    }
    return out;
  }

  /** Draws the play HUD: per-player scores and one dot per wall (current one ringed). */
  function drawHud() {
    var dot = 15 * U, step = 40 * U, cy = 50 * U;
    for (var i = 0; i < WALLS_PER_GAME; i++) {
      var x = W / 2 + (i - (WALLS_PER_GAME - 1) / 2) * step;
      ctx.fillStyle = i < wallIdx ? "#2BC48A" : (i === wallIdx ? "#FFC233" : "rgba(43,45,66,0.2)");
      ctx.beginPath();
      ctx.arc(x, cy, i === wallIdx ? dot * 1.3 : dot, 0, Math.PI * 2);
      ctx.fill();
      if (i === wallIdx) {
        ctx.lineWidth = 5 * U;
        ctx.strokeStyle = INK;
        ctx.stroke();
      }
    }
    var slots = activeSlots();
    var pw = 150 * U, ph = 96 * U, step2 = 170 * U;
    for (var j = 0; j < slots.length; j++) {
      var col = j % 3;
      var sx = j < 3 ? 40 * U + col * step2 : W - 40 * U - pw - col * step2;
      global.HoverButtons.roundRect(ctx, sx, 40 * U + 40 * U, pw, ph, 28 * U);
      ctx.fillStyle = global.BodyTrack.COLORS[slots[j]].hex;
      ctx.fill();
      text(String(scores[slots[j]]), sx + pw / 2, 80 * U + ph / 2 + 3 * U, 64 * U, "#FFFFFF");
    }
  }

  /**
   * Draws the countdown number.
   *
   * @param {number} elapsed Time since the countdown started [ms].
   */
  function drawCountdown(elapsed) {
    var n = 3 - Math.floor(elapsed / 1000);
    var frac = (elapsed % 1000) / 1000;
    var size = (260 + 120 * (1 - frac)) * U;
    ctx.fillStyle = ["#2BC48A", "#FFC233", "#1FB5FF", "#FF5A5F"][Math.max(0, n)];
    ctx.beginPath();
    ctx.arc(W / 2, H / 2, size * 0.75, 0, Math.PI * 2);
    ctx.fill();
    text(n > 0 ? String(n) : "Já!", W / 2, H / 2 + 8 * U, size * (n > 0 ? 1 : 0.6), "#FFFFFF");
    drawHowTo(W / 2, H / 2 + 330 * U);
  }

  /**
   * Draws the "how to play" pictogram: a small wall with a hole and a blob
   * fitting through it.
   *
   * @param {number} x Centre x [px].
   * @param {number} y Centre y [px].
   */
  function drawHowTo(x, y) {
    ctx.fillStyle = "#7C5CFF";
    global.HoverButtons.roundRect(ctx, x - 130 * U, y - 80 * U, 260 * U, 160 * U, 18 * U);
    ctx.fill();
    ctx.fillStyle = BG;
    global.HoverButtons.roundRect(ctx, x - 55 * U, y - 60 * U, 110 * U, 120 * U, 50 * U);
    ctx.fill();
    ctx.lineWidth = 8 * U;
    ctx.strokeStyle = INK;
    ctx.stroke();
    drawMiniBlob(x, y + Math.sin(lastNow / 250) * 6 * U, 42 * U, "#FF5A5F", true);
  }

  /** Draws the results: stars, one bar per player, crown on the best. */
  function drawResults() {
    var slots = activeSlots();
    var best = Math.max.apply(null, scores.concat([1]));
    var total = scores.reduce(function (a, b) { return a + b; }, 0);
    for (var st = -1; st <= 1; st++) {
      drawStar(W / 2 + st * 130 * U, 110 * U + Math.abs(st) * 25 * U, (st === 0 ? 75 : 55) * U);
    }
    ctx.fillStyle = "#2BC48A";
    ctx.beginPath();
    ctx.arc(W / 2 - 90 * U, 245 * U, 42 * U, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 6 * U;
    ctx.strokeStyle = "#FFFFFF";
    ctx.stroke();
    text("× " + total, W / 2 + 40 * U, 248 * U, 76 * U, INK, "#FFFFFF");
    var gap = 40 * U, base = H - 120 * U, maxH = H * 0.45;
    var barW = Math.min(200 * U, (W * 0.62 - gap * (slots.length - 1)) / Math.max(1, slots.length));
    var totalW = slots.length * barW + (slots.length - 1) * gap;
    for (var i = 0; i < slots.length; i++) {
      var s = slots[i];
      var t = Math.min(1, (lastNow - stateAt) / 900);
      var h = Math.max(30 * U, maxH * scores[s] / best * t);
      var x = W / 2 - totalW / 2 + i * (barW + gap);
      global.HoverButtons.roundRect(ctx, x, base - h, barW, h, 28 * U);
      ctx.fillStyle = global.BodyTrack.COLORS[s].hex;
      ctx.fill();
      text(String(scores[s]), x + barW / 2, base - h + 50 * U, Math.min(80 * U, barW * 0.45), "#FFFFFF");
      if (scores[s] === best && best > 0 && t >= 1) { drawCrown(x + barW / 2, base - h - 50 * U, Math.min(90 * U, barW * 0.6)); }
    }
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
      updatePlay(dt, now);
      drawGhosts();
      drawWall();
      drawPlayers();
      drawEffects();
      drawHud();
    } else if (state === "results") {
      resultsMenu.update(allHands(), dt);
      updateEffects(dt / 1000);
      drawPlayers();
      drawResults();
    } else {
      drawPlayers();
    }
    global.requestAnimationFrame(frame);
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
