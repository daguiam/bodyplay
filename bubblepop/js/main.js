/**
 * @file main.js
 * @description Bubble Pop: a body-controlled kids' game. Bubbles float up and
 * players pop them with their hands, feet or head, seen by the phone camera.
 *
 * The body is the only interface: players join by stepping into view (each
 * gets a colour), and menus are chosen by holding a hand over a big button.
 * Flat, playful visuals drawn on one full-screen canvas.
 *
 * Main components:
 * - Game states: "loading", "lobby", "countdown", "play", "results", "error".
 * - Bubble spawning, movement, hit tests and pop particles.
 * - Lobby, HUD and results screens with `HoverButtons` menus.
 * - Camera choice (front, back, back ultra-wide) saved in `localStorage`.
 */
(function (global) {
  "use strict";

  var Audio = global.BubblePop.Audio;
  var ROUND_MS = 60000;
  var COUNTDOWN_MS = 3000;
  var CAMERA_KEY = "jogostv_bubblepop_camera_v1";
  var INK = "#2B2D42";
  var BG = "#FFF4E0";
  var BUBBLE_COLORS = ["#FF5A5F", "#1FB5FF", "#FFC233", "#7C5CFF", "#2BC48A", "#FF8A3D", "#FF6FB5"];
  var CAMERA_LABELS = { front: "Frontal", back: "Traseira", wide: "Grande angular" };
  var FONT = "'Nunito', 'Arial Rounded MT Bold', 'Helvetica Neue', sans-serif";

  var canvas = document.getElementById("game-canvas");
  var ctx = canvas.getContext("2d");
  var statusEl = document.getElementById("status-msg");
  var params = new URLSearchParams(global.location.search);

  var W = 0, H = 0, U = 1;
  var state = "loading";
  var stateAt = 0;
  var lastNow = 0;
  var bubbles = [];
  var particles = [];
  var floaters = [];
  var scores = [0, 0, 0, 0];
  var spawnAcc = 0;
  var noteIdx = 0;
  var lastCountdown = -1;
  var wakeLock = null;

  var savedCamera = null;
  try { savedCamera = global.localStorage.getItem(CAMERA_KEY); } catch (e) { savedCamera = null; }
  var tracker = global.BodyTrack.create({
    canvas: canvas,
    camera: params.get("cam") || savedCamera || "wide",
    maxPlayers: 4,
    demo: params.get("demo") === "1",
    onStatus: function (s, msg) {
      statusEl.textContent = msg;
      statusEl.classList.toggle("hidden", s === "ready");
      statusEl.classList.toggle("error", s === "error");
    }
  });

  var lobbyMenu = global.HoverButtons.create({
    buttons: [
      { id: "exit", label: "Sair", icon: "home", color: "#FF5A5F" },
      { id: "play", label: "Jogar", icon: "play", color: "#2BC48A" },
      { id: "camera", label: "Câmara", icon: "camera", color: "#1FB5FF" }
    ],
    onSelect: onMenu,
    onProgress: function (p) { Audio.hoverTick(p); }
  });
  var resultsMenu = global.HoverButtons.create({
    buttons: [
      { id: "menu", label: "Menu", icon: "home", color: "#7C5CFF" },
      { id: "again", label: "Outra vez", icon: "again", color: "#2BC48A" }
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
    } else if (id === "menu") {
      setState("lobby");
    } else if (id === "exit") {
      global.location.href = "../../../index.html";
    }
  }

  /** Writes the current camera name into the camera button label. */
  function updateCameraLabel() {
    lobbyMenu.get("camera").label = CAMERA_LABELS[tracker.cameraMode] || "Câmara";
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
      bubbles = []; particles = []; floaters = [];
      scores = [0, 0, 0, 0];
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

  /** Positions the lobby and results buttons for the current screen size. */
  function layout() {
    var big = 340 * U, small = 230 * U, top = 60 * U, side = 70 * U;
    lobbyMenu.layout([
      { x: side, y: top, w: small, h: small },
      { x: W / 2 - big / 2, y: top + 90 * U, w: big, h: big },
      { x: W - side - small, y: top, w: small, h: small }
    ]);
    resultsMenu.layout([
      { x: side, y: top, w: small, h: small },
      { x: W - side - big, y: top, w: big, h: big }
    ]);
  }

  /**
   * Spawns one bubble below the bottom edge.
   *
   * @param {number} elapsed Time since the round started [ms].
   */
  function spawnBubble(elapsed) {
    var golden = Math.random() < 0.08;
    var r = (golden ? 60 : 50 + Math.random() * 45) * U;
    var speed = (120 + Math.random() * 70 + elapsed / ROUND_MS * 90) * U;
    bubbles.push({
      x: r + Math.random() * (W - 2 * r),
      y: H + r,
      r: r,
      vy: -speed,
      phase: Math.random() * Math.PI * 2,
      color: BUBBLE_COLORS[Math.floor(Math.random() * BUBBLE_COLORS.length)],
      golden: golden
    });
  }

  /**
   * Pops a bubble: score, sound, particles and a floating "+N".
   *
   * @param {Object} b Bubble.
   * @param {Object} player Player who popped it.
   */
  function popBubble(b, player) {
    var pts = b.golden ? 3 : 1;
    scores[player.slot] += pts;
    Audio.pop(noteIdx, b.golden);
    noteIdx = (noteIdx + 1 + Math.floor(Math.random() * 2)) % 8;
    for (var i = 0; i < 10; i++) {
      var a = (i / 10) * Math.PI * 2 + Math.random() * 0.4;
      var sp = (200 + Math.random() * 260) * U;
      particles.push({ x: b.x, y: b.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: b.r * (0.12 + Math.random() * 0.1), color: b.golden ? "#FFC233" : b.color, life: 1 });
    }
    particles.push({ ring: true, x: b.x, y: b.y, r: b.r, color: player.color, life: 1 });
    floaters.push({ x: b.x, y: b.y, text: "+" + pts, color: player.color, life: 1 });
  }

  /**
   * Advances bubbles, collisions and effects.
   *
   * @param {number} dt Frame time [ms].
   * @param {number} elapsed Time since the round started [ms].
   */
  function updatePlay(dt, elapsed) {
    var s = dt / 1000;
    var rate = 1.3 + (elapsed / ROUND_MS) * 1.9 + tracker.players.length * 0.35;
    spawnAcc += rate * s;
    while (spawnAcc >= 1) { spawnAcc -= 1; spawnBubble(elapsed); }

    var limbs = [];
    tracker.players.forEach(function (p) {
      global.BodyTrack.limbPoints(p).forEach(function (l) { limbs.push({ x: l.x, y: l.y, r: l.r, player: p }); });
    });

    for (var i = bubbles.length - 1; i >= 0; i--) {
      var b = bubbles[i];
      b.phase += s * 2;
      b.y += b.vy * s;
      b.x += Math.sin(b.phase) * 30 * U * s;
      var hit = null;
      for (var j = 0; j < limbs.length; j++) {
        var l = limbs[j];
        if (Math.hypot(l.x - b.x, l.y - b.y) < b.r + l.r) { hit = l.player; break; }
      }
      if (hit) { popBubble(b, hit); bubbles.splice(i, 1); }
      else if (b.y < -b.r) { bubbles.splice(i, 1); }
    }
    updateEffects(s);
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
   * Draws a flat bubble (or a golden star bubble).
   *
   * @param {Object} b Bubble.
   */
  function drawBubble(b) {
    ctx.save();
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = b.golden ? "#FFC233" : b.color;
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.lineWidth = Math.max(3, b.r * 0.08);
    ctx.strokeStyle = "#FFFFFF";
    ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.beginPath();
    ctx.arc(b.x - b.r * 0.38, b.y - b.r * 0.38, b.r * 0.18, 0, Math.PI * 2);
    ctx.fill();
    if (b.golden) {
      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath();
      for (var k = 0; k < 10; k++) {
        var rr = k % 2 ? b.r * 0.22 : b.r * 0.52;
        var a = -Math.PI / 2 + k * Math.PI / 5 + b.phase * 0.3;
        ctx.lineTo(b.x + Math.cos(a) * rr, b.y + Math.sin(a) * rr);
      }
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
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

  /** Draws every tracked player as a flat avatar, with a hello ring on join. */
  function drawPlayers() {
    tracker.players.forEach(function (p) {
      global.BodyTrack.drawSkeleton(ctx, p, 0.92);
      var age = lastNow - p.joinedAt;
      if (age < 1200 && p.centre) {
        ctx.save();
        ctx.globalAlpha = 1 - age / 1200;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 10 * U;
        ctx.beginPath();
        ctx.arc(p.centre.x, p.centre.y, p.size * (1 + age / 400), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    });
  }

  /** Draws the lobby: title, players found and how to start. */
  function drawLobby() {
    var titleY = H - 250 * U;
    text("Bubble Pop", W / 2, titleY, 130 * U, "#FF5A5F", "#FFFFFF");
    var n = tracker.players.length;
    var msg = n === 0 ? "Entra na imagem para jogar!" : "Põe a mão no botão verde ▶";
    text(msg, W / 2, titleY + 110 * U, 56 * U, INK, "#FFFFFF");
    var chip = 70 * U, gap = 24 * U;
    var total = 4 * chip + 3 * gap;
    for (var s = 0; s < 4; s++) {
      var cx = W / 2 - total / 2 + s * (chip + gap) + chip / 2;
      var cy = titleY - 130 * U;
      var here = tracker.players.some(function (p) { return p.slot === s; });
      ctx.fillStyle = here ? global.BodyTrack.COLORS[s].hex : "rgba(43,45,66,0.12)";
      ctx.beginPath();
      ctx.arc(cx, cy, chip / 2, 0, Math.PI * 2);
      ctx.fill();
      text(String(s + 1), cx, cy + 2 * U, chip * 0.5, here ? "#FFFFFF" : "rgba(43,45,66,0.35)");
    }
    lobbyMenu.draw(ctx);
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
    var slots = [0, 1, 2, 3].filter(function (s) {
      return scores[s] > 0 || tracker.players.some(function (p) { return p.slot === s; });
    });
    for (var i = 0; i < slots.length; i++) {
      var sx = i < 2 ? 50 * U + i * 230 * U : W - 50 * U - (i - 1) * 230 * U;
      var c = global.BodyTrack.COLORS[slots[i]].hex;
      global.HoverButtons.roundRect(ctx, sx, 40 * U, 200 * U, 110 * U, 30 * U);
      ctx.fillStyle = c;
      ctx.fill();
      text(String(scores[slots[i]]), sx + 100 * U, 97 * U, 78 * U, "#FFFFFF");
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
    text("Rebenta as bolhas com as mãos e os pés!", W / 2, H / 2 + size * 0.75 + 70 * U, 54 * U, INK, "#FFFFFF");
  }

  /** Draws the results: one bar per player, crown on the best, team total. */
  function drawResults() {
    var slots = [0, 1, 2, 3].filter(function (s) { return scores[s] > 0; });
    var best = Math.max.apply(null, scores.concat([1]));
    var total = scores.reduce(function (a, b) { return a + b; }, 0);
    text("Fantástico!", W / 2, 120 * U, 120 * U, "#FF5A5F", "#FFFFFF");
    text("A equipa rebentou " + total + " bolhas", W / 2, 240 * U, 58 * U, INK, "#FFFFFF");
    var barW = 200 * U, gap = 60 * U, base = H - 120 * U, maxH = H * 0.45;
    var totalW = slots.length * barW + (slots.length - 1) * gap;
    for (var i = 0; i < slots.length; i++) {
      var s = slots[i];
      var t = Math.min(1, (lastNow - stateAt) / 900);
      var h = Math.max(30 * U, maxH * scores[s] / best * t);
      var x = W / 2 - totalW / 2 + i * (barW + gap);
      global.HoverButtons.roundRect(ctx, x, base - h, barW, h, 28 * U);
      ctx.fillStyle = global.BodyTrack.COLORS[s].hex;
      ctx.fill();
      text(String(scores[s]), x + barW / 2, base - h + 60 * U, 80 * U, "#FFFFFF");
      if (scores[s] === best && t >= 1) { drawCrown(x + barW / 2, base - h - 60 * U, 90 * U); }
    }
    resultsMenu.draw(ctx);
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
      bubbles.forEach(drawBubble);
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

  /** Tries to start audio; browsers may need a touch first. */
  function unlockAudio() {
    Audio.unlock();
    document.getElementById("sound-hint").classList.toggle("hidden", Audio.isRunning());
  }

  resize();
  updateCameraLabel();
  global.addEventListener("resize", resize);
  global.addEventListener("pointerdown", unlockAudio);
  global.addEventListener("touchend", unlockAudio);
  global.addEventListener("keydown", function (e) {
    if (e.key === "Escape" || e.key === "Backspace" || e.keyCode === 10009) { global.location.href = "../../../index.html"; }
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
