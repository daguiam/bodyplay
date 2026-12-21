/**
 * @file main.js
 * @description Mirror Monsters: a body-controlled kids' game. Each player is
 * drawn as a cartoon monster that copies their pose (body, arms, legs, head),
 * seen by the phone camera. Players touch stars with their hands, shout a
 * "ROAR" with both hands up when asked, and jump to shake the ground.
 *
 * The body is the main interface: players join by stepping into view (each
 * gets a colour and a monster variant), and menus are chosen by holding a hand
 * over a big button; the buttons can also be tapped or clicked.
 *
 * Main components:
 * - Game states: "loading", "lobby", "countdown", "play", "results", "error".
 * - Monster drawing: body, horns, eyes, toothy mouth, arms, legs, six variants.
 * - Stars spawned in the area where hands have been seen; +1 per touch.
 * - ROAR events every 12 s (both hands above the head, +3) and jump shakes.
 * - Lobby, HUD and results screens with `HoverButtons` menus.
 * - Camera choice (front, back, back ultra-wide) saved in `localStorage`.
 */
(function (global) {
  "use strict";

  var Audio = global.BodyPlayAudio;
  var ROUND_MS = 60000;
  var COUNTDOWN_MS = 3000;
  var ROAR_TIMES = [6000, 18000, 30000, 42000, 54000];
  var ROAR_WINDOW_MS = 2000;
  var ROAR_POINTS = 3;
  var JUMP_RISE = 0.35;
  var CAMERA_KEY = "jogostv_bubblepop_camera_v1";
  var MIRROR_KEY = "jogostv_bubblepop_mirror_v1";
  var INK = "#2B2D42";
  var BG = "#FFF4E0";
  var CAMERA_BADGES = { front: "☺", back: "1×", wide: "0.5×" };
  var BODY_SCALE = 0.8;
  var MAX_PLAYERS = 6;
  var MIN_VIS = 0.4;
  var FONT = "'Nunito', 'Arial Rounded MT Bold', 'Helvetica Neue', sans-serif";
  var EYE_COUNT = [2, 1, 3, 2, 1, 2];
  var SPOTS = [
    [],
    [[-0.5, 0.9, 0.16], [0.55, 1.3, 0.12], [0.1, 1.7, 0.14]],
    [],
    [[-0.55, 0.85, 0.15], [0.5, 0.95, 0.18], [-0.3, 1.5, 0.12], [0.45, 1.6, 0.1], [0, 1.15, 0.1]],
    [[0.5, 0.9, 0.17], [-0.45, 1.4, 0.15]],
    [[-0.5, 0.9, 0.12], [0.5, 0.9, 0.12], [0, 1.4, 0.12], [-0.4, 1.8, 0.1]]
  ];

  var canvas = document.getElementById("game-canvas");
  var ctx = canvas.getContext("2d");
  var statusEl = document.getElementById("status-msg");
  var params = new URLSearchParams(global.location.search);

  var W = 0, H = 0, U = 1;
  var state = "loading";
  var stateAt = 0;
  var lastNow = 0;
  var stars = [];
  var starAcc = 0;
  var particles = [];
  var floaters = [];
  var scores = [0, 0, 0, 0, 0, 0];
  var noteIdx = 0;
  var lastCountdown = -1;
  var wakeLock = null;
  var reach = [];
  var reachAt = 0;
  var roarIdx = 0;
  var roarEvent = null;
  var roarUntil = [0, 0, 0, 0, 0, 0];
  var headHist = [[], [], [], [], [], []];
  var jumpCool = [0, 0, 0, 0, 0, 0];
  var shakeUntil = 0;
  var actx = null;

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
      stars = []; particles = []; floaters = [];
      scores = [0, 0, 0, 0, 0, 0];
      lastCountdown = -1;
      starAcc = 0;
      roarIdx = 0;
      roarEvent = null;
      roarUntil = [0, 0, 0, 0, 0, 0];
      headHist = [[], [], [], [], [], []];
      shakeUntil = 0;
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

  /** Creates the sound context for the roar and thump sounds (needs a user gesture to run). */
  function ensureRoarAudio() {
    if (!actx) {
      var AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) { return; }
      try { actx = new AC(); } catch (e) { actx = null; return; }
    }
    if (actx.state === "suspended") {
      var p = actx.resume();
      if (p && p.catch) { p.catch(function () {}); }
    }
  }

  /** Plays a growl: detuned saw and square sweeping down through a low-pass filter, with a tremolo. */
  function roarSound() {
    if (!actx || actx.state !== "running" || Audio.isMuted()) { return; }
    var t = actx.currentTime;
    var out = actx.createGain();
    out.gain.setValueAtTime(0.0001, t);
    out.gain.exponentialRampToValueAtTime(0.4, t + 0.08);
    out.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
    var lp = actx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(900, t);
    lp.frequency.exponentialRampToValueAtTime(260, t + 0.9);
    var trem = actx.createGain();
    trem.gain.value = 0.7;
    var lfo = actx.createOscillator();
    var lfoAmt = actx.createGain();
    lfo.frequency.value = 28;
    lfoAmt.gain.value = 0.3;
    lfo.connect(lfoAmt);
    lfoAmt.connect(trem.gain);
    [["sawtooth", 120, 62], ["square", 87, 48]].forEach(function (o) {
      var osc = actx.createOscillator();
      osc.type = o[0];
      osc.frequency.setValueAtTime(o[1], t);
      osc.frequency.exponentialRampToValueAtTime(o[2], t + 0.9);
      osc.connect(trem);
      osc.start(t);
      osc.stop(t + 0.95);
    });
    trem.connect(lp);
    lp.connect(out);
    out.connect(actx.destination);
    lfo.start(t);
    lfo.stop(t + 0.95);
  }

  /** Plays a low thump for the ground shake. */
  function thumpSound() {
    if (!actx || actx.state !== "running" || Audio.isMuted()) { return; }
    var t = actx.currentTime;
    var g = actx.createGain();
    var osc = actx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(95, t);
    osc.frequency.exponentialRampToValueAtTime(38, t + 0.3);
    g.gain.setValueAtTime(0.5, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    osc.connect(g);
    g.connect(actx.destination);
    osc.start(t);
    osc.stop(t + 0.4);
  }

  /**
   * Records the current hand positions into the reach sample used to place stars.
   *
   * @param {number} now Timestamp [ms].
   */
  function sampleReach(now) {
    if (now - reachAt < 80) { return; }
    reachAt = now;
    tracker.players.forEach(function (p) {
      global.BodyTrack.handPoints(p).forEach(function (h) {
        if (h.x < 0 || h.y < 0 || h.x > W || h.y > H) { return; }
        var pt = { x: h.x, y: h.y };
        if (reach.length < 300) { reach.push(pt); } else { reach[Math.floor(Math.random() * 300)] = pt; }
      });
    });
  }

  /**
   * Picks a spot for a new star: near where hands have been seen (preferring
   * higher ones), else in the upper-middle of the screen; clear of other stars.
   *
   * @returns {{x:number,y:number}} Star centre [px].
   */
  function pickStarSpot() {
    var best = null;
    for (var tries = 0; tries < 8; tries++) {
      var x, y;
      if (reach.length >= 20) {
        var a = reach[Math.floor(Math.random() * reach.length)];
        var b = reach[Math.floor(Math.random() * reach.length)];
        var c = a.y < b.y ? a : b;
        x = c.x + (Math.random() - 0.5) * 140 * U;
        y = c.y + (Math.random() - 0.5) * 140 * U;
      } else {
        x = W * (0.2 + Math.random() * 0.6);
        y = H * (0.2 + Math.random() * 0.35);
      }
      x = Math.min(W - 110 * U, Math.max(110 * U, x));
      y = Math.min(H - 190 * U, Math.max(230 * U, y));
      var gap = W + H;
      stars.forEach(function (s) { gap = Math.min(gap, Math.hypot(s.x - x, s.y - y)); });
      if (!best || gap > best.gap) { best = { x: x, y: y, gap: gap }; }
      if (gap > 260 * U) { break; }
    }
    return best;
  }

  /**
   * Returns the visible landmark `i` of a player or null.
   *
   * @param {Object} p Tracked player.
   * @param {number} i Landmark index.
   * @returns {{x:number,y:number,v:number}|null} Landmark [px].
   */
  function lm(p, i) {
    var k = p.kp[i];
    return k && k.v >= MIN_VIS ? k : null;
  }

  /**
   * Returns true when both wrists are visible and above the nose.
   *
   * @param {Object} p Tracked player.
   * @returns {boolean} Whether both hands are raised above the head.
   */
  function handsUp(p) {
    var nose = lm(p, 0), l = lm(p, 15), r = lm(p, 16);
    if (!nose || !l || !r) { return false; }
    var limit = nose.y - p.size * 0.15;
    return l.y < limit && r.y < limit;
  }

  /**
   * Starts a roar: monster animation, sound, rings and the points.
   *
   * @param {Object} p Player who roared.
   */
  function doRoar(p) {
    roarUntil[p.slot] = lastNow + 1000;
    scores[p.slot] += ROAR_POINTS;
    roarSound();
    var h = global.BodyTrack.headPoint(p) || { x: p.centre.x, y: p.centre.y, r: p.size };
    for (var k = 0; k < 3; k++) {
      particles.push({ ring: true, x: h.x, y: h.y, r: h.r * (0.6 + k * 0.5), color: p.color, life: 1 + k * 0.2 });
    }
    floaters.push({ x: h.x, y: h.y - h.r * 1.4, text: "+" + ROAR_POINTS, color: p.color, life: 1.3 });
  }

  /**
   * Advances ROAR events: opens one at its scheduled time and gives points to
   * players who raise both hands inside the window.
   *
   * @param {number} elapsed Time since the round started [ms].
   */
  function updateRoar(elapsed) {
    if (!roarEvent && roarIdx < ROAR_TIMES.length && elapsed >= ROAR_TIMES[roarIdx]) {
      roarEvent = { start: elapsed, done: {} };
      roarIdx++;
      Audio.countdown(0);
    }
    if (!roarEvent) { return; }
    if (elapsed - roarEvent.start > ROAR_WINDOW_MS) { roarEvent = null; return; }
    tracker.players.forEach(function (p) {
      if (!roarEvent.done[p.slot] && handsUp(p)) {
        roarEvent.done[p.slot] = true;
        doRoar(p);
      }
    });
  }

  /**
   * Detects jumps (head rising quickly by more than 0.35 shoulder widths)
   * and shakes the ground.
   *
   * @param {number} now Timestamp [ms].
   */
  function updateJumps(now) {
    tracker.players.forEach(function (p) {
      var h = lm(p, 0);
      if (!h) { return; }
      var hist = headHist[p.slot];
      hist.push({ t: now, y: h.y });
      while (hist.length && now - hist[0].t > 450) { hist.shift(); }
      var low = -Infinity;
      hist.forEach(function (s) { low = Math.max(low, s.y); });
      if (now > jumpCool[p.slot] && low - h.y > JUMP_RISE * p.size) {
        jumpCool[p.slot] = now + 1500;
        shakeUntil = now + 550;
        thumpSound();
        var fy = H - 14 * U;
        for (var i = 0; i < 12; i++) {
          var dir = i < 6 ? -1 : 1;
          particles.push({ x: h.x + dir * (20 + Math.random() * 60) * U, y: fy, vx: dir * (100 + Math.random() * 300) * U, vy: -(100 + Math.random() * 260) * U, r: (8 + Math.random() * 12) * U, color: "#B89B72", life: 1 });
        }
        stars.forEach(function (s) { s.hop = 1; });
      }
    });
  }

  /**
   * Advances stars, touches and effects.
   *
   * @param {number} dt Frame time [ms].
   * @param {number} elapsed Time since the round started [ms].
   * @param {number} now Timestamp [ms].
   */
  function updatePlay(dt, elapsed, now) {
    var s = dt / 1000;
    var maxStars = Math.min(6, 2 + tracker.players.length);
    starAcc += s;
    if (starAcc > 0.7 && stars.length < maxStars) {
      starAcc = 0;
      var spot = pickStarSpot();
      stars.push({ x: spot.x, y: spot.y, r: 52 * U, age: 0, life: 9, hop: 0, phase: Math.random() * 6 });
    }
    var hands = [];
    tracker.players.forEach(function (p) {
      global.BodyTrack.handPoints(p).forEach(function (h) { hands.push({ x: h.x, y: h.y, r: h.r, player: p }); });
    });
    for (var i = stars.length - 1; i >= 0; i--) {
      var st = stars[i];
      st.age += s;
      st.phase += s * 3;
      st.hop = Math.max(0, st.hop - s * 2.5);
      var hit = null;
      for (var j = 0; j < hands.length; j++) {
        if (Math.hypot(hands[j].x - st.x, hands[j].y - st.y) < st.r + hands[j].r) { hit = hands[j].player; break; }
      }
      if (hit) { collectStar(st, hit); stars.splice(i, 1); }
      else if (st.age > st.life) { stars.splice(i, 1); }
    }
    updateRoar(elapsed);
    updateJumps(now);
    updateEffects(s);
  }

  /**
   * Collects a star: score, sound, particles and a floating "+1".
   *
   * @param {Object} st Star.
   * @param {Object} player Player who touched it.
   */
  function collectStar(st, player) {
    scores[player.slot] += 1;
    Audio.pop(noteIdx, false);
    noteIdx = (noteIdx + 1 + Math.floor(Math.random() * 2)) % 8;
    for (var i = 0; i < 10; i++) {
      var a = (i / 10) * Math.PI * 2 + Math.random() * 0.4;
      var sp = (200 + Math.random() * 260) * U;
      particles.push({ x: st.x, y: st.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: st.r * (0.1 + Math.random() * 0.1), color: "#FFC233", life: 1 });
    }
    particles.push({ ring: true, x: st.x, y: st.y, r: st.r, color: player.color, life: 1 });
    floaters.push({ x: st.x, y: st.y, text: "+1", color: player.color, life: 1 });
  }

  /**
   * Advances particles and floating score texts.
   *
   * @param {number} s Frame time [s].
   */
  function updateEffects(s) {
    particles.forEach(function (p) {
      p.life -= s * (p.ring ? 1.6 : 1.8);
      if (p.ring) { p.r += 360 * U * s; return; }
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
   * Draws bold centred text with an optional outline.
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
   * Returns a darker version of a hex colour.
   *
   * @param {string} hex Colour "#RRGGBB".
   * @param {number} k Brightness factor 0..1 (1 keeps the colour).
   * @returns {string} CSS colour.
   */
  function dark(hex, k) {
    var n = parseInt(hex.slice(1), 16);
    return "rgb(" + Math.round((n >> 16 & 255) * k) + "," + Math.round((n >> 8 & 255) * k) + "," + Math.round((n & 255) * k) + ")";
  }

  /** Fills the current path, then outlines it in white. @param {number} w Outline width [px]. */
  function fillOutline(w) {
    ctx.fill();
    ctx.lineWidth = w;
    ctx.strokeStyle = "#FFFFFF";
    ctx.lineJoin = "round";
    ctx.stroke();
  }

  /**
   * Draws a thick rounded limb through points, white-outlined.
   *
   * @param {Array<{x:number,y:number}>} pts Polyline [px].
   * @param {number} w Limb width [px].
   * @param {string} color Fill colour.
   * @param {number} o Outline thickness [px].
   */
  function drawLimb(pts, w, color, o) {
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    [["#FFFFFF", w + o * 2], [color, w]].forEach(function (c) {
      ctx.strokeStyle = c[0];
      ctx.lineWidth = c[1];
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (var i = 1; i < pts.length; i++) { ctx.lineTo(pts[i].x, pts[i].y); }
      ctx.stroke();
    });
  }

  /**
   * Draws the horns, ears or antennae of a monster variant behind its body.
   *
   * @param {number} x Centre x [px].
   * @param {number} top Top of the body [px].
   * @param {number} size Monster unit (shoulder width) [px].
   * @param {number} slot Variant index 0..5.
   * @param {string} color Body colour.
   */
  function drawHorns(x, top, size, slot, color) {
    var o = size * 0.07, d = dark(color, 0.75), v = slot % 6;
    ctx.lineCap = "round";
    if (v === 0 || v === 4) {
      [-1, 1].forEach(function (sd) {
        ctx.beginPath();
        ctx.moveTo(x + sd * size * 0.15, top + size * 0.25);
        ctx.lineTo(x + sd * size * (v === 0 ? 0.85 : 0.95), top - size * (v === 0 ? 0.55 : 0.5));
        ctx.lineTo(x + sd * size * (v === 0 ? 0.55 : 0.4), top + size * 0.4);
        ctx.closePath();
        ctx.fillStyle = v === 0 ? "#FFF4E0" : d;
        fillOutline(o);
      });
    } else if (v === 1) {
      [-1, 1].forEach(function (sd) {
        ctx.beginPath();
        ctx.arc(x + sd * size * 0.7, top + size * 0.15, size * 0.32, 0, Math.PI * 2);
        ctx.fillStyle = d;
        fillOutline(o);
      });
    } else if (v === 2) {
      [-1, 1].forEach(function (sd) {
        drawLimb([{ x: x + sd * size * 0.35, y: top + size * 0.2 }, { x: x + sd * size * 0.6, y: top - size * 0.45 }], size * 0.1, d, o);
        ctx.beginPath();
        ctx.arc(x + sd * size * 0.6, top - size * 0.5, size * 0.2, 0, Math.PI * 2);
        ctx.fillStyle = "#FFC233";
        fillOutline(o);
      });
    } else if (v === 3) {
      ctx.beginPath();
      ctx.moveTo(x - size * 0.28, top + size * 0.3);
      ctx.lineTo(x + size * 0.08, top - size * 0.85);
      ctx.lineTo(x + size * 0.28, top + size * 0.3);
      ctx.closePath();
      ctx.fillStyle = "#FFC233";
      fillOutline(o);
    } else {
      for (var k = -1; k <= 1; k++) {
        ctx.beginPath();
        ctx.moveTo(x + k * size * 0.5 - size * 0.18, top + size * 0.3);
        ctx.lineTo(x + k * size * 0.5, top - size * (k === 0 ? 0.5 : 0.3));
        ctx.lineTo(x + k * size * 0.5 + size * 0.18, top + size * 0.3);
        ctx.closePath();
        ctx.fillStyle = "#FFC233";
        fillOutline(o);
      }
    }
  }

  /**
   * Draws the eyes of a monster; pupils look along `look`.
   *
   * @param {number} x Face centre x [px].
   * @param {number} y Eye line y [px].
   * @param {number} size Monster unit [px].
   * @param {number} slot Variant index 0..5.
   * @param {{x:number,y:number}|null} look Point to look at [px], or null for straight ahead.
   * @param {number} t Time [s].
   * @param {number} roar Roar amount 0..1 (eyes squeeze shut a little).
   */
  function drawEyes(x, y, size, slot, look, t, roar) {
    var n = EYE_COUNT[slot % 6];
    var r = size * (n === 1 ? 0.42 : n === 2 ? 0.27 : 0.2);
    var gapX = n === 2 ? size * 0.38 : size * 0.44;
    var blink = ((t * 0.7 + slot * 1.3) % 4) < 0.12 ? 0.12 : 1;
    var ry = r * blink * (1 - roar * 0.45);
    for (var i = 0; i < n; i++) {
      var ex = x + (n === 1 ? 0 : (i - (n - 1) / 2) * gapX * (n === 3 ? 1 : 2));
      var ey = y + (n === 3 && i === 1 ? -size * 0.2 : 0);
      var dx = 0, dy = 0;
      if (look) {
        var a = Math.atan2(look.y - ey, look.x - ex);
        var dist = Math.min(1, Math.hypot(look.x - ex, look.y - ey) / (size * 2));
        dx = Math.cos(a) * r * 0.5 * dist;
        dy = Math.sin(a) * r * 0.5 * dist;
      }
      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath();
      ctx.ellipse(ex, ey, r, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = Math.max(2, size * 0.04);
      ctx.strokeStyle = INK;
      ctx.stroke();
      if (blink === 1) {
        ctx.fillStyle = INK;
        ctx.beginPath();
        ctx.arc(ex + dx, ey + dy * (1 - roar * 0.4), r * 0.48, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#FFFFFF";
        ctx.beginPath();
        ctx.arc(ex + dx - r * 0.14, ey + dy - r * 0.16, r * 0.14, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  /**
   * Draws a toothy mouth: a wide smile, or a big open roaring mouth.
   *
   * @param {number} x Mouth centre x [px].
   * @param {number} y Mouth top line y [px].
   * @param {number} size Monster unit [px].
   * @param {number} roar Roar amount 0..1.
   */
  function drawMouth(x, y, size, roar) {
    var w = size * (0.85 + roar * 0.3);
    var depth = size * (0.35 + roar * 0.75);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x - w / 2, y);
    ctx.quadraticCurveTo(x, y + depth * 2, x + w / 2, y);
    ctx.closePath();
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.clip();
    ctx.fillStyle = "#FF5A5F";
    ctx.beginPath();
    ctx.ellipse(x, y + depth * 1.05, w * 0.28, depth * 0.35, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#FFFFFF";
    for (var i = 0; i < 4; i++) {
      var tx = x - w / 2 + (i + 0.5) * w / 4;
      ctx.beginPath();
      ctx.moveTo(tx - w * 0.1, y - 2);
      ctx.lineTo(tx + w * 0.1, y - 2);
      ctx.lineTo(tx, y + size * (0.2 + roar * 0.1));
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    ctx.beginPath();
    ctx.moveTo(x - w / 2, y);
    ctx.quadraticCurveTo(x, y + depth * 2, x + w / 2, y);
    ctx.closePath();
    ctx.lineWidth = Math.max(3, size * 0.06);
    ctx.lineJoin = "round";
    ctx.strokeStyle = INK;
    ctx.stroke();
  }

  /**
   * Returns the position of the star nearest to a point.
   *
   * @param {number} x X [px].
   * @param {number} y Y [px].
   * @returns {{x:number,y:number}|null} Nearest star, or null if none.
   */
  function nearestStar(x, y) {
    var best = null, bd = Infinity;
    stars.forEach(function (s) {
      var d = Math.hypot(s.x - x, s.y - y);
      if (d < bd) { bd = d; best = s; }
    });
    return best;
  }

  /**
   * Draws one player as a monster that copies their pose: legs and feet, a
   * big body with spots, horns, eyes looking at the nearest star, a toothy
   * mouth, and thick arms ending in hand blobs.
   *
   * @param {Object} p Tracked player (`kp`, `size`, `slot`, `color`).
   * @param {number} t Time [s].
   */
  function drawMonster(p, t) {
    var head = global.BodyTrack.headPoint(p);
    if (!head) { return; }
    var size = p.size, slot = p.slot % 6, color = p.color, dk = dark(color, 0.78);
    var o = size * 0.06;
    var roar = Math.max(0, Math.min(1, (roarUntil[p.slot] - lastNow) / 1000));
    var shk = roar > 0 ? Math.sin(t * 70) * size * 0.05 * roar : 0;
    var lsh = lm(p, 11), rsh = lm(p, 12);
    var shX = lsh && rsh ? (lsh.x + rsh.x) / 2 : head.x;
    var shY = lsh && rsh ? (lsh.y + rsh.y) / 2 : head.y + size * 0.9;
    var lhp = lm(p, 23), rhp = lm(p, 24);
    var hipX = lhp && rhp ? (lhp.x + rhp.x) / 2 : shX;
    var hipY = lhp && rhp ? (lhp.y + rhp.y) / 2 : shY + size * 1.7;
    var cx = shX * 0.7 + head.x * 0.3 + shk;
    var top = Math.min(head.y - size * 0.8, shY - size * 0.6);
    var bottom = hipY + size * 0.25;
    var rx = size * (1.05 + roar * 0.12), ry = (bottom - top) / 2, cy = (top + bottom) / 2;

    ctx.save();
    [[23, 25, 27, -1], [24, 26, 28, 1]].forEach(function (L) {
      var hp = lm(p, L[0]) || { x: hipX + L[3] * size * 0.3, y: hipY };
      var kn = lm(p, L[1]), an = lm(p, L[2]);
      var pts = [{ x: hp.x, y: hp.y }];
      var end = an || { x: hp.x, y: hp.y + size * 0.95 };
      var len = Math.hypot(end.x - hp.x, end.y - hp.y) || 1;
      var k = Math.min(1, size * 1.1 / len);
      end = { x: hp.x + (end.x - hp.x) * k, y: hp.y + (end.y - hp.y) * k };
      if (kn && an) { pts.push({ x: hp.x + (kn.x - hp.x) * k, y: hp.y + (kn.y - hp.y) * k }); }
      pts.push(end);
      drawLimb(pts, size * 0.4, dk, o);
      ctx.beginPath();
      ctx.ellipse(end.x + L[3] * size * 0.1, end.y + size * 0.05, size * 0.38, size * 0.2, 0, 0, Math.PI * 2);
      ctx.fillStyle = color;
      fillOutline(o);
    });

    [[11, 13, 15], [12, 14, 16]].forEach(function (A, i) {
      var sh = lm(p, A[0]) || { x: shX + (i ? 1 : -1) * size * 0.5, y: shY };
      var el = lm(p, A[1]), wr = lm(p, A[2]);
      var elb = el || { x: sh.x + (i ? 1 : -1) * size * 0.2, y: sh.y + size * 0.7 };
      var wri = wr || { x: elb.x, y: elb.y + size * 0.7 };
      drawLimb([{ x: sh.x, y: sh.y }, elb, wri], size * 0.36, dk, o);
      ctx.beginPath();
      ctx.arc(wri.x, wri.y, size * 0.3, 0, Math.PI * 2);
      ctx.fillStyle = color;
      fillOutline(o);
      ctx.fillStyle = INK;
      for (var f = -1; f <= 1; f++) {
        ctx.beginPath();
        ctx.arc(wri.x + f * size * 0.1, wri.y + size * 0.02, size * 0.035, 0, Math.PI * 2);
        ctx.fill();
      }
    });
    drawHorns(cx, top, size, slot, color);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = color;
    fillOutline(o);
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx - o, ry - o, 0, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = dk;
    SPOTS[slot].forEach(function (s) {
      ctx.beginPath();
      ctx.arc(cx + s[0] * size, top + s[1] * size + size * 0.4, s[2] * size * 1.6, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.restore();

    var fx = Math.min(cx + size * 0.35, Math.max(cx - size * 0.35, head.x + shk));
    var star = nearestStar(fx, head.y);
    drawEyes(fx, head.y - size * 0.12, size, slot, star, t, roar);
    drawMouth(fx, head.y + size * 0.3, size, roar);

    ctx.restore();
  }

  /**
   * Draws a small monster head (player chips and pictograms).
   *
   * @param {number} x Centre x [px].
   * @param {number} y Centre y [px].
   * @param {number} r Radius [px].
   * @param {number} slot Variant index 0..5.
   * @param {string} color Fill colour (a grey draws a plain blob without face).
   * @param {boolean} face Whether to draw horns, eyes and mouth.
   * @param {number} [roar] Roar amount 0..1.
   */
  function drawMiniMonster(x, y, r, slot, color, face, roar) {
    var size = r / 1.05;
    if (!face) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    drawHorns(x, y - r * 0.9, size, slot, color);
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * 0.92, 0, 0, Math.PI * 2);
    ctx.fillStyle = color;
    fillOutline(Math.max(3, r * 0.07));
    drawEyes(x, y - size * 0.15, size, slot, null, lastNow / 1000, roar || 0);
    drawMouth(x, y + size * 0.3, size, roar || 0);
  }

  /** Draws every tracked player as a monster, with a hello ring on join. */
  function drawPlayers() {
    var t = lastNow / 1000;
    tracker.players.forEach(function (p) {
      drawMonster(p, t);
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
   * Draws a flat yellow star.
   *
   * @param {number} x Centre x [px].
   * @param {number} y Centre y [px].
   * @param {number} r Outer radius [px].
   * @param {number} [rot] Rotation [rad].
   */
  function drawStar(x, y, r, rot) {
    ctx.fillStyle = "#FFC233";
    ctx.beginPath();
    for (var k = 0; k < 10; k++) {
      var rr = k % 2 ? r * 0.45 : r;
      var a = -Math.PI / 2 + k * Math.PI / 5 + (rot || 0);
      ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fill();
    ctx.lineWidth = Math.max(3, r * 0.1);
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#FFFFFF";
    ctx.stroke();
  }

  /** Draws the play stars with a gentle pulse, a hop on ground shake and a blink before they vanish. */
  function drawStars() {
    stars.forEach(function (s) {
      var grow = Math.min(1, s.age * 4);
      var fade = s.life - s.age < 2 && Math.floor(s.age * 6) % 2 === 0 ? 0.45 : 1;
      ctx.globalAlpha = fade;
      drawStar(s.x, s.y - Math.sin(s.hop * Math.PI) * 40 * U, s.r * grow * (1 + Math.sin(s.phase) * 0.06), Math.sin(s.phase * 0.5) * 0.12);
    });
    ctx.globalAlpha = 1;
  }

  /** Draws the floor strip. */
  function drawFloorLine() {
    ctx.fillStyle = "rgba(43,45,66,0.18)";
    for (var x = 0; x < W; x += 60 * U) {
      ctx.fillRect(x, H - 12 * U, 36 * U, 12 * U);
    }
  }

  /** Draws particles, rings and floating score texts. */
  function drawEffects() {
    particles.forEach(function (p) {
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life));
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
      ctx.globalAlpha = Math.max(0, Math.min(1, f.life));
      text(f.text, f.x, f.y, 80 * U, f.color, "#FFFFFF");
    });
    ctx.globalAlpha = 1;
  }

  /**
   * Draws the ROAR call: a big flat roaring mouth with sound waves, raised
   * arrows and a ring that empties while the 2 s window runs.
   *
   * @param {number} frac Fraction of the window left 0..1.
   */
  function drawRoarCall(frac) {
    var x = W / 2, y = H * 0.36, r = 150 * U;
    var t = lastNow / 1000;
    var pulse = 1 + Math.sin(t * 14) * 0.05;
    ctx.fillStyle = "#FF5A5F";
    ctx.beginPath();
    ctx.arc(x, y, r * pulse, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 14 * U;
    ctx.strokeStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.arc(x, y, r * pulse + 18 * U, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
    ctx.stroke();
    ctx.save();
    ctx.translate(x, y + r * 0.05);
    drawMouth(0, -r * 0.3, r * 0.9, 1);
    ctx.restore();
    ctx.lineCap = "round";
    ctx.lineWidth = 12 * U;
    ctx.strokeStyle = "#FFFFFF";
    for (var k = 0; k < 2; k++) {
      var a = 0.35 + k * 0.28;
      [-1, 1].forEach(function (sd) {
        ctx.beginPath();
        ctx.arc(x, y, r + (50 + k * 40) * U + Math.sin(t * 12 - k) * 6 * U, sd < 0 ? Math.PI - a : -a, sd < 0 ? Math.PI + a : a);
        ctx.stroke();
      });
    }
    [-1, 1].forEach(function (sd) {
      var ax = x + sd * (r + 190 * U), ay = y + Math.sin(t * 8) * 14 * U;
      ctx.fillStyle = "#FFC233";
      ctx.beginPath();
      ctx.moveTo(ax, ay - 70 * U);
      ctx.lineTo(ax - 55 * U, ay);
      ctx.lineTo(ax - 22 * U, ay);
      ctx.lineTo(ax - 22 * U, ay + 60 * U);
      ctx.lineTo(ax + 22 * U, ay + 60 * U);
      ctx.lineTo(ax + 22 * U, ay);
      ctx.lineTo(ax + 55 * U, ay);
      ctx.closePath();
      fillOutline(6 * U);
    });
    text("RUGE!", x, y + r + 70 * U, 80 * U, "#FF5A5F", "#FFFFFF");
  }

  /**
   * Draws the lobby with pictures instead of words: monster chips, a
   * "walk in" hint while nobody is seen, and a bouncing hand pointing at the
   * play button once someone is.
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
      drawMiniMonster(cx, cy + (here ? Math.sin(t * 6 + s) * 6 * U : 0), chip / 2, s, here ? global.BodyTrack.COLORS[s].hex : "rgba(43,45,66,0.14)", here);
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
      drawMiniMonster(wx, H / 2 + 90 * U + Math.abs(Math.sin(t * 5)) * -20 * U, 95 * U, 0, "#FFC233", true);
    } else {
      var b = lobbyMenu.get("play");
      drawPointer(b.x - 70 * U + Math.abs(Math.sin(t * 4)) * 30 * U, b.y + b.h / 2);
    }
    lobbyMenu.draw(ctx);
  }

  /**
   * Draws a hand with an arrow pointing right (at a button beside it).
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
   * Draws the "how to play" pictogram: a monster reaching for a star and a
   * roaring monster.
   *
   * @param {number} x Centre x [px].
   * @param {number} y Centre y [px].
   */
  function drawHowTo(x, y) {
    drawMiniMonster(x - 150 * U, y, 55 * U, 0, "#FF5A5F", true);
    drawStar(x - 40 * U, y - 50 * U, 40 * U);
    drawMiniMonster(x + 120 * U, y, 55 * U, 1, "#7C5CFF", true, 1);
    ctx.lineCap = "round";
    ctx.lineWidth = 8 * U;
    ctx.strokeStyle = "#FFC233";
    [-1, 1].forEach(function (sd) {
      ctx.beginPath();
      ctx.arc(x + 120 * U, y, 85 * U, sd < 0 ? Math.PI - 0.4 : -0.4, sd < 0 ? Math.PI + 0.4 : 0.4);
      ctx.stroke();
    });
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
    if (state === "lobby" || state === "countdown" || state === "play") { sampleReach(now); }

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
      updatePlay(dt, elapsed, now);
      var left = shakeUntil - now;
      var amp = left > 0 ? left / 550 * 14 * U : 0;
      ctx.save();
      ctx.translate((Math.random() - 0.5) * 2 * amp, (Math.random() - 0.5) * 2 * amp);
      drawFloorLine();
      if (roarEvent) { drawRoarCall(Math.max(0, 1 - (elapsed - roarEvent.start) / ROAR_WINDOW_MS)); }
      drawStars();
      drawPlayers();
      drawEffects();
      ctx.restore();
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
    ensureRoarAudio();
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
