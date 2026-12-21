/**
 * @file main.js
 * @description Butterfly Rest: a calm, body-controlled kids' game about
 * stillness. Butterflies wander a pastel garden; a player who holds a hand
 * open and still attracts the nearest free butterfly, which lands on the
 * hand. Staying still for 3 s befriends it (+1, glow, chime, it flies to the
 * player's jar); moving too fast startles it away. Each player is a head blob
 * with two hand blobs seen by the phone camera.
 *
 * Main components:
 * - Game states: "loading", "lobby", "countdown", "play", "results", "error".
 * - Hand tracking: per-hand smoothed speed, stillness flag and cooldown.
 * - Butterflies: wandering paths (sums of slow sines), attraction, landing,
 *   befriending, startle and flight to the jar.
 * - Garden: flowers and swaying grass along the bottom.
 * - Camera background on/off (button in the lobby, `?bg=0|1`).
 * - Lobby, HUD and results screens with `HoverButtons` menus.
 * - Demo hook (`?demo=N`): one simulated hand is held still periodically.
 */
(function (global) {
  "use strict";

  var Audio = global.BodyPlayAudio;
  var ROUND_MS = 90000;
  var COUNTDOWN_MS = 3000;
  var CAMERA_KEY = "jogostv_bubblepop_camera_v1";
  var MIRROR_KEY = "jogostv_bubblepop_mirror_v1";
  var BG_KEY = "jogostv_bodyplay_camera_bg_v1";
  var INK = "#2B2D42";
  var BG = "#FFF4E0";
  var PALETTE = ["#FF5A5F", "#1FB5FF", "#FFC233", "#7C5CFF", "#2BC48A", "#FF8A3D", "#FF6FB5"];
  var CAMERA_BADGES = { front: "☺", back: "1×", wide: "0.5×" };
  var BODY_SCALE = 0.6;
  var MAX_PLAYERS = 6;
  var FONT = "'Nunito', 'Arial Rounded MT Bold', 'Helvetica Neue', sans-serif";
  var STILL_SPEED = 0.35;
  var STARTLE_SPEED = 0.6;
  var SPEED_SMOOTH_S = 0.4;
  var COME_S = 1.5;
  var HOLD_S = 3;
  var GLOW_S = 0.6;
  var JAR_S = 1.3;

  var canvas = document.getElementById("game-canvas");
  var ctx = canvas.getContext("2d");
  var statusEl = document.getElementById("status-msg");
  var params = new URLSearchParams(global.location.search);

  var W = 0, H = 0, U = 1;
  var state = "loading";
  var stateAt = 0;
  var lastNow = 0;
  var showCamera = true;
  var butterflies = [];
  var hands = {};
  var handList = [];
  var particles = [];
  var floaters = [];
  var flowers = [];
  var grass = [];
  var scores = [0, 0, 0, 0, 0, 0];
  var shown = [0, 0, 0, 0, 0, 0];
  var spawnGap = 0;
  var lastCountdown = -1;
  var wakeLock = null;
  var demoFreeze = null;

  var savedCamera = null;
  var savedMirror = null;
  try {
    savedCamera = global.localStorage.getItem(CAMERA_KEY);
    savedMirror = global.localStorage.getItem(MIRROR_KEY);
    showCamera = global.localStorage.getItem(BG_KEY) !== "0";
  } catch (e) { savedCamera = null; }
  if (params.get("bg") === "1" || params.get("bg") === "0") { showCamera = params.get("bg") === "1"; }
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
      { id: "mirror", icon: "mirror", color: "#7C5CFF" },
      { id: "bg", icon: "eye", color: "#FF8A3D" }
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
    } else if (id === "bg") {
      showCamera = !showCamera;
      try { global.localStorage.setItem(BG_KEY, showCamera ? "1" : "0"); } catch (e) { /* storage unavailable */ }
      updateCameraLabel();
    } else if (id === "menu") {
      setState("lobby");
    } else if (id === "exit") {
      global.location.href = "../index.html";
    }
  }

  /** Shows the camera (☺ front, 1× back, 0.5× wide), mirror and camera-background state (✓ / ✕) on the button badges. */
  function updateCameraLabel() {
    lobbyMenu.get("camera").badge = CAMERA_BADGES[tracker.cameraMode] || "";
    lobbyMenu.get("mirror").badge = tracker.isMirrored() ? "✓" : "✕";
    lobbyMenu.get("bg").badge = showCamera ? "✓" : "✕";
    lobbyMenu.get("bg").icon = showCamera ? "eye" : "eyeoff";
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
      butterflies = []; hands = {}; handList = []; particles = []; floaters = [];
      scores = [0, 0, 0, 0, 0, 0];
      shown = [0, 0, 0, 0, 0, 0];
      spawnGap = 0;
      demoFreeze = null;
      lastCountdown = -1;
    } else if (next === "play") {
      Audio.startMusic();
      for (var i = 0; i < 3; i++) { spawnButterfly(false); }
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

  /** Resizes the canvas to the window (device-pixel sharp), lays out menus and rebuilds the garden. */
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
    buildGarden();
    layout();
  }

  /** Positions the lobby (home, play, camera, mirror, camera background under home) and results buttons for the current screen size. */
  function layout() {
    var big = 300 * U, small = 220 * U, mid = H * 0.36, side = 60 * U;
    var tool = 180 * U, gap = 24 * U;
    lobbyMenu.layout([
      { x: side, y: mid - small / 2, w: small, h: small },
      { x: W / 2 - big / 2, y: mid - big / 2, w: big, h: big },
      { x: W - side - tool, y: mid - tool - gap / 2, w: tool, h: tool },
      { x: W - side - tool, y: mid + gap / 2, w: tool, h: tool },
      { x: side + (small - tool) / 2, y: mid + small / 2 + gap, w: tool, h: tool }
    ]);
    resultsMenu.layout([
      { x: side, y: mid - small / 2, w: small, h: small },
      { x: W - side - big, y: mid - big / 2, w: big, h: big }
    ]);
  }

  /** Builds the flower and grass layout along the bottom edge for the current screen size. */
  function buildGarden() {
    flowers = [];
    grass = [];
    var n = Math.max(10, Math.round(W / (95 * U)));
    for (var i = 0; i < n; i++) {
      flowers.push({
        x: (i + 0.3 + Math.random() * 0.4) * W / n,
        h: (50 + Math.random() * 90) * U,
        r: (22 + Math.random() * 14) * U,
        color: PALETTE[(i * 3 + Math.floor(Math.random() * 2)) % PALETTE.length],
        phase: Math.random() * Math.PI * 2
      });
    }
    var g = Math.round(W / (22 * U));
    for (var k = 0; k < g; k++) {
      grass.push({ x: (k + Math.random()) * W / g, h: (30 + Math.random() * 50) * U, phase: Math.random() * Math.PI * 2, tone: k % 2 });
    }
  }

  /**
   * Draws the swaying grass and flowers along the bottom edge in soft pastel tones.
   *
   * @param {number} t Time [s].
   */
  function drawGarden(t) {
    var base = H + 4 * U;
    ctx.save();
    ctx.globalAlpha = 0.65;
    grass.forEach(function (g) {
      var sway = Math.sin(t * 1.1 + g.phase) * 10 * U;
      ctx.fillStyle = g.tone ? "#9FDDB8" : "#7FD0A2";
      ctx.beginPath();
      ctx.moveTo(g.x - 9 * U, base);
      ctx.quadraticCurveTo(g.x, base - g.h * 0.6, g.x + sway, base - g.h);
      ctx.quadraticCurveTo(g.x + 4 * U, base - g.h * 0.5, g.x + 9 * U, base);
      ctx.closePath();
      ctx.fill();
    });
    flowers.forEach(function (f) {
      var sway = Math.sin(t * 0.9 + f.phase) * 8 * U;
      var tx = f.x + sway, ty = base - f.h;
      ctx.strokeStyle = "#7FD0A2";
      ctx.lineWidth = 7 * U;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(f.x, base);
      ctx.quadraticCurveTo(f.x, base - f.h * 0.5, tx, ty);
      ctx.stroke();
      ctx.fillStyle = f.color;
      for (var k = 0; k < 6; k++) {
        var a = k * Math.PI / 3 + f.phase;
        ctx.beginPath();
        ctx.arc(tx + Math.cos(a) * f.r * 0.8, ty + Math.sin(a) * f.r * 0.8, f.r * 0.6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = "#FFF4E0";
      ctx.beginPath();
      ctx.arc(tx, ty, f.r * 0.5, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.restore();
  }

  /**
   * Returns the point of a smooth step easing.
   *
   * @param {number} u Progress 0..1.
   * @returns {number} Eased value 0..1.
   */
  function smooth(u) {
    var c = Math.max(0, Math.min(1, u));
    return c * c * (3 - 2 * c);
  }

  /**
   * Adds a butterfly that wanders on its own slow sine paths.
   *
   * @param {boolean} fromEdge True to enter from the left or right edge, false to appear on its path.
   */
  function spawnButterfly(fromEdge) {
    var b = {
      x: 0, y: 0, vx: 0, vy: 0,
      color: PALETTE[Math.floor(Math.random() * PALETTE.length)],
      state: "free",
      sp: 0.8 + Math.random() * 0.5,
      p: [Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28],
      phase: Math.random() * 6.28,
      follow: fromEdge ? 0.5 : 3,
      age: 0,
      cool: 0,
      t: 0,
      sx: 0, sy: 0,
      hand: null,
      owner: null
    };
    var wp = wanderPoint(b, lastNow / 1000);
    if (fromEdge) {
      b.x = Math.random() < 0.5 ? -60 * U : W + 60 * U;
      b.y = wp.y;
    } else {
      b.x = wp.x; b.y = wp.y;
    }
    butterflies.push(b);
  }

  /**
   * Returns the point on a butterfly's wandering path (sum of slow sines).
   *
   * @param {Object} b Butterfly.
   * @param {number} t Time [s].
   * @returns {{x:number,y:number}} Path point [px].
   */
  function wanderPoint(b, t) {
    var k = t * b.sp;
    return {
      x: W * 0.5 + W * 0.4 * (0.7 * Math.sin(0.33 * k + b.p[0]) + 0.3 * Math.sin(0.81 * k + b.p[1])),
      y: H * 0.46 + H * 0.2 * (0.7 * Math.sin(0.41 * k + b.p[2]) + 0.3 * Math.sin(0.93 * k + b.p[3]))
    };
  }

  /**
   * Reads each tracked hand: position, smoothed speed, stillness and cooldown.
   * Keeps one record per hand in `hands` and the current list in `handList`.
   *
   * @param {number} s Frame time [s].
   */
  function updateHands(s) {
    var seen = {};
    var sides = [[15, 17, 19, 21], [16, 18, 20, 22]];
    tracker.players.forEach(function (p) {
      for (var side = 0; side < 2; side++) {
        var sx = 0, sy = 0, n = 0;
        sides[side].forEach(function (i) {
          var q = p.kp[i];
          if (q && q.v >= 0.4) { sx += q.x; sy += q.y; n++; }
        });
        if (!n) { continue; }
        var key = p.slot * 2 + side;
        var x = sx / n, y = sy / n;
        var h = hands[key];
        if (!h) {
          h = hands[key] = { key: key, x: x, y: y, speed: 4 * p.size, still: false, cool: 0, butterfly: null };
        }
        var inst = s > 0 ? Math.hypot(x - h.x, y - h.y) / s : 0;
        h.speed += (inst - h.speed) * (1 - Math.exp(-s / SPEED_SMOOTH_S));
        h.x = x; h.y = y;
        h.player = p;
        h.r = p.size * 0.28;
        h.still = h.speed < STILL_SPEED * p.size;
        h.cool = Math.max(0, h.cool - s);
        seen[key] = true;
      }
    });
    Object.keys(hands).forEach(function (k) {
      if (!seen[k]) {
        if (hands[k].butterfly) { releaseButterfly(hands[k].butterfly, 0.5); }
        delete hands[k];
      }
    });
    handList = Object.keys(hands).map(function (k) { return hands[k]; });
  }

  /**
   * Lets a butterfly go back to wandering.
   *
   * @param {Object} b Butterfly.
   * @param {number} cool Time before it can be attracted again [s].
   */
  function releaseButterfly(b, cool) {
    if (b.hand) { b.hand.butterfly = null; }
    b.hand = null;
    b.state = "free";
    b.cool = cool;
    b.follow = 1;
  }

  /**
   * Startles a landed or approaching butterfly: it flutters away from the
   * hand and the hand rests briefly. No penalty.
   *
   * @param {Object} b Butterfly.
   */
  function startle(b) {
    var h = b.hand;
    var dx = b.x - (h ? h.x : W / 2), dy = b.y - (h ? h.y : H / 2);
    var d = Math.hypot(dx, dy) || 1;
    b.vx = dx / d * 520 * U + (Math.random() - 0.5) * 200 * U;
    b.vy = dy / d * 380 * U - 260 * U;
    if (h) { h.cool = 1.2; }
    releaseButterfly(b, 2.5);
    b.state = "fled";
    b.t = 0;
  }

  /**
   * Advances every butterfly (wandering, flying to a hand, landed, befriended,
   * flying to the jar) and attracts butterflies to still hands.
   *
   * @param {number} s Frame time [s].
   * @param {number} t Time [s].
   */
  function updateButterflies(s, t) {
    var target = Math.max(3, Math.min(6, 2 + tracker.players.length));
    var i;
    for (i = butterflies.length - 1; i >= 0; i--) {
      var b = butterflies[i];
      b.age += s;
      b.cool = Math.max(0, b.cool - s);
      var h = b.hand;
      if (b.state === "free") {
        b.follow = Math.min(3, b.follow + s * 0.8);
        var wp = wanderPoint(b, t);
        var k = 1 - Math.exp(-s * b.follow);
        b.x += (wp.x - b.x) * k;
        b.y += (wp.y - b.y) * k;
      } else if (b.state === "fled") {
        b.t += s;
        b.x += b.vx * s; b.y += b.vy * s;
        var damp = Math.exp(-s * 2.2);
        b.vx *= damp; b.vy *= damp;
        if (b.t > 1.3) { b.state = "free"; b.follow = 0.8; }
      } else if (b.state === "coming") {
        if (!h || h.speed > STARTLE_SPEED * h.player.size) {
          if (h) { h.cool = 1; }
          releaseButterfly(b, 1.5);
          continue;
        }
        b.t += s;
        var u = smooth(b.t / COME_S);
        var tx = h.x, ty = h.y - h.r * 0.7;
        b.x = b.sx + (tx - b.sx) * u + Math.sin(b.t * 5 + b.p[0]) * 40 * U * (1 - u);
        b.y = b.sy + (ty - b.sy) * u + Math.cos(b.t * 4 + b.p[1]) * 30 * U * (1 - u);
        if (b.t >= COME_S) {
          b.state = "landed";
          b.t = 0;
          Audio.hoverTick(0.3);
        }
      } else if (b.state === "landed") {
        if (!h || h.speed > STARTLE_SPEED * h.player.size) {
          startle(b);
          continue;
        }
        b.t += s;
        b.x = h.x; b.y = h.y - h.r * 0.7;
        if (b.t >= HOLD_S) { befriend(b); }
      } else if (b.state === "glow") {
        b.t += s;
        if (h) { b.x = h.x; b.y = h.y - h.r * 0.7; }
        if (b.t >= GLOW_S) {
          if (h) { h.butterfly = null; h.cool = 1.5; }
          b.hand = null;
          b.state = "jar";
          b.t = 0;
          b.sx = b.x; b.sy = b.y;
        }
      } else if (b.state === "jar") {
        b.t += s;
        var j = jarPoint(b.owner.slot);
        var e = smooth(b.t / JAR_S);
        b.x = b.sx + (j.x - b.sx) * e + Math.sin(e * Math.PI) * 60 * U;
        b.y = b.sy + (j.y - b.sy) * e - Math.sin(e * Math.PI) * 90 * U;
        if (b.t >= JAR_S) {
          shown[b.owner.slot]++;
          butterflies.splice(i, 1);
        }
      }
    }
    for (i = 0; i < handList.length; i++) {
      var hd = handList[i];
      if (hd.butterfly || !hd.still || hd.cool > 0) { continue; }
      var best = null, bestD = Infinity;
      for (var q = 0; q < butterflies.length; q++) {
        var c = butterflies[q];
        if (c.state !== "free" || c.cool > 0 || c.age < 1) { continue; }
        var d = Math.hypot(c.x - hd.x, c.y - hd.y);
        if (d < bestD) { bestD = d; best = c; }
      }
      if (best) {
        best.state = "coming";
        best.hand = hd;
        best.t = 0;
        best.sx = best.x; best.sy = best.y;
        hd.butterfly = best;
      }
    }
    spawnGap -= s;
    var active = butterflies.filter(function (x) { return x.state !== "jar"; }).length;
    if (active < target && spawnGap <= 0) {
      spawnGap = 1.2;
      spawnButterfly(true);
    }
  }

  /**
   * Completes a befriending: +1 for the hand's player, chime, sparkles.
   *
   * @param {Object} b Butterfly sitting on a hand for the full hold time.
   */
  function befriend(b) {
    var p = b.hand.player;
    b.owner = p;
    b.state = "glow";
    b.t = 0;
    scores[p.slot]++;
    Audio.pop(4, false);
    global.setTimeout(function () { Audio.pop(6, false); }, 140);
    for (var i = 0; i < 12; i++) {
      var a = (i / 12) * Math.PI * 2;
      var sp = (60 + Math.random() * 90) * U;
      particles.push({ x: b.x, y: b.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40 * U, r: (5 + Math.random() * 6) * U, color: i % 2 ? p.color : "#FFC233", life: 1 });
    }
    floaters.push({ x: b.x, y: b.y - 70 * U, text: "+1", color: p.color, life: 1 });
  }

  /**
   * Returns the point where butterflies enter a player's jar.
   *
   * @param {number} slot Player colour slot 0..5.
   * @returns {{x:number,y:number}} Jar icon centre [px].
   */
  function jarPoint(slot) {
    var r = jarRect(slot);
    return { x: r.x + 48 * U, y: r.y + r.h / 2 };
  }

  /**
   * Returns the jar counter rectangle of a colour slot (slots 0-2 left, 3-5 right).
   *
   * @param {number} slot Player colour slot 0..5.
   * @returns {{x:number,y:number,w:number,h:number}} Rectangle [px].
   */
  function jarRect(slot) {
    var pw = 160 * U, ph = 96 * U, step = 180 * U;
    var col = slot % 3;
    var x = slot < 3 ? 40 * U + col * step : W - 40 * U - pw - col * step;
    return { x: x, y: 40 * U, w: pw, h: ph };
  }

  /**
   * Advances particles and floating score texts.
   *
   * @param {number} s Frame time [s].
   */
  function updateEffects(s) {
    particles.forEach(function (p) {
      p.life -= s * 1.1;
      p.x += p.vx * s; p.y += p.vy * s;
      p.vx *= Math.exp(-s * 1.5); p.vy *= Math.exp(-s * 1.5);
    });
    particles = particles.filter(function (p) { return p.life > 0; });
    floaters.forEach(function (f) { f.life -= s * 0.8; f.y -= 50 * U * s; });
    floaters = floaters.filter(function (f) { return f.life > 0; });
  }

  /**
   * Draws one flat butterfly: two pairs of rounded wings, body, head and antennae.
   *
   * @param {number} x Centre x [px].
   * @param {number} y Centre y [px].
   * @param {number} s Half wing size [px].
   * @param {string} color Wing colour.
   * @param {number} open Wing opening 0..1.
   * @param {number} tilt Body rotation [rad].
   */
  function drawButterflyShape(x, y, s, color, open, tilt) {
    var o = Math.max(0.12, open);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(tilt);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    for (var side = -1; side <= 1; side += 2) {
      ctx.save();
      ctx.scale(side, 1);
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.8;
      ctx.beginPath();
      ctx.ellipse(o * s * 0.4, s * 0.34, o * s * 0.4, s * 0.38, -0.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.ellipse(o * s * 0.55, -s * 0.28, o * s * 0.62, s * 0.54, 0.45, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = Math.max(2, s * 0.06);
      ctx.strokeStyle = "#FFFFFF";
      ctx.stroke();
      ctx.fillStyle = "rgba(255,255,255,0.7)";
      ctx.beginPath();
      ctx.ellipse(o * s * 0.6, -s * 0.34, o * s * 0.2, s * 0.17, 0.45, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = INK;
    ctx.strokeStyle = INK;
    ctx.beginPath();
    ctx.ellipse(0, s * 0.02, s * 0.075, s * 0.4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, -s * 0.42, s * 0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = Math.max(2, s * 0.045);
    ctx.beginPath();
    ctx.moveTo(-s * 0.03, -s * 0.5); ctx.quadraticCurveTo(-s * 0.1, -s * 0.75, -s * 0.22, -s * 0.8);
    ctx.moveTo(s * 0.03, -s * 0.5); ctx.quadraticCurveTo(s * 0.1, -s * 0.75, s * 0.22, -s * 0.8);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(-s * 0.22, -s * 0.8, s * 0.05, 0, Math.PI * 2);
    ctx.arc(s * 0.22, -s * 0.8, s * 0.05, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /**
   * Draws a butterfly of the game with flapping that slows when landed, the
   * progress ring while landed, and the glow while befriended.
   *
   * @param {Object} b Butterfly.
   * @param {number} t Time [s].
   */
  function drawButterfly(b, t) {
    var s = 46 * U;
    var rate = b.state === "landed" ? 2.2 : (b.state === "glow" ? 2 : 13);
    var open = 0.3 + 0.7 * Math.abs(Math.sin(t * rate + b.phase));
    var tilt = b.state === "landed" ? 0 : Math.max(-0.5, Math.min(0.5, (b.state === "free" ? Math.sin(t * 1.3 + b.phase) * 0.25 : 0) + b.vx / (1400 * U)));
    var bob = b.state === "landed" ? 0 : Math.sin(t * 6 + b.phase) * 6 * U;
    if (b.state === "landed" || b.state === "glow") {
      var col = b.state === "landed" ? b.hand.player.color : b.owner.color;
      var prog = b.state === "landed" ? b.t / HOLD_S : 1;
      ctx.save();
      ctx.lineCap = "round";
      ctx.lineWidth = 12 * U;
      ctx.strokeStyle = "rgba(255,255,255,0.8)";
      ctx.beginPath();
      ctx.arc(b.x, b.y, s * 1.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = col;
      ctx.beginPath();
      ctx.arc(b.x, b.y, s * 1.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * prog);
      ctx.stroke();
      ctx.restore();
    }
    if (b.state === "glow") {
      var gu = b.t / GLOW_S;
      ctx.save();
      ctx.fillStyle = "#FFFFFF";
      ctx.globalAlpha = 0.6 * (1 - gu * 0.5);
      ctx.beginPath();
      ctx.arc(b.x, b.y, s * (1.6 + gu * 1.2), 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1 - gu;
      ctx.strokeStyle = "#FFC233";
      ctx.lineWidth = 8 * U;
      ctx.beginPath();
      ctx.arc(b.x, b.y, s * (1.5 + gu * 2), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    drawButterflyShape(b.x, b.y + bob, s, b.color, open, tilt);
  }

  /**
   * Draws a soft stillness glow around each hand that is still enough.
   *
   * @param {number} t Time [s].
   */
  function drawStillGlow(t) {
    handList.forEach(function (h) {
      if (!h.still) { return; }
      var pulse = 1 + 0.08 * Math.sin(t * 3 + h.key);
      ctx.save();
      ctx.fillStyle = h.player.color;
      ctx.globalAlpha = 0.16;
      ctx.beginPath();
      ctx.arc(h.x, h.y, h.r * 2.6 * pulse, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 0.22;
      ctx.beginPath();
      ctx.arc(h.x, h.y, h.r * 1.8 * pulse, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });
  }

  /** Draws particles and floating texts. */
  function drawEffects() {
    particles.forEach(function (p) {
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
    floaters.forEach(function (f) {
      ctx.globalAlpha = Math.max(0, Math.min(1, f.life));
      text(f.text, f.x, f.y, 64 * U, f.color, "#FFFFFF");
    });
    ctx.globalAlpha = 1;
  }

  /**
   * Returns every tracked hand point.
   *
   * @returns {Array<{x:number,y:number}>} Hand points [px].
   */
  function allHands() {
    var out = [];
    tracker.players.forEach(function (p) { out = out.concat(global.BodyTrack.handPoints(p)); });
    return out;
  }

  /** Draws the flat background and, unless hidden, the camera image washed out over it. */
  function drawBackground() {
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, W, H);
    if (!showCamera) { return; }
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
    drawButterflyShape(W * 0.5 + Math.sin(t * 0.8) * 260 * U, H * 0.7 + Math.sin(t * 1.3) * 40 * U, 50 * U, "#FF6FB5", 0.3 + 0.7 * Math.abs(Math.sin(t * 9)), Math.sin(t * 0.8) * 0.3);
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
   * Returns the colour slots that have scored or are in view.
   *
   * @returns {number[]} Slot indices, ascending.
   */
  function activeSlots() {
    var out = [];
    for (var s = 0; s < MAX_PLAYERS; s++) {
      if (scores[s] > 0 || tracker.players.some(function (p) { return p.slot === s; })) { out.push(s); }
    }
    return out;
  }

  /**
   * Draws the play HUD: one jar counter per player and the round timer.
   *
   * @param {number} remaining Time left [ms].
   */
  function drawHud(remaining) {
    var r = 70 * U, cx = W / 2, cy = 30 * U + r;
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = remaining < 10000 ? "#FF8A3D" : "#2BC48A";
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r * 0.86, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (remaining / ROUND_MS));
    ctx.closePath();
    ctx.fill();
    text(String(Math.ceil(remaining / 1000)), cx, cy + 3 * U, r * 0.9, "#FFFFFF", INK);
    activeSlots().forEach(function (slot) {
      var j = jarRect(slot);
      global.HoverButtons.roundRect(ctx, j.x, j.y, j.w, j.h, 28 * U);
      ctx.fillStyle = global.BodyTrack.COLORS[slot].hex;
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.35)";
      ctx.beginPath();
      ctx.arc(j.x + 48 * U, j.y + j.h / 2, 34 * U, 0, Math.PI * 2);
      ctx.fill();
      drawButterflyShape(j.x + 48 * U, j.y + j.h / 2, 26 * U, "#FFFFFF", 0.9, 0);
      text(String(shown[slot]), j.x + 112 * U, j.y + j.h / 2 + 3 * U, 60 * U, "#FFFFFF");
    });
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
    ctx.fillStyle = ["#2BC48A", "#FFC233", "#1FB5FF", "#FF6FB5"][Math.max(0, n)];
    ctx.beginPath();
    ctx.arc(W / 2, H / 2, size * 0.75, 0, Math.PI * 2);
    ctx.fill();
    text(n > 0 ? String(n) : "Já!", W / 2, H / 2 + 8 * U, size * (n > 0 ? 1 : 0.6), "#FFFFFF");
    drawHowTo(W / 2, H / 2 + 330 * U);
  }

  /**
   * Draws the "how to play" pictogram: a still hand blob with a butterfly
   * resting on it inside a progress ring.
   *
   * @param {number} x Centre x [px].
   * @param {number} y Centre y [px].
   */
  function drawHowTo(x, y) {
    var t = lastNow / 1000;
    ctx.fillStyle = "#FF5A5F";
    ctx.beginPath();
    ctx.arc(x, y + 30 * U, 50 * U, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 10 * U;
    ctx.lineCap = "round";
    ctx.strokeStyle = "rgba(255,255,255,0.8)";
    ctx.beginPath();
    ctx.arc(x, y - 55 * U, 66 * U, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = "#2BC48A";
    ctx.beginPath();
    ctx.arc(x, y - 55 * U, 66 * U, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ((t % 3) / 3));
    ctx.stroke();
    drawButterflyShape(x, y - 55 * U, 40 * U, "#7C5CFF", 0.35 + 0.3 * Math.abs(Math.sin(t * 2.2)), 0);
  }

  /** Draws the results: one bar per player, crown on the best, team total. */
  function drawResults() {
    var slots = scores.map(function (v, s) { return s; }).filter(function (s) { return scores[s] > 0; });
    var best = Math.max.apply(null, scores.concat([1]));
    var total = scores.reduce(function (a, b) { return a + b; }, 0);
    for (var st = -1; st <= 1; st++) {
      drawStar(W / 2 + st * 130 * U, 110 * U + Math.abs(st) * 25 * U, (st === 0 ? 75 : 55) * U);
    }
    drawButterflyShape(W / 2 - 90 * U, 245 * U, 46 * U, "#FF6FB5", 0.9, 0);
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
      if (scores[s] === best && t >= 1) { drawCrown(x + barW / 2, base - h - 50 * U, Math.min(90 * U, barW * 0.6)); }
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
   * Demo-mode test hook: for the first player's right hand, holds the
   * landmarks still for 8 s in every 14 s cycle of the round, so a landing
   * and a befriending can be verified with the moving demo dancers. Does
   * nothing outside demo mode or with `?still=0`.
   *
   * @param {number} elapsed Time since the round started [ms].
   */
  function demoHoldStill(elapsed) {
    if (!tracker.demo || params.get("still") === "0") { return; }
    var p = tracker.players.filter(function (q) { return q.slot === 0; })[0];
    var phase = elapsed % 14000;
    if (!p || phase < 1000 || phase > 9000) { demoFreeze = null; return; }
    var idx = [16, 18, 20, 22];
    if (!demoFreeze) { demoFreeze = idx.map(function (i) { return { x: p.kp[i].x, y: p.kp[i].y }; }); }
    idx.forEach(function (i, k) { p.kp[i].x = demoFreeze[k].x; p.kp[i].y = demoFreeze[k].y; });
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
    var t = now / 1000;

    drawBackground();
    drawGarden(t);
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
      demoHoldStill(elapsed);
      updateHands(dt / 1000);
      updateButterflies(dt / 1000, t);
      updateEffects(dt / 1000);
      drawStillGlow(t);
      drawPlayers();
      butterflies.forEach(function (b) { drawButterfly(b, t); });
      drawEffects();
      drawHud(Math.max(0, ROUND_MS - elapsed));
      if (elapsed >= ROUND_MS) { setState("results"); }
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
