/**
 * @file main.js
 * @description Egg Carry: a calm, careful-holding game for small kids. Each
 * player is a head blob with two hand blobs seen by the phone camera. An egg
 * rests on a nest at one side of the screen; bringing both hands around it for
 * a moment lifts it, and it must be carried slowly, with the hands close, to
 * the nest on the other side where a chick hatches. Moving too fast or
 * pulling the hands apart makes the egg wobble and, after a moment, drop and
 * crack softly.
 *
 * Players join by stepping into view (each gets a colour); menus are chosen by
 * holding a hand blob over a big button, or by tapping it.
 * Flat, playful visuals drawn on one full-screen canvas.
 *
 * Main components:
 * - Game states: "loading", "lobby", "countdown", "play", "results", "error".
 * - Lanes: one egg, start nest and target nest per player (state machine
 *   rest, carry, fall, crack, hatch).
 * - Carry rules: hand distance, smoothed hand-midpoint speed, wobble warning,
 *   drop, delivery hold, speed meter arc.
 * - Camera background on/off (button in the lobby, `?bg=0|1`).
 * - Lobby, HUD and results screens with `HoverButtons` menus.
 * - Camera choice (front, back, back ultra-wide) saved in `localStorage`.
 * - `?demo=N&autotest=1`: a simulated slow carrier for slot 0 (demo mode only).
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
  var CAMERA_BADGES = { front: "☺", back: "1×", wide: "0.5×" };
  var BODY_SCALE = 0.6;
  var MAX_PLAYERS = 6;
  var FONT = "'Nunito', 'Arial Rounded MT Bold', 'Helvetica Neue', sans-serif";
  var GRAB_DIST = 1.6;
  var GRAB_NEAR = 1.4;
  var GRAB_MS = 600;
  var SEPARATE_DIST = 2.2;
  var SPEED_LIMIT = 1.6;
  var SPEED_TAU = 0.25;
  var DROP_OVER_S = 0.35;
  var DELIVER_MS = 500;
  var RESPAWN_S = 1.5;
  var HATCH_S = 1.3;
  var NEST_R = 50;
  var DELIVER_R = 64;
  var EGG_RX = 27;
  var EGG_RY = 35;

  var canvas = document.getElementById("game-canvas");
  var ctx = canvas.getContext("2d");
  var statusEl = document.getElementById("status-msg");
  var params = new URLSearchParams(global.location.search);

  var W = 0, H = 0, U = 1;
  var state = "loading";
  var stateAt = 0;
  var lastNow = 0;
  var showCamera = true;
  var lanes = {};
  var particles = [];
  var floaters = [];
  var scores = [0, 0, 0, 0, 0, 0];
  var lastCountdown = -1;
  var wakeLock = null;
  var sadCtx = null;
  var autotest = params.get("autotest") === "1" && (parseInt(params.get("demo"), 10) || 0) > 0;
  var sim = null;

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

  /**
   * Enters a game state and resets what that state needs.
   *
   * @param {string} next State name.
   */
  function setState(next) {
    state = next;
    stateAt = lastNow;
    if (next === "countdown") {
      lanes = {}; particles = []; floaters = [];
      scores = [0, 0, 0, 0, 0, 0];
      lastCountdown = -1;
      sim = null;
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

  /**
   * Plays a soft descending "oh no" tone on a private audio context.
   * Silent when sound is muted or unavailable.
   */
  function sadSound() {
    if (Audio.isMuted() || !Audio.isRunning()) { return; }
    try {
      var AC = global.AudioContext || global.webkitAudioContext;
      if (!sadCtx) { sadCtx = new AC(); }
      if (sadCtx.state === "suspended") { sadCtx.resume(); }
      var t = sadCtx.currentTime;
      var o = sadCtx.createOscillator();
      var g = sadCtx.createGain();
      o.type = "sine";
      o.frequency.setValueAtTime(392, t);
      o.frequency.exponentialRampToValueAtTime(220, t + 0.4);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.14, t + 0.04);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      o.connect(g);
      g.connect(sadCtx.destination);
      o.start(t);
      o.stop(t + 0.55);
    } catch (e) { /* audio unavailable */ }
  }

  /**
   * Returns the y of lane `slot` (nest height) [px].
   *
   * @param {number} slot Player colour slot 0..5.
   * @returns {number} Lane centre y [px].
   */
  function laneY(slot) {
    return H * 0.26 + slot * H * 0.12;
  }

  /**
   * Picks a target nest on the side opposite `startX`, at a slightly random height.
   *
   * @param {Object} lane Lane to update (sets tx, ty).
   */
  function pickTarget(lane) {
    var left = lane.sx > W / 2;
    lane.tx = left ? W * 0.09 : W * 0.91;
    lane.ty = laneY(lane.slot) + (Math.random() - 0.5) * 24 * U;
  }

  /**
   * Creates the lane (egg, start nest and target nest) of a newly seen player.
   *
   * @param {Object} p Tracked player.
   * @returns {Object} The lane.
   */
  function makeLane(p) {
    var lane = {
      slot: p.slot, color: p.color,
      sx: Math.random() < 0.5 ? W * 0.09 : W * 0.91, sy: laneY(p.slot),
      tx: 0, ty: 0, state: "rest", t: 0, grab: 0, hold: 0,
      mx: 0, my: 0, speed: 0, over: 0, level: 0, tickAt: 0,
      ex: 0, ey: 0, vy: 0, rot: 0, present: true
    };
    pickTarget(lane);
    lanes[p.slot] = lane;
    return lane;
  }

  /**
   * Returns the two hand centres of a player, or null when not both seen.
   *
   * @param {Object} p Tracked player.
   * @returns {{ax:number,ay:number,bx:number,by:number}|null} Hands [px].
   */
  function twoHands(p) {
    var h = global.BodyTrack.handPoints(p);
    if (h.length < 2) { return null; }
    return { ax: h[0].x, ay: h[0].y, bx: h[1].x, by: h[1].y };
  }

  /**
   * Returns the speed meter level 0..1.3 for a carry: 1 is the limit.
   *
   * @param {number} speed Smoothed midpoint speed [px/s].
   * @param {number} sep Hand distance [px].
   * @param {number} size Player size [px].
   * @returns {number} Level [-].
   */
  function meterLevel(speed, sep, size) {
    var sp = speed / (SPEED_LIMIT * size);
    var sepL = Math.max(0, (sep - GRAB_DIST * size) / ((SEPARATE_DIST - GRAB_DIST) * size));
    return Math.min(1.3, Math.max(sp, sepL));
  }

  /**
   * Advances one lane's egg: grabbing, carrying, falling, cracking, hatching.
   *
   * @param {Object} lane Lane.
   * @param {Object|null} p Tracked player of the lane (null if absent).
   * @param {number} s Frame time [s].
   */
  function updateLane(lane, p, s) {
    var floor = H - 12 * U;
    var hands = p ? twoHands(p) : null;
    var size = p ? p.size : 100;
    if (lane.state === "rest") {
      var egx = lane.sx, egy = lane.sy - EGG_RY * U * 0.9;
      lane.ex = egx; lane.ey = egy;
      var ok = false;
      if (hands) {
        var sep0 = Math.hypot(hands.ax - hands.bx, hands.ay - hands.by);
        var mx0 = (hands.ax + hands.bx) / 2, my0 = (hands.ay + hands.by) / 2;
        ok = sep0 < GRAB_DIST * size && Math.hypot(mx0 - egx, my0 - egy) < GRAB_NEAR * size;
      }
      lane.grab = ok ? Math.min(1, lane.grab + s * 1000 / GRAB_MS) : Math.max(0, lane.grab - s * 3);
      if (lane.grab >= 1) {
        lane.state = "carry"; lane.grab = 0; lane.hold = 0; lane.speed = 0; lane.over = 0;
        lane.mx = (hands.ax + hands.bx) / 2; lane.my = (hands.ay + hands.by) / 2;
        Audio.hoverTick(0.9);
        particles.push({ ring: true, x: egx, y: egy, r: EGG_RY * U, color: lane.color, life: 1 });
      }
    } else if (lane.state === "carry") {
      if (!hands) { lane.over += s; }
      else {
        var sep = Math.hypot(hands.ax - hands.bx, hands.ay - hands.by);
        var mx = (hands.ax + hands.bx) / 2, my = (hands.ay + hands.by) / 2;
        var inst = Math.hypot(mx - lane.mx, my - lane.my) / Math.max(0.001, s);
        lane.speed += (inst - lane.speed) * (1 - Math.exp(-s / SPEED_TAU));
        lane.mx = mx; lane.my = my;
        lane.level = meterLevel(lane.speed, sep, size);
        var overNow = lane.speed > SPEED_LIMIT * size || sep > SEPARATE_DIST * size;
        lane.over = overNow ? lane.over + s : Math.max(0, lane.over - s * 0.5);
        lane.ex = mx; lane.ey = my - size * 0.3;
        if (lane.level > 0.7 && lastNow - lane.tickAt > 500) { lane.tickAt = lastNow; Audio.hoverTick(0.15); }
        if (Math.hypot(mx - lane.tx, my - lane.ty) < DELIVER_R * U && lane.over === 0) {
          lane.hold += s * 1000;
          if (lane.hold >= DELIVER_MS) { deliver(lane); }
        } else {
          lane.hold = Math.max(0, lane.hold - s * 2000);
        }
      }
      if (lane.state === "carry" && lane.over > DROP_OVER_S) {
        lane.state = "fall"; lane.vy = 0; lane.rot = 0;
      }
    } else if (lane.state === "fall") {
      lane.vy += 1800 * U * s;
      lane.ey += lane.vy * s;
      lane.rot += s * 3;
      if (lane.ey + EGG_RY * U >= floor) {
        lane.ey = floor - EGG_RY * U * 0.5;
        lane.state = "crack"; lane.t = 0;
        sadSound();
        for (var i = 0; i < 7; i++) {
          var a = Math.PI + (i / 6) * Math.PI;
          particles.push({ x: lane.ex, y: floor - 10 * U, vx: Math.cos(a) * 160 * U, vy: Math.sin(a) * 200 * U, r: 7 * U, color: lane.color, life: 1 });
        }
      }
    } else if (lane.state === "crack") {
      lane.t += s;
      if (lane.t >= RESPAWN_S) { lane.state = "rest"; lane.grab = 0; }
    } else if (lane.state === "hatch") {
      lane.t += s;
      if (lane.t >= HATCH_S) { lane.state = "rest"; lane.grab = 0; }
    }
  }

  /**
   * Delivers the carried egg: score, chick, new start and target nests.
   *
   * @param {Object} lane Lane being delivered.
   */
  function deliver(lane) {
    scores[lane.slot] += 1;
    Audio.pop(4, true);
    Audio.select();
    lane.chickX = lane.tx; lane.chickY = lane.ty;
    particles.push({ ring: true, x: lane.tx, y: lane.ty - 30 * U, r: 40 * U, color: lane.color, life: 1 });
    for (var i = 0; i < 10; i++) {
      var a = -Math.PI / 2 + (Math.random() - 0.5) * 2.4;
      var sp = (150 + Math.random() * 220) * U;
      particles.push({ x: lane.tx, y: lane.ty - 30 * U, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: 8 * U, color: ["#FFC233", "#FF6FB5", "#1FB5FF", "#2BC48A"][i % 4], life: 1 });
    }
    floaters.push({ x: lane.tx, y: lane.ty - 100 * U, text: "+1", color: lane.color, life: 1.3 });
    lane.sx = lane.tx; lane.sy = lane.ty;
    pickTarget(lane);
    lane.state = "hatch"; lane.t = 0; lane.hold = 0;
  }

  /**
   * Moves the simulated carrier of slot 0 (autotest mode only): hands go to
   * the egg, then walk slowly to the target nest.
   *
   * @param {number} s Frame time [s].
   */
  function runSim(s) {
    var p = tracker.players.filter(function (q) { return q.slot === 0; })[0];
    var lane = lanes[0];
    if (!p || !lane) { return; }
    var size = p.size;
    if (!sim) { sim = { x: lane.sx, y: lane.sy - EGG_RY * U * 0.9, hold: 0 }; }
    var gx = sim.x, gy = sim.y;
    if (lane.state === "carry") { gx = lane.tx; gy = lane.ty; }
    else if (lane.state === "rest") { gx = lane.sx; gy = lane.sy - EGG_RY * U * 0.9; }
    var d = Math.hypot(gx - sim.x, gy - sim.y);
    var step = Math.min(d, (lane.state === "carry" ? 0.7 : 2.5) * size * s);
    if (d > 1) { sim.x += (gx - sim.x) / d * step; sim.y += (gy - sim.y) / d * step; }
    var off = size * 0.4;
    var kp = p.kp;
    [[15, 17, 19, 21, -1], [16, 18, 20, 22, 1]].forEach(function (g) {
      for (var i = 0; i < 4; i++) { kp[g[i]].x = sim.x + g[4] * off; kp[g[i]].y = sim.y; kp[g[i]].v = 1; }
    });
  }

  /**
   * Advances all lanes and effects.
   *
   * @param {number} dt Frame time [ms].
   */
  function updatePlay(dt) {
    var s = dt / 1000;
    tracker.players.forEach(function (p) {
      if (!lanes[p.slot]) { makeLane(p); }
      lanes[p.slot].color = p.color;
    });
    if (autotest) { runSim(s); }
    Object.keys(lanes).forEach(function (k) {
      var lane = lanes[k];
      var p = tracker.players.filter(function (q) { return q.slot === lane.slot; })[0] || null;
      lane.present = !!p;
      updateLane(lane, p, s);
    });
    particles.forEach(function (q) {
      q.life -= s * (q.ring ? 2.5 : 1.8);
      if (q.ring) { q.r += 220 * U * s; return; }
      q.x += q.vx * s; q.y += q.vy * s; q.vy += 600 * U * s;
    });
    particles = particles.filter(function (q) { return q.life > 0; });
    floaters.forEach(function (f) { f.life -= s * 1; f.y -= 70 * U * s; });
    floaters = floaters.filter(function (f) { return f.life > 0; });
  }

  /**
   * Draws a flat straw nest with a rim in the player colour.
   *
   * @param {number} x Centre x [px].
   * @param {number} y Centre y [px] (top of the nest bowl).
   * @param {string} color Player colour.
   * @param {boolean} target Whether it is the target nest (dashed pulsing ring).
   */
  function drawNest(x, y, color, target) {
    var r = NEST_R * U;
    ctx.save();
    if (target) {
      ctx.setLineDash([14 * U, 12 * U]);
      ctx.lineWidth = 6 * U;
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, DELIVER_R * U + Math.sin(lastNow / 300) * 4 * U, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.fillStyle = "#B9824A";
    ctx.beginPath();
    ctx.ellipse(x, y + r * 0.25, r, r * 0.5, 0, 0, Math.PI);
    ctx.lineTo(x - r, y + r * 0.25);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "#8B5A2B";
    ctx.lineWidth = 4 * U;
    ctx.lineCap = "round";
    for (var k = -2; k <= 2; k++) {
      ctx.beginPath();
      ctx.moveTo(x + k * r * 0.35, y + r * 0.3);
      ctx.lineTo(x + k * r * 0.5, y + r * 0.62);
      ctx.stroke();
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = 8 * U;
    ctx.beginPath();
    ctx.ellipse(x, y + r * 0.25, r, r * 0.22, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#D9A566";
    ctx.beginPath();
    ctx.ellipse(x, y + r * 0.25, r * 0.9, r * 0.17, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /**
   * Draws a flat egg in a player colour with white speckles.
   *
   * @param {number} x Centre x [px].
   * @param {number} y Centre y [px].
   * @param {number} rot Rotation [rad].
   * @param {string} color Egg colour.
   * @param {number} scale Size factor [-].
   */
  function drawEgg(x, y, rot, color, scale) {
    var rx = EGG_RX * U * scale, ry = EGG_RY * U * scale;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.fillStyle = color;
    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = 5 * U;
    ctx.beginPath();
    ctx.moveTo(0, -ry);
    ctx.bezierCurveTo(rx * 1.05, -ry * 0.6, rx * 1.15, ry * 0.9, 0, ry);
    ctx.bezierCurveTo(-rx * 1.15, ry * 0.9, -rx * 1.05, -ry * 0.6, 0, -ry);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    [[-0.3, -0.2, 0.1], [0.3, 0.15, 0.08], [-0.1, 0.4, 0.07], [0.15, -0.5, 0.06]].forEach(function (d) {
      ctx.beginPath();
      ctx.arc(d[0] * rx * 1.6, d[1] * ry * 1.4, d[2] * ry, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.restore();
  }

  /**
   * Draws a cartoon cracked egg: two tilted shell halves and a zigzag, fading before respawn.
   *
   * @param {number} x Centre x [px].
   * @param {number} y Centre y [px].
   * @param {string} color Egg colour.
   * @param {number} t Time since the crack [s].
   */
  function drawCracked(x, y, color, t) {
    var open = Math.min(1, t * 4);
    var rx = EGG_RX * U, ry = EGG_RY * U;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, (RESPAWN_S - t) * 2));
    ctx.fillStyle = "#FFE08A";
    ctx.beginPath();
    ctx.ellipse(x, y + ry * 0.45, rx * 1.1, ry * 0.25, 0, 0, Math.PI * 2);
    ctx.fill();
    [-1, 1].forEach(function (sd) {
      ctx.save();
      ctx.translate(x + sd * rx * 0.75 * open, y + ry * 0.2);
      ctx.rotate(sd * 0.5 * open);
      ctx.fillStyle = color;
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = 4 * U;
      ctx.beginPath();
      ctx.moveTo(0, -ry * 0.1);
      ctx.lineTo(sd * rx * 0.3, -ry * 0.35);
      ctx.lineTo(sd * rx * 0.5, -ry * 0.15);
      ctx.lineTo(sd * rx * 0.8, -ry * 0.4);
      ctx.bezierCurveTo(sd * rx * 1.1, ry * 0.2, sd * rx * 0.6, ry * 0.55, 0, ry * 0.45);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    });
    ctx.restore();
  }

  /**
   * Draws a happy yellow chick that bobs up from the nest.
   *
   * @param {number} x Centre x [px].
   * @param {number} y Bottom y [px].
   * @param {number} t Time since hatching [s]; negative draws a still, fully visible chick.
   * @param {number} r Body radius [px].
   */
  function drawChick(x, y, t, r) {
    var still = t < 0;
    var pop = still ? 1 : Math.min(1, t * 4);
    var hop = still ? 0 : Math.abs(Math.sin(t * 7)) * 10 * U;
    var cy = y - r * pop - hop;
    ctx.save();
    ctx.globalAlpha = still ? 1 : Math.min(1, Math.max(0, (HATCH_S - t) * 3));
    ctx.fillStyle = "#FFC233";
    ctx.beginPath();
    ctx.arc(x, cy, r * pop, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#FF8A3D";
    ctx.beginPath();
    ctx.moveTo(x + r * 0.55, cy - r * 0.05);
    ctx.lineTo(x + r * 1.05, cy + r * 0.12);
    ctx.lineTo(x + r * 0.55, cy + r * 0.3);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.arc(x + r * 0.28, cy - r * 0.25, r * 0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#FF8A3D";
    ctx.lineWidth = 4 * U;
    ctx.beginPath();
    ctx.moveTo(x - r * 0.1, cy - r * 0.95);
    ctx.lineTo(x - r * 0.05, cy - r * 1.3);
    ctx.moveTo(x + r * 0.1, cy - r * 0.95);
    ctx.lineTo(x + r * 0.25, cy - r * 1.25);
    ctx.stroke();
    ctx.fillStyle = "#FFE08A";
    ctx.beginPath();
    ctx.ellipse(x - r * 0.25, cy + r * 0.2, r * 0.4, r * 0.25, 0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /**
   * Draws the speed meter arc around a carried egg: green, orange, red.
   *
   * @param {Object} lane Lane in carry state.
   */
  function drawMeter(lane) {
    var r = EGG_RY * U * 1.9;
    var a0 = Math.PI * 0.75, span = Math.PI * 1.5;
    var f = Math.min(1, lane.level);
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineWidth = 12 * U;
    ctx.strokeStyle = "rgba(43,45,66,0.15)";
    ctx.beginPath();
    ctx.arc(lane.ex, lane.ey, r, a0, a0 + span);
    ctx.stroke();
    if (f > 0.02) {
      ctx.strokeStyle = f < 0.5 ? "#2BC48A" : (f < 0.8 ? "#FF8A3D" : "#FF5A5F");
      ctx.beginPath();
      ctx.arc(lane.ex, lane.ey, r, a0, a0 + span * f);
      ctx.stroke();
    }
    if (lane.hold > 0) {
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = 6 * U;
      ctx.beginPath();
      ctx.arc(lane.ex, lane.ey, r + 14 * U, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, lane.hold / DELIVER_MS));
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Draws nests, eggs, chicks, meters, hold rings and effects for every lane. */
  function drawLanes() {
    var floor = H - 12 * U;
    ctx.fillStyle = "rgba(43,45,66,0.18)";
    for (var x = 0; x < W; x += 60 * U) { ctx.fillRect(x, floor, 36 * U, 12 * U); }
    Object.keys(lanes).forEach(function (k) {
      var l = lanes[k];
      drawNest(l.sx, l.sy, l.color, false);
      drawNest(l.tx, l.ty, l.color, true);
      if (l.state === "hatch") { drawChick(l.sx, l.sy + 4 * U, l.t, 36 * U); }
    });
    Object.keys(lanes).forEach(function (k) {
      var l = lanes[k];
      if (l.state === "rest") {
        drawEgg(l.ex, l.ey, 0, l.color, 1);
        if (l.grab > 0) {
          ctx.strokeStyle = "#FFFFFF";
          ctx.lineWidth = 8 * U;
          ctx.beginPath();
          ctx.arc(l.ex, l.ey, EGG_RY * U * 1.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * l.grab);
          ctx.stroke();
        } else if (l.present) {
          var bob = Math.sin(lastNow / 250 + l.slot) * 3 * U;
          ctx.strokeStyle = "rgba(43,45,66,0.25)";
          ctx.lineWidth = 4 * U;
          ctx.beginPath();
          ctx.arc(l.ex, l.ey + bob * 0, EGG_RY * U * 1.5 + bob, 0, Math.PI * 2);
          ctx.stroke();
        }
      } else if (l.state === "carry") {
        var wob = Math.max(0, Math.min(1, (l.level - 0.5) / 0.5));
        var ang = Math.sin(lastNow / 55) * wob * 0.5;
        drawEgg(l.ex + Math.sin(lastNow / 40) * wob * 4 * U, l.ey, ang, l.color, 1.1);
        drawMeter(l);
      } else if (l.state === "fall") {
        drawEgg(l.ex, l.ey, l.rot, l.color, 1.1);
      } else if (l.state === "crack") {
        drawCracked(l.ex, l.ey + EGG_RY * U * 0.3, l.color, l.t);
      }
    });
    particles.forEach(function (q) {
      ctx.globalAlpha = Math.max(0, q.life);
      if (q.ring) {
        ctx.strokeStyle = q.color;
        ctx.lineWidth = 8 * U;
        ctx.beginPath();
        ctx.arc(q.x, q.y, q.r, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = q.color;
        ctx.beginPath();
        ctx.arc(q.x, q.y, q.r, 0, Math.PI * 2);
        ctx.fill();
      }
    });
    ctx.globalAlpha = 1;
    floaters.forEach(function (f) {
      ctx.globalAlpha = Math.max(0, Math.min(1, f.life));
      text(f.text, f.x, f.y, 70 * U, f.color, "#FFFFFF");
    });
    ctx.globalAlpha = 1;
  }

  /**
   * Draws the play HUD: per-player chick counts and the calm timer ring.
   *
   * @param {number} remaining Time left [ms].
   */
  function drawHud(remaining) {
    var r = 70 * U, cx = W / 2, cy = 30 * U + r;
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineCap = "round";
    ctx.lineWidth = 16 * U;
    ctx.strokeStyle = "rgba(43,45,66,0.1)";
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.8, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = remaining < 10000 ? "#FF8A3D" : "#1FB5FF";
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.8, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (remaining / ROUND_MS));
    ctx.stroke();
    text(String(Math.ceil(remaining / 1000)), cx, cy + 3 * U, r * 0.7, INK);
    var slots = activeSlots();
    var pw = 150 * U, ph = 96 * U, step = 170 * U;
    for (var i = 0; i < slots.length; i++) {
      var col = i % 3;
      var sx = i < 3 ? 40 * U + col * step : W - 40 * U - pw - col * step;
      var c = global.BodyTrack.COLORS[slots[i]].hex;
      global.HoverButtons.roundRect(ctx, sx, 40 * U, pw, ph, 28 * U);
      ctx.fillStyle = c;
      ctx.fill();
      text(String(scores[slots[i]]), sx + pw * 0.66, 40 * U + ph / 2 + 3 * U, 64 * U, "#FFFFFF");
      drawChick(sx + pw * 0.27, 40 * U + ph * 0.8, -1, 22 * U);
    }
  }

  /**
   * Draws the countdown number and the how-to pictogram.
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
   * Draws the "how to play" pictogram: a blob holding an egg gently with both
   * hands, an arrow to a nest.
   *
   * @param {number} x Centre x [px].
   * @param {number} y Centre y [px].
   */
  function drawHowTo(x, y) {
    drawMiniBlob(x - 120 * U, y + 10 * U, 55 * U, "#FF5A5F", true);
    ctx.fillStyle = "#FF5A5F";
    ctx.beginPath();
    ctx.arc(x - 70 * U, y + 50 * U, 20 * U, 0, Math.PI * 2);
    ctx.arc(x - 30 * U, y + 50 * U, 20 * U, 0, Math.PI * 2);
    ctx.fill();
    drawEgg(x - 50 * U, y + 20 * U, 0, "#FFC233", 1);
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.moveTo(x + 40 * U, y + 30 * U);
    ctx.lineTo(x + 10 * U, y + 10 * U);
    ctx.lineTo(x + 10 * U, y + 50 * U);
    ctx.closePath();
    ctx.fill();
    drawNest(x + 100 * U, y + 10 * U, "#FF5A5F", false);
  }

  /** Draws the results: chicks per player as bars, crown on the best, team total. */
  function drawResults() {
    var slots = scores.map(function (v, s) { return s; }).filter(function (s) { return scores[s] > 0; });
    var best = Math.max.apply(null, scores.concat([1]));
    var total = scores.reduce(function (a, b) { return a + b; }, 0);
    for (var st = -1; st <= 1; st++) {
      drawStar(W / 2 + st * 130 * U, 110 * U + Math.abs(st) * 25 * U, (st === 0 ? 75 : 55) * U);
    }
    drawChick(W / 2 - 110 * U, 285 * U, -1, 40 * U);
    text("× " + total, W / 2 + 30 * U, 248 * U, 76 * U, INK, "#FFFFFF");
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
      drawPlayers();
      drawLanes();
      drawHud(Math.max(0, ROUND_MS - elapsed));
      if (elapsed >= ROUND_MS) { setState("results"); }
    } else if (state === "results") {
      resultsMenu.update(allHands(), dt);
      drawPlayers();
      drawResults();
    } else {
      drawPlayers();
    }
    global.requestAnimationFrame(frame);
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
