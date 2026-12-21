/**
 * @file main.js
 * @description Bubble Pop: a calm, body-controlled kids' game. Fruit, candy
 * and stars drift down slowly from the top, swaying like leaves, and players
 * catch them with their head or hands, seen by the phone camera; each player
 * is a head blob with two open-hand blobs. One or two slow, floaty air-filled
 * balloons hop gently around the screen and score when kicked. Effects are
 * small and sound rate is limited.
 *
 * The body is the main interface: players join by stepping into view (each
 * gets a colour), and menus are chosen by holding a hand blob over a big button;
 * the buttons can also be tapped or clicked.
 * Flat, playful visuals drawn on one full-screen canvas.
 *
 * Main components:
 * - Game states: "loading", "lobby", "countdown", "play", "results", "error".
 * - Falling objects: sparse spawning, gentle gravity with terminal speed and
 *   sway, hit tests (+1, golden star +3), floor splat, small burst particles.
 * - Balloons: never leave the screen; light gravity, air drag, soft bounces,
 *   rare gentle hops; a head or hand touch nudges them away for +2 points.
 * - Rate-limited pop sounds (`playPop`).
 * - Camera background on/off (button in the lobby, `?bg=0|1`).
 * - Lobby, HUD and results screens with `HoverButtons` menus.
 * - Camera choice (front, back, back ultra-wide) saved in `localStorage`.
 */
