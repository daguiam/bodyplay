/**
 * @file main.js
 * @description Freeze Dance: a body-controlled kids' game. Music plays and
 * everybody dances; when it stops, players must freeze. Each player is a head
 * blob with two hand blobs seen by the phone camera.
 *
 * Players still enough during the freeze earn a star; movers wobble and turn
 * grey for that freeze. Menus are chosen by holding a hand blob over a big
 * button or by tapping it.
 *
 * Main components:
 * - Game states: "loading", "lobby", "countdown", "play", "results", "error".
 * - Round phases inside "play": "dance", "freeze", "reveal".
 * - Per-player movement meter (head and hand points, normalised by body size).
 * - Lobby, HUD (round dots, icons) and results screens with `HoverButtons`.
 * - Camera and mirror choices saved in `localStorage`.
 */
(function (global) {
  "use strict";

  var Audio = global.BodyPlayAudio;
  var COUNTDOWN_MS = 3000;
  var ROUNDS = 8;
  var DANCE_MIN_MS = 4000;
  var DANCE_MAX_MS = 8000;
  var FREEZE_MS = 3000;
  var GRACE_MS = 400;
  var REVEAL_MS = 1800;
  var MOVE_LIMIT = 0.5;
  var LAZY_LIMIT = 0.6;
  var LAZY_AFTER_MS = 1500;
  var MIN_FRAMES = 8;
  var CAMERA_KEY = "jogostv_bubblepop_camera_v1";
  var MIRROR_KEY = "jogostv_bubblepop_mirror_v1";
  var HOME_URL = "../index.html";
  var INK = "#2B2D42";
  var BG = "#FFF4E0";
  var PALETTE = ["#FF5A5F", "#1FB5FF", "#FFC233", "#7C5CFF", "#2BC48A", "#FF8A3D", "#FF6FB5"];
  var GREY = "#9AA0A6";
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
  var lastCountdown = -1;
  var wakeLock = null;

  var round = 0;
  var phase = "dance";
  var phaseAt = 0;
  var danceMs = 5000;
  var stars = [0, 0, 0, 0, 0, 0];
  var played = [false, false, false, false, false, false];
  var meters = {};
  var verdict = {};
  var bursts = [];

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
      global.location.href = HOME_URL;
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
      stars = [0, 0, 0, 0, 0, 0];
      played = [false, false, false, false, false, false];
      bursts = [];
      round = 0;
      lastCountdown = -1;
    } else if (next === "play") {
      startRound(1);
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
   * Starts a round: music on, random dance length, movement meters cleared.
   *
   * @param {number} n Round number, 1-based.
   */
  function startRound(n) {
    round = n;
    phase = "dance";
    phaseAt = lastNow;
    danceMs = DANCE_MIN_MS + Math.random() * (DANCE_MAX_MS - DANCE_MIN_MS);
    meters = {};
    verdict = {};
    Audio.startMusic();
  }

  /**
   * Moves to a round phase.
   *
   * @param {string} next "dance", "freeze" or "reveal".
   */
  function setPhase(next) {
    phase = next;
    phaseAt = lastNow;
    if (next === "freeze") {
      Audio.stopMusic();
      Audio.countdown(0);
      meters = {};
    } else if (next === "reveal") {
      judge();
    }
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
   * Returns the tracked points of a player: head first, then hands.
   *
   * @param {Object} p Tracked player.
   * @returns {Array<{x:number,y:number}>} Points [px].
   */
  function bodyPoints(p) {
    var pts = [];
    var h = global.BodyTrack.headPoint(p);
    if (h) { pts.push(h); }
    return pts.concat(global.BodyTrack.handPoints(p));
  }

  /**
   * Updates each player's movement meter from this frame's head and hand points:
   * mean displacement per second divided by the player's size [1/s].
   *
   * @param {number} dt Frame time [ms].
   * @param {boolean} count Whether to accumulate into the freeze total.
   */
  function trackMovement(dt, count) {
    var s = Math.max(0.001, dt / 1000);
    tracker.players.forEach(function (p) {
      var pts = bodyPoints(p);
      var m = meters[p.slot];
      if (!m) { m = meters[p.slot] = { prev: null, speed: 0, sum: 0, frames: 0, still: 0 }; }
      if (m.prev && m.prev.length === pts.length && pts.length > 0 && p.size > 0) {
        var d = 0;
        for (var i = 0; i < pts.length; i++) { d += Math.hypot(pts[i].x - m.prev[i].x, pts[i].y - m.prev[i].y); }
        var v = d / pts.length / p.size / s;
        m.speed += (v - m.speed) * Math.min(1, dt / 400);
        if (count) { m.sum += v; m.frames++; }
      }
      m.prev = pts.map(function (q) { return { x: q.x, y: q.y }; });
    });
  }

  /** Scores the freeze: a star for each player below the movement limit, a wobble for the others. */
  function judge() {
    tracker.players.forEach(function (p) {
      var m = meters[p.slot];
      if (!m || m.frames < MIN_FRAMES) { return; }
      played[p.slot] = true;
      var avg = m.sum / m.frames;
      if (avg < MOVE_LIMIT) {
        stars[p.slot]++;
        verdict[p.slot] = "still";
        var hp = global.BodyTrack.headPoint(p);
        if (hp) { bursts.push({ x: hp.x, y: hp.y - hp.r * 1.5, color: p.color, at: lastNow }); }
        Audio.pop(5 + (round % 3), true);
      } else {
        verdict[p.slot] = "moved";
      }
    });
  }

  /**
   * Advances the round phases and movement tracking.
   *
   * @param {number} dt Frame time [ms].
   */
  function updatePlay(dt) {
    var e = lastNow - phaseAt;
    if (phase === "dance") {
      trackMovement(dt, false);
      if (e >= danceMs) { setPhase("freeze"); }
    } else if (phase === "freeze") {
      trackMovement(dt, e >= GRACE_MS);
      if (e >= FREEZE_MS) { setPhase("reveal"); }
    } else if (e >= REVEAL_MS) {
      if (round >= ROUNDS) { setState("results"); } else { startRound(round + 1); }
    }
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

  /**
   * Draws the dance-phase background: bouncing colour discs and bars.
   *
   * @param {number} t Time [s].
   */
  function drawDanceBackdrop(t) {
    ctx.save();
    ctx.globalAlpha = 0.5;
    for (var i = 0; i < 14; i++) {
      var x = W * (i + 0.5) / 14;
      var bounce = Math.abs(Math.sin(t * 3 + i * 0.9));
      var r = (34 + 18 * Math.sin(t * 2 + i)) * U;
      ctx.fillStyle = PALETTE[i % PALETTE.length];
      ctx.beginPath();
      ctx.arc(x, H - 60 * U - bounce * 220 * U, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x, 60 * U + (1 - bounce) * 120 * U + 140 * U, r * 0.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /**
   * Draws a flat music note (two beamed eighth notes).
   *
   * @param {number} x Centre x [px].
   * @param {number} y Centre y [px].
   * @param {number} s Height [px].
   * @param {string} color Fill colour.
   */
  function drawNote(x, y, s, color) {
    var rx = s * 0.2, ry = s * 0.15, sw = s * 0.07;
    var lx = x - s * 0.22, rxp = x + s * 0.3;
    var yb = y + s * 0.3, top = y - s * 0.45;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(lx, yb, rx, ry, -0.4, 0, Math.PI * 2);
    ctx.ellipse(rxp, yb - s * 0.08, rx, ry, -0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(lx + rx - sw, top, sw, yb - top);
    ctx.fillRect(rxp + rx - sw, top - s * 0.08, sw, yb - top);
    ctx.beginPath();
    ctx.moveTo(lx + rx - sw, top);
    ctx.lineTo(rxp + rx, top - s * 0.08);
    ctx.lineTo(rxp + rx, top + s * 0.1);
    ctx.lineTo(lx + rx - sw, top + s * 0.18);
    ctx.closePath();
    ctx.fill();
  }

  /**
   * Draws a flat snowflake (three crossing bars with side branches).
   *
   * @param {number} x Centre x [px].
   * @param {number} y Centre y [px].
   * @param {number} r Arm length [px].
   * @param {string} color Stroke colour.
   */
  function drawSnowflake(x, y, r, color) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineCap = "round";
    ctx.lineWidth = r * 0.12;
    for (var k = 0; k < 6; k++) {
      var a = k * Math.PI / 3 - Math.PI / 2;
      var ex = x + Math.cos(a) * r, ey = y + Math.sin(a) * r;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(ex, ey);
      for (var side = -1; side <= 1; side += 2) {
        var bx = x + Math.cos(a) * r * 0.62, by = y + Math.sin(a) * r * 0.62;
        ctx.moveTo(bx, by);
        ctx.lineTo(bx + Math.cos(a + side * 0.9) * r * 0.32, by + Math.sin(a + side * 0.9) * r * 0.32);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * Draws the phase icon (note while dancing, snowflake while frozen) on a disc;
   * during the freeze a ring shows the time left.
   *
   * @param {number} e Time in the current phase [ms].
   */
  function drawPhaseIcon(e) {
    var cx = W / 2, cy = 250 * U, r = 130 * U;
    var t = lastNow / 1000;
    var dance = phase === "dance";
    var pulse = dance ? 1 + 0.08 * Math.sin(t * 10) : 1;
    ctx.fillStyle = dance ? "#FFC233" : "#1FB5FF";
    ctx.beginPath();
    ctx.arc(cx, cy, r * pulse, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 10 * U;
    ctx.strokeStyle = "#FFFFFF";
    ctx.stroke();
    if (dance) {
      drawNote(cx + Math.sin(t * 8) * 6 * U, cy, r * 1.25 * pulse, "#FFFFFF");
    } else {
      drawSnowflake(cx, cy, r * 0.68, "#FFFFFF");
      if (phase === "freeze") {
        ctx.lineWidth = 14 * U;
        ctx.strokeStyle = INK;
        ctx.beginPath();
        ctx.arc(cx, cy, r + 24 * U, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - e / FREEZE_MS));
        ctx.stroke();
      }
    }
  }

  /** Draws the 8 round dots at the top: done, current, to come. */
  function drawRoundDots() {
    var r = 16 * U, gap = 24 * U;
    var total = ROUNDS * 2 * r + (ROUNDS - 1) * gap;
    for (var i = 0; i < ROUNDS; i++) {
      var x = W / 2 - total / 2 + r + i * (2 * r + gap);
      var y = 50 * U;
      var done = i < round - 1 || (i === round - 1 && phase === "reveal");
      var cur = i === round - 1;
      ctx.beginPath();
      ctx.arc(x, y, cur ? r * 1.25 : r, 0, Math.PI * 2);
      ctx.fillStyle = done ? "#2BC48A" : (cur ? "#FFC233" : "rgba(43,45,66,0.18)");
      ctx.fill();
      if (cur) {
        ctx.lineWidth = 5 * U;
        ctx.strokeStyle = "#FFFFFF";
        ctx.stroke();
      }
    }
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
   * Draws a "?" bubble above a player's head (icon only).
   *
   * @param {number} x Centre x [px].
   * @param {number} y Centre y [px].
   * @param {number} r Radius [px].
   */
  function drawQuestion(x, y, r) {
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.moveTo(x - r * 0.3, y + r * 0.85);
    ctx.lineTo(x, y + r * 1.4);
    ctx.lineTo(x + r * 0.3, y + r * 0.85);
    ctx.fill();
    ctx.lineWidth = 4 * U;
    ctx.strokeStyle = INK;
    ctx.stroke();
    text("?", x, y + r * 0.06, r * 1.3, "#FF8A3D");
  }

  /** Draws every tracked player; movers in a freeze wobble and turn grey, lazy dancers get a "?" bubble. */
  function drawPlayers() {
    var t = lastNow / 1000;
    tracker.players.forEach(function (p) {
      var moved = state === "play" && phase === "reveal" && verdict[p.slot] === "moved";
      var shown = p;
      if (moved) {
        shown = Object.assign({}, p, { color: GREY });
        ctx.save();
        ctx.translate(Math.sin(t * 38) * 8 * U, 0);
        ctx.rotate(Math.sin(t * 30) * 0.03);
      }
      global.BodyTrack.drawHandBlobs(ctx, shown, moved ? 0.8 : 1);
      global.BodyTrack.drawHeadBlob(ctx, shown, moved ? 0.8 : 1);
      if (moved) { ctx.restore(); }
      var hp = global.BodyTrack.headPoint(p);
      if (!hp) { return; }
      var age = lastNow - p.joinedAt;
      if (age < 1200) {
        ctx.save();
        ctx.globalAlpha = 1 - age / 1200;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 10 * U;
        ctx.beginPath();
        ctx.arc(hp.x, hp.y, hp.r * (1 + age / 400), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      var m = meters[p.slot];
      if (state === "play" && phase === "dance" && lastNow - phaseAt > LAZY_AFTER_MS && m && m.speed < LAZY_LIMIT) {
        drawQuestion(hp.x, hp.y - hp.r * 1.9 + Math.sin(t * 5) * 6 * U, 34 * U);
      }
    });
  }

  /** Draws the star bursts earned at the end of a freeze. */
  function drawBursts() {
    bursts = bursts.filter(function (b) { return lastNow - b.at < 1700; });
    bursts.forEach(function (b) {
      var a = (lastNow - b.at) / 1700;
      var grow = Math.min(1, a * 4);
      ctx.save();
      ctx.globalAlpha = a > 0.7 ? (1 - a) / 0.3 : 1;
      ctx.strokeStyle = b.color;
      ctx.lineWidth = 8 * U;
      ctx.lineCap = "round";
      for (var k = 0; k < 10; k++) {
        var ang = k * Math.PI / 5 + a;
        ctx.beginPath();
        ctx.moveTo(b.x + Math.cos(ang) * 80 * U * grow, b.y + Math.sin(ang) * 80 * U * grow);
        ctx.lineTo(b.x + Math.cos(ang) * (120 + 60 * a) * U * grow, b.y + Math.sin(ang) * (120 + 60 * a) * U * grow);
        ctx.stroke();
      }
      ctx.restore();
      drawStar(b.x, b.y - a * 40 * U, 62 * U * (0.6 + 0.4 * grow));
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
    drawNote(W / 2 - 150 * U, H - 260 * U, 110 * U, "#FFC233");
    drawSnowflake(W / 2 + 150 * U, H - 260 * U, 62 * U, "#1FB5FF");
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
   * Draws the countdown number with the dance and freeze pictograms.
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
    drawNote(W / 2 - 110 * U, H / 2 + 340 * U, 120 * U, "#FFC233");
    drawSnowflake(W / 2 + 110 * U, H / 2 + 340 * U, 66 * U, "#1FB5FF");
  }

  /**
   * Draws the HUD of a round: tint, backdrop, icon, round dots and per-player star counts.
   *
   * @param {number} e Time in the current phase [ms].
   */
  function drawPlayHud(e) {
    var slots = [];
    for (var s = 0; s < MAX_PLAYERS; s++) {
      if (stars[s] > 0 || tracker.players.some(function (p) { return p.slot === s; })) { slots.push(s); }
    }
    var pw = 120 * U, ph = 80 * U, step = 136 * U;
    for (var i = 0; i < slots.length; i++) {
      var col = i % 3;
      var sx = i < 3 ? 40 * U + col * step : W - 40 * U - pw - col * step;
      var sy = 110 * U;
      global.HoverButtons.roundRect(ctx, sx, sy, pw, ph, 24 * U);
      ctx.fillStyle = global.BodyTrack.COLORS[slots[i]].hex;
      ctx.fill();
      drawStar(sx + 34 * U, sy + ph / 2, 24 * U);
      text(String(stars[slots[i]]), sx + 82 * U, sy + ph / 2 + 3 * U, 50 * U, "#FFFFFF");
    }
    drawRoundDots();
    drawPhaseIcon(e);
  }

  /** Draws the results: stars, one bar per player, crown on the best. */
  function drawResults() {
    var slots = [];
    for (var s = 0; s < MAX_PLAYERS; s++) { if (played[s] || stars[s] > 0) { slots.push(s); } }
    var best = Math.max.apply(null, stars.concat([1]));
    var total = stars.reduce(function (a, b) { return a + b; }, 0);
    for (var st = -1; st <= 1; st++) {
      drawStar(W / 2 + st * 130 * U, 110 * U + Math.abs(st) * 25 * U, (st === 0 ? 75 : 55) * U);
    }
    drawStar(W / 2 - 90 * U, 245 * U, 42 * U);
    text("× " + total, W / 2 + 40 * U, 248 * U, 76 * U, INK, "#FFFFFF");
    var gap = 40 * U, base = H - 120 * U, maxH = H * 0.45;
    var barW = Math.min(200 * U, (W * 0.62 - gap * (slots.length - 1)) / Math.max(1, slots.length));
    var totalW = slots.length * barW + (slots.length - 1) * gap;
    var t = Math.min(1, (lastNow - stateAt) / 900);
    for (var i = 0; i < slots.length; i++) {
      var sl = slots[i];
      var h = Math.max(30 * U, maxH * stars[sl] / best * t);
      var x = W / 2 - totalW / 2 + i * (barW + gap);
      global.HoverButtons.roundRect(ctx, x, base - h, barW, h, 28 * U);
      ctx.fillStyle = global.BodyTrack.COLORS[sl].hex;
      ctx.fill();
      text(String(stars[sl]), x + barW / 2, base - h + 50 * U, Math.min(80 * U, barW * 0.45), "#FFFFFF");
      if (stars[sl] === best && stars[sl] > 0 && t >= 1) { drawCrown(x + barW / 2, base - h - 50 * U, Math.min(90 * U, barW * 0.6)); }
    }
    resultsMenu.draw(ctx);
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
      updatePlay(dt);
      var e = now - phaseAt;
      if (phase === "dance") {
        drawDanceBackdrop(now / 1000);
      } else {
        ctx.fillStyle = phase === "freeze" ? "rgba(31,181,255,0.32)" : "rgba(31,181,255,0.14)";
        ctx.fillRect(0, 0, W, H);
      }
      drawPlayers();
      drawBursts();
      drawPlayHud(e);
    } else if (state === "results") {
      resultsMenu.update(allHands(), dt);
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
    if (e.key === "Escape" || e.key === "Backspace" || e.keyCode === 10009) { global.location.href = HOME_URL; }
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