(function (global) {
  "use strict";

  var Audio = global.BubblePop.Audio;
  var ROUND_MS = 75000;
  var POP_GAP_MS = 160;
  var COUNTDOWN_MS = 3000;
  var CAMERA_KEY = "jogostv_bubblepop_camera_v1";
  var MIRROR_KEY = "jogostv_bubblepop_mirror_v1";
  var BG_KEY = "jogostv_bodyplay_camera_bg_v1";
  var OBJECT_KINDS = ["apple", "candy", "strawberry", "cherry", "donut", "star"];
  var OBJECT_COLORS = { apple: "#FF5A5F", star: "#FFC233", candy: "#7C5CFF", strawberry: "#FF4D6D", cherry: "#E63946", donut: "#C98A5B" };
  var INK = "#2B2D42";
  var BG = "#FFF4E0";
  var BUBBLE_COLORS = ["#FF5A5F", "#1FB5FF", "#FFC233", "#7C5CFF", "#2BC48A", "#FF8A3D", "#FF6FB5"];
  var CAMERA_BADGES = { front: "☺", back: "1×", wide: "0.5×" };
  var BODY_SCALE = 0.6;
  var MAX_PLAYERS = 6;
  var FONT = "'Nunito', 'Arial Rounded MT Bold', 'Helvetica Neue', sans-serif";

  var canvas = document.getElementById("game-canvas");
  var ctx = canvas.getContext("2d");
  var statusEl = document.getElementById("status-msg");
  var params = new URLSearchParams(global.location.search);

  var W = 0, H = 0, U = 1;
  var state = "loading";
  var stateAt = 0;
  var lastNow = 0;
  var objects = [];
  var showCamera = true;
  var balloons = [];
  var balloonAcc = 0;
  var particles = [];
  var floaters = [];
  var scores = [0, 0, 0, 0, 0, 0];
  var spawnAcc = 0;
  var noteIdx = 0;
  var lastPopAt = -1000;
  var lastCountdown = -1;
  var wakeLock = null;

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
      objects = []; balloons = []; particles = []; floaters = [];
      balloonAcc = 0;
      scores = [0, 0, 0, 0, 0, 0];
      lastCountdown = -1;
      spawnAcc = 0;
    } else if (next === "play") {
      Audio.startMusic();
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

  /**
   * Spawns one falling object above the top edge, away from the latest
   * objects so they spread over the whole width.
   *
   * @param {number} elapsed Time since the round started [ms].
   */
  function spawnObject(elapsed) {
    var kind = Math.random() < 0.08 ? "star" : OBJECT_KINDS[Math.floor(Math.random() * (OBJECT_KINDS.length - 1))];
    var r = (kind === "star" ? 44 : 30 + Math.random() * 24) * U;
    var speed = (25 + Math.random() * 20 + elapsed / ROUND_MS * 15) * U;
    var x = r, bestGap = -1;
    for (var c = 0; c < 6; c++) {
      var cand = r + Math.random() * (W - 2 * r);
      var gap = W;
      for (var k = Math.max(0, objects.length - 6); k < objects.length; k++) {
        gap = Math.min(gap, Math.abs(objects[k].x - cand));
      }
      if (gap > bestGap) { bestGap = gap; x = cand; }
    }
    objects.push({
      x: x,
      y: -r,
      r: r,
      vy: speed,
      phase: Math.random() * Math.PI * 2,
      rot: (Math.random() - 0.5) * 0.6,
      spin: (Math.random() - 0.5) * 0.5,
      kind: kind,
      golden: kind === "star",
      splat: 0
    });
  }

  /**
   * Plays a pop sound unless one played less than `POP_GAP_MS` ago.
   *
   * @param {number} note Note index 0..7.
   * @param {boolean} golden Whether to play the golden variant.
   */
  function playPop(note, golden) {
    if (lastNow - lastPopAt < POP_GAP_MS) { return; }
    lastPopAt = lastNow;
    Audio.pop(note, golden);
  }

  /**
   * Catches an object: score, sound, particles and a floating "+N".
   *
   * @param {Object} b Falling object.
   * @param {Object} player Player who caught it.
   */
  function catchObject(b, player) {
    var pts = b.golden ? 3 : 1;
    scores[player.slot] += pts;
    playPop(noteIdx, b.golden);
    noteIdx = (noteIdx + 1 + Math.floor(Math.random() * 2)) % 8;
    var col = OBJECT_COLORS[b.kind];
    for (var i = 0; i < 5; i++) {
      var a = (i / 5) * Math.PI * 2 + Math.random() * 0.4;
      var sp = (70 + Math.random() * 80) * U;
      particles.push({ x: b.x, y: b.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: b.r * (0.07 + Math.random() * 0.06), color: col, life: 1 });
    }
    floaters.push({ x: b.x, y: b.y, text: "+" + pts, color: player.color, life: 1 });
  }

  /**
   * Advances falling objects, balloons, collisions and effects.
   *
   * @param {number} dt Frame time [ms].
   * @param {number} elapsed Time since the round started [ms].
   */
  function updatePlay(dt, elapsed) {
    var s = dt / 1000;
    var rate = Math.min(1.1, 0.5 + (elapsed / ROUND_MS) * 0.6) + tracker.players.length * 0.05;
    var maxObjects = 4 + tracker.players.length;
    var falling = objects.filter(function (o) { return o.splat === 0; }).length;
    spawnAcc = Math.min(spawnAcc + rate * s, 1);
    if (spawnAcc >= 1 && falling < maxObjects) { spawnAcc -= 1; spawnObject(elapsed); }

    var limbs = [];
    tracker.players.forEach(function (p) {
      var h = global.BodyTrack.headPoint(p);
      if (h) { limbs.push({ x: h.x, y: h.y, r: h.r, player: p }); }
      global.BodyTrack.handPoints(p).forEach(function (l) { limbs.push({ x: l.x, y: l.y, r: l.r, player: p }); });
    });

    var floor = H - 12 * U;
    for (var i = objects.length - 1; i >= 0; i--) {
      var b = objects[i];
      if (b.splat > 0) {
        b.splat += s;
        if (b.splat > 0.7) { objects.splice(i, 1); }
        continue;
      }
      b.phase += s * 1.1;
      b.vy = Math.min(b.vy + 40 * U * s, 60 * U);
      b.y += b.vy * s;
      b.x = Math.max(b.r, Math.min(W - b.r, b.x + Math.sin(b.phase) * 45 * U * s));
      b.rot += b.spin * s;
      var hit = null;
      for (var j = 0; j < limbs.length; j++) {
        var l = limbs[j];
        if (Math.hypot(l.x - b.x, l.y - b.y) < b.r + l.r) { hit = l.player; break; }
      }
      if (hit) { catchObject(b, hit); objects.splice(i, 1); }
      else if (b.y + b.r >= floor) { b.y = floor - b.r; b.splat = 0.0001; }
    }
    updateBalloons(s, limbs);
    updateEffects(s);
  }

  /**
   * Spawns, moves and resolves floaty balloons: light gravity, air drag,
   * soft bounces off floor, walls and ceiling, rare gentle hops, and a soft
   * kick (+2 points) when a head or hand touches them.
   *
   * @param {number} s Frame time [s].
   * @param {Array<{x:number,y:number,r:number,player:Object}>} limbs Contact points [px].
   */
  function updateBalloons(s, limbs) {
    var maxBalloons = tracker.players.length >= 4 ? 2 : 1;
    balloonAcc += s;
    if (balloonAcc > 1.2 && balloons.length < maxBalloons) {
      balloonAcc = 0;
      var r0 = 72 * U;
      balloons.push({
        x: r0 + Math.random() * (W - 2 * r0), y: r0, vx: (Math.random() - 0.5) * 120 * U, vy: 0, r: r0, age: 0,
        color: BUBBLE_COLORS[Math.floor(Math.random() * BUBBLE_COLORS.length)], toucher: null, cool: 0,
        squash: 0, hop: 3 + Math.random() * 3
      });
    }
    var floor = H - 12 * U;
    var maxSpeed = 700 * U;
    for (var i = 0; i < balloons.length; i++) {
      var b = balloons[i];
      b.age += s;
      b.cool = Math.max(0, b.cool - s);
      b.squash = Math.max(0, b.squash - s * 4);
      b.hop -= s;
      if (b.hop <= 0) {
        b.hop = 4 + Math.random() * 4;
        b.vy = -(260 + Math.random() * 120) * U;
        b.vx += (Math.random() - 0.5) * 200 * U;
      }
      b.vy += 200 * U * s;
      b.vx *= Math.max(0, 1 - 0.6 * s);
      b.vy *= Math.max(0, 1 - 0.5 * s);
      b.x += b.vx * s; b.y += b.vy * s;
      for (var j = 0; j < limbs.length && b.cool === 0; j++) {
        var l = limbs[j];
        var dx = b.x - l.x, dy = b.y - l.y, d = Math.hypot(dx, dy) || 1;
        if (d < b.r + l.r) {
          b.vx = dx / d * 550 * U;
          b.vy = dy / d * 550 * U - 120 * U;
          b.x = l.x + dx / d * (b.r + l.r);
          b.y = l.y + dy / d * (b.r + l.r);
          b.toucher = l.player;
          b.cool = 0.5;
          b.squash = 1;
          scores[l.player.slot] += 2;
          playPop(0, false);
          floaters.push({ x: b.x, y: b.y - b.r, text: "+2", color: l.player.color, life: 1 });
        }
      }
      var sp = Math.hypot(b.vx, b.vy);
      if (sp > maxSpeed) { b.vx *= maxSpeed / sp; b.vy *= maxSpeed / sp; }
      if (b.x < b.r) { b.x = b.r; b.vx = Math.abs(b.vx) * 0.6; b.squash = Math.max(b.squash, 0.5); }
      if (b.x > W - b.r) { b.x = W - b.r; b.vx = -Math.abs(b.vx) * 0.6; b.squash = Math.max(b.squash, 0.5); }
      if (b.y < b.r) { b.y = b.r; b.vy = Math.abs(b.vy) * 0.6; b.squash = Math.max(b.squash, 0.5); }
      if (b.y > floor - b.r) {
        b.y = floor - b.r;
        b.vy = -Math.abs(b.vy) * 0.6;
        if (Math.abs(b.vy) > 120 * U) { b.squash = Math.max(b.squash, 0.6); }
      }
    }
  }

  /**
   * Draws a flat balloon with knot and string, squashed after a bounce or
   * kick; ringed in the colour of the last player who touched it.
   *
   * @param {Object} b Balloon.
   */
  function drawBalloon(b) {
    var rx = b.r * 0.85 * (1 + 0.22 * b.squash), ry = b.r * (1 - 0.18 * b.squash);
    ctx.save();
    ctx.strokeStyle = INK;
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = 3 * U;
    ctx.beginPath();
    ctx.moveTo(b.x, b.y + ry + 10 * U);
    for (var k = 1; k <= 6; k++) {
      ctx.lineTo(b.x + Math.sin(k * 1.4 + b.age * 4) * 8 * U, b.y + ry + 10 * U + k * 14 * U);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = b.color;
    ctx.beginPath();
    ctx.moveTo(b.x, b.y + ry - 4 * U);
    ctx.lineTo(b.x + 12 * U, b.y + ry + 12 * U);
    ctx.lineTo(b.x - 12 * U, b.y + ry + 12 * U);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(b.x, b.y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = (b.toucher ? 10 : 5) * U;
    ctx.strokeStyle = b.toucher ? b.toucher.color : "#FFFFFF";
    ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,0.8)";
    ctx.beginPath();
    ctx.ellipse(b.x - rx * 0.4, b.y - ry * 0.4, rx * 0.16, ry * 0.24, -0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /**
   * Advances small particles and slow floating score texts.
   *
   * @param {number} s Frame time [s].
   */
  function updateEffects(s) {
    particles.forEach(function (p) {
      p.life -= s * 1.4;
      p.x += p.vx * s; p.y += p.vy * s; p.vy += 120 * U * s;
    });
    particles = particles.filter(function (p) { return p.life > 0; });
    floaters.forEach(function (f) { f.life -= s * 0.8; f.y -= 45 * U * s; });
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
   * Draws a falling object (apple, star, candy, strawberry, cherries or
   * donut) as flat canvas paths; squashes and fades while splatting.
   *
   * @param {Object} b Falling object.
   */
  function drawObject(b) {
    var r = b.r;
    var sq = b.splat > 0 ? Math.min(1, b.splat * 6) : 0;
    ctx.save();
    ctx.globalAlpha = b.splat > 0 ? Math.max(0, 1 - b.splat / 0.7) : 1;
    ctx.translate(b.x, b.y + r * 0.5 * sq);
    ctx.scale(1 + 0.5 * sq, 1 - 0.5 * sq);
    ctx.rotate(b.splat > 0 ? 0 : b.rot);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    var col = OBJECT_COLORS[b.kind];
    ctx.fillStyle = col;
    ctx.strokeStyle = col;
    if (b.kind === "apple") {
      ctx.beginPath();
      ctx.arc(-r * 0.32, r * 0.1, r * 0.7, 0, Math.PI * 2);
      ctx.arc(r * 0.32, r * 0.1, r * 0.7, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#8B5A2B";
      ctx.lineWidth = r * 0.12;
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.45);
      ctx.quadraticCurveTo(r * 0.05, -r * 0.8, r * 0.2, -r * 0.95);
      ctx.stroke();
      ctx.fillStyle = "#2BC48A";
      ctx.beginPath();
      ctx.ellipse(r * 0.4, -r * 0.7, r * 0.3, r * 0.14, -0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.6)";
      ctx.beginPath();
      ctx.ellipse(-r * 0.5, -r * 0.1, r * 0.12, r * 0.2, 0.4, 0, Math.PI * 2);
      ctx.fill();
    } else if (b.kind === "star") {
      ctx.beginPath();
      for (var k = 0; k < 10; k++) {
        var rr = k % 2 ? r * 0.48 : r;
        var a = -Math.PI / 2 + k * Math.PI / 5;
        ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      ctx.closePath();
      ctx.fill();
      ctx.lineWidth = r * 0.1;
      ctx.strokeStyle = "#FFFFFF";
      ctx.stroke();
    } else if (b.kind === "candy") {
      ctx.beginPath();
      ctx.moveTo(-r * 0.5, 0);
      ctx.lineTo(-r * 1.05, -r * 0.45);
      ctx.lineTo(-r * 1.05, r * 0.45);
      ctx.closePath();
      ctx.moveTo(r * 0.5, 0);
      ctx.lineTo(r * 1.05, -r * 0.45);
      ctx.lineTo(r * 1.05, r * 0.45);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#FF6FB5";
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 0.62, r * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = r * 0.12;
      ctx.beginPath();
      ctx.moveTo(-r * 0.3, -r * 0.4);
      ctx.quadraticCurveTo(0, 0, -r * 0.3, r * 0.4);
      ctx.stroke();
    } else if (b.kind === "strawberry") {
      ctx.beginPath();
      ctx.moveTo(-r * 0.75, -r * 0.5);
      ctx.quadraticCurveTo(-r * 0.9, r * 0.35, 0, r * 0.95);
      ctx.quadraticCurveTo(r * 0.9, r * 0.35, r * 0.75, -r * 0.5);
      ctx.quadraticCurveTo(0, -r * 0.8, -r * 0.75, -r * 0.5);
      ctx.fill();
      ctx.fillStyle = "#FFE08A";
      [[-0.3, -0.1], [0.3, -0.1], [0, 0.2], [-0.35, 0.3], [0.35, 0.3], [0, 0.58]].forEach(function (p) {
        ctx.beginPath();
        ctx.ellipse(p[0] * r, p[1] * r, r * 0.06, r * 0.1, 0, 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.fillStyle = "#2BC48A";
      ctx.beginPath();
      ctx.moveTo(-r * 0.6, -r * 0.55);
      ctx.lineTo(-r * 0.25, -r * 0.8);
      ctx.lineTo(0, -r * 0.6);
      ctx.lineTo(r * 0.25, -r * 0.8);
      ctx.lineTo(r * 0.6, -r * 0.55);
      ctx.lineTo(0, -r * 0.35);
      ctx.closePath();
      ctx.fill();
    } else if (b.kind === "cherry") {
      ctx.strokeStyle = "#2BC48A";
      ctx.lineWidth = r * 0.1;
      ctx.beginPath();
      ctx.moveTo(-r * 0.4, r * 0.3);
      ctx.quadraticCurveTo(-r * 0.2, -r * 0.6, r * 0.2, -r * 0.9);
      ctx.moveTo(r * 0.45, r * 0.4);
      ctx.quadraticCurveTo(r * 0.3, -r * 0.5, r * 0.2, -r * 0.9);
      ctx.stroke();
      ctx.fillStyle = "#2BC48A";
      ctx.beginPath();
      ctx.ellipse(r * 0.45, -r * 0.85, r * 0.3, r * 0.13, -0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(-r * 0.4, r * 0.4, r * 0.48, 0, Math.PI * 2);
      ctx.arc(r * 0.45, r * 0.5, r * 0.48, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#FF6FB5";
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.82, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#FFFFFF";
      [[-0.45, -0.3, 0.6], [0.4, -0.45, -0.5], [0.5, 0.25, 1], [-0.3, 0.5, 0.2], [0.05, -0.65, 0]].forEach(function (p) {
        ctx.save();
        ctx.translate(p[0] * r, p[1] * r);
        ctx.rotate(p[2]);
        ctx.fillRect(-r * 0.12, -r * 0.04, r * 0.24, r * 0.08);
        ctx.restore();
      });
      ctx.fillStyle = BG;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /** Draws the floor strip where objects splat and balloons bounce. */
  function drawFloorLine() {
    ctx.fillStyle = "rgba(43,45,66,0.18)";
    for (var x = 0; x < W; x += 60 * U) {
      ctx.fillRect(x, H - 12 * U, 36 * U, 12 * U);
    }
  }

  /** Draws small pop particles and floating score texts. */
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
      ctx.globalAlpha = Math.max(0, f.life);
      text(f.text, f.x, f.y, 44 * U, f.color, "#FFFFFF");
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
   * Draws the play HUD: per-player scores and the round timer.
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
    var slots = activeSlots();
    var pw = 150 * U, ph = 96 * U, step = 170 * U;
    for (var i = 0; i < slots.length; i++) {
      var col = i % 3;
      var sx = i < 3 ? 40 * U + col * step : W - 40 * U - pw - col * step;
      var c = global.BodyTrack.COLORS[slots[i]].hex;
      global.HoverButtons.roundRect(ctx, sx, 40 * U, pw, ph, 28 * U);
      ctx.fillStyle = c;
      ctx.fill();
      text(String(scores[slots[i]]), sx + pw / 2, 40 * U + ph / 2 + 3 * U, 64 * U, "#FFFFFF");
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
   * Draws the "how to play" pictogram: a head blob bumping a bubble that
   * bursts (hands pop bubbles too).
   *
   * @param {number} x Centre x [px].
   * @param {number} y Centre y [px].
   */
  function drawHowTo(x, y) {
    drawMiniBlob(x - 60 * U, y + 10 * U, 60 * U, "#FF5A5F", true);
    ctx.fillStyle = "#1FB5FF";
    ctx.lineWidth = 6 * U;
    ctx.strokeStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.arc(x + 60 * U, y - 40 * U, 40 * U, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = "#FFC233";
    ctx.lineCap = "round";
    for (var k = 0; k < 3; k++) {
      var a = -Math.PI / 2 + (k - 1) * 0.6 + 0.4;
      ctx.beginPath();
      ctx.moveTo(x + 60 * U + Math.cos(a) * 55 * U, y - 40 * U + Math.sin(a) * 55 * U);
      ctx.lineTo(x + 60 * U + Math.cos(a) * 80 * U, y - 40 * U + Math.sin(a) * 80 * U);
      ctx.stroke();
    }
  }

  /** Draws the results: one bar per player, crown on the best, team total. */
  function drawResults() {
    var slots = scores.map(function (v, s) { return s; }).filter(function (s) { return scores[s] > 0; });
    var best = Math.max.apply(null, scores.concat([1]));
    var total = scores.reduce(function (a, b) { return a + b; }, 0);
    for (var st = -1; st <= 1; st++) {
      drawStar(W / 2 + st * 130 * U, 110 * U + Math.abs(st) * 25 * U, (st === 0 ? 75 : 55) * U);
    }
    ctx.fillStyle = "#1FB5FF";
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
      updatePlay(dt, elapsed);
      objects.forEach(drawObject);
      balloons.forEach(drawBalloon);
      drawFloorLine();
      drawPlayers();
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

  // LEGACY: replaced in v0.5.0 by spawnObject, drawObject and catchObject.
  // /**
  //  * Spawns one bubble below the bottom edge, away from the latest bubbles
  //  * so they spread over the whole width.
  //  *
  //  * @param {number} elapsed Time since the round started [ms].
  //  */
  // function spawnBubble(elapsed) {
  //   var golden = Math.random() < 0.08;
  //   var r = (golden ? 42 : 30 + Math.random() * 24) * U;
  //   var speed = (110 + Math.random() * 60 + elapsed / ROUND_MS * 80) * U;
  //   var x = r, bestGap = -1;
  //   for (var c = 0; c < 6; c++) {
  //     var cand = r + Math.random() * (W - 2 * r);
  //     var gap = W;
  //     for (var k = Math.max(0, bubbles.length - 6); k < bubbles.length; k++) {
  //       gap = Math.min(gap, Math.abs(bubbles[k].x - cand));
  //     }
  //     if (gap > bestGap) { bestGap = gap; x = cand; }
  //   }
  //   bubbles.push({
  //     x: x,
  //     y: H + r,
  //     r: r,
  //     vy: -speed,
  //     phase: Math.random() * Math.PI * 2,
  //     color: BUBBLE_COLORS[Math.floor(Math.random() * BUBBLE_COLORS.length)],
  //     golden: golden
  //   });
  // }
  // /**
  //  * Draws a flat bubble (or a golden star bubble).
  //  *
  //  * @param {Object} b Bubble.
  //  */
  // function drawBubble(b) {
  //   ctx.save();
  //   ctx.globalAlpha = 0.9;
  //   ctx.fillStyle = b.golden ? "#FFC233" : b.color;
  //   ctx.beginPath();
  //   ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
  //   ctx.fill();
  //   ctx.globalAlpha = 1;
  //   ctx.lineWidth = Math.max(3, b.r * 0.08);
  //   ctx.strokeStyle = "#FFFFFF";
  //   ctx.stroke();
  //   ctx.fillStyle = "rgba(255,255,255,0.85)";
  //   ctx.beginPath();
  //   ctx.arc(b.x - b.r * 0.38, b.y - b.r * 0.38, b.r * 0.18, 0, Math.PI * 2);
  //   ctx.fill();
  //   if (b.golden) {
  //     ctx.fillStyle = "#FFFFFF";
  //     ctx.beginPath();
  //     for (var k = 0; k < 10; k++) {
  //       var rr = k % 2 ? b.r * 0.22 : b.r * 0.52;
  //       var a = -Math.PI / 2 + k * Math.PI / 5 + b.phase * 0.3;
  //       ctx.lineTo(b.x + Math.cos(a) * rr, b.y + Math.sin(a) * rr);
  //     }
  //     ctx.closePath();
  //     ctx.fill();
  //   }
  //   ctx.restore();
  // }
  // /**
  //  * Pops a balloon on the floor: 5 points to the last player who touched it.
  //  *
  //  * @param {Object} b Balloon.
  //  */
  // function popBalloon(b) {
  //   var p = b.toucher;
  //   scores[p.slot] += 5;
  //   Audio.pop(7, true);
  //   for (var i = 0; i < 16; i++) {
  //     var a = Math.PI + (i / 15) * Math.PI;
  //     var sp = (250 + Math.random() * 300) * U;
  //     particles.push({ x: b.x, y: b.y + b.r * 0.6, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: b.r * 0.12, color: b.color, life: 1 });
  //   }
  //   particles.push({ ring: true, x: b.x, y: b.y, r: b.r, color: p.color, life: 1 });
  //   floaters.push({ x: b.x, y: b.y - b.r, text: "+5", color: p.color, life: 1.3 });
  // }
})(window);
