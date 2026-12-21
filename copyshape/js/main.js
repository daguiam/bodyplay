/**
 * @file main.js
 * @description Copy the Shape: a body-controlled kids' game. A big stick-figure
 * pose appears; every player copies it with their arms. Each player is drawn
 * as a full blob body (hand and foot blobs) so arm poses are visible.
 *
 * Players join by stepping into view; menus are chosen by holding a hand blob
 * over a big button (or tapping). Flat, playful visuals on one canvas.
 *
 * Main components:
 * - Game states: "loading", "lobby", "countdown", "play", "results", "error".
 * - `POSES`: preset target poses as upper-arm and forearm angles per side.
 * - `armAngles` / `matchScore`: arm segment angles from landmarks 11-16 and a
 *   0..1 match from the angular error of the 4 segments.
 * - Per-player match rings, hold-to-score logic, 7 s poses, 10 per game.
 * - Lobby and results screens with `HoverButtons` menus; camera and mirror choice.
 */
(function (global) {
  "use strict";

  var Audio = global.BodyPlayAudio;
  var POSE_MS = 7000;
  var POSE_COUNT = 10;
  var GRACE_MS = 700;
  var HOLD_MS = 1000;
  var MATCH_AT = 0.8;
  var FREE_ERR = 10;
  var ERR_SPAN = 50;
  var MISSING_ERR = 90;
  var MIN_VIS = 0.4;
  var COUNTDOWN_MS = 3000;
  var CAMERA_KEY = "jogostv_bubblepop_camera_v1";
  var MIRROR_KEY = "jogostv_bubblepop_mirror_v1";
  var INK = "#2B2D42";
  var BG = "#FFF4E0";
  var CAMERA_BADGES = { front: "☺", back: "1×", wide: "0.5×" };
  var BODY_SCALE = 0.8;
  var MAX_PLAYERS = 6;
  var FONT = "'Nunito', 'Arial Rounded MT Bold', 'Helvetica Neue', sans-serif";

  /**
   * Mirrors a screen angle left-right.
   *
   * @param {number} a Angle [deg], 0 = right, 90 = down, -90 = up.
   * @returns {number} Mirrored angle [deg].
   */
  function mir(a) { return 180 - a; }

  /**
   * Builds a pose from the on-screen left arm and an explicit right arm.
   *
   * @param {number[]} l Left arm [upper, fore] angles [deg].
   * @param {number[]} r Right arm [upper, fore] angles [deg].
   * @returns {{l:number[],r:number[]}} Pose.
   */
  function pose(l, r) { return { l: l, r: r }; }

  /**
   * Builds a left-right symmetric pose from the on-screen left arm.
   *
   * @param {number} u Upper-arm angle [deg].
   * @param {number} f Forearm angle [deg].
   * @returns {{l:number[],r:number[]}} Pose.
   */
  function sym(u, f) { return pose([u, f], [mir(u), mir(f)]); }

  /** Target poses: arm angles [deg] on screen (0 right, 90 down, -90 up); l = left of screen. */
  var POSES = [
    sym(-130, -130),
    sym(180, 180),
    pose([-90, -90], [90, 90]),
    pose([90, 90], [-90, -90]),
    sym(-160, -40),
    sym(105, 105),
    pose([-90, -90], [0, 0]),
    pose([160, 45], [50, -30]),
    pose([-160, -160], [20, 20]),
    sym(140, 140),
    sym(180, -90),
    pose([-90, -90], [20, 20])
  ];

  var canvas = document.getElementById("game-canvas");
  var ctx = canvas.getContext("2d");
  var statusEl = document.getElementById("status-msg");
  var params = new URLSearchParams(global.location.search);

  var W = 0, H = 0, U = 1;
  var state = "loading";
  var stateAt = 0;
  var lastNow = 0;
  var particles = [];
  var floaters = [];
  var scores = [0, 0, 0, 0, 0, 0];
  var played = [false, false, false, false, false, false];
  var order = [];
  var poseIdx = -1;
  var match = [0, 0, 0, 0, 0, 0];
  var hold = [0, 0, 0, 0, 0, 0];
  var got = [false, false, false, false, false, false];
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
      var camOrder = ["front", "back", "wide"];
      var next = camOrder[(camOrder.indexOf(tracker.cameraMode) + 1) % camOrder.length];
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
   * Returns a shuffled list of pose indices for one game.
   *
   * @returns {number[]} `POSE_COUNT` distinct indices into `POSES`.
   */
  function shufflePoses() {
    var idx = POSES.map(function (p, i) { return i; });
    for (var i = idx.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = idx[i]; idx[i] = idx[j]; idx[j] = t;
    }
    return idx.slice(0, POSE_COUNT);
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
      order = shufflePoses();
      poseIdx = -1;
      lastCountdown = -1;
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

  /**
   * Returns the on-screen angle of a limb segment.
   *
   * @param {Array<{x:number,y:number,v:number}>} kp Landmarks [px].
   * @param {number} a Start landmark index.
   * @param {number} b End landmark index.
   * @param {number} size Shoulder width [px], to reject degenerate segments.
   * @returns {number|null} Angle [deg] (0 right, 90 down) or null when not reliably visible.
   */
  function segAngle(kp, a, b, size) {
    var p = kp[a], q = kp[b];
    if (!p || !q || !(p.v >= MIN_VIS) || !(q.v >= MIN_VIS)) { return null; }
    var dx = q.x - p.x, dy = q.y - p.y;
    if (Math.hypot(dx, dy) < size * 0.15) { return null; }
    return Math.atan2(dy, dx) * 180 / Math.PI;
  }

  /**
   * Measures a player's arm angles; the arm whose shoulder is further left on
   * screen is the left one (independent of camera mirroring).
   *
   * @param {Object} player Tracked player.
   * @returns {{l:Array<number|null>,r:Array<number|null>}|null} Upper and forearm angles
   *   [deg] per screen side, or null when the shoulders are not visible.
   */
  function armAngles(player) {
    var kp = player.kp;
    var a = kp[11], b = kp[12];
    if (!a || !b || !(a.v >= MIN_VIS) || !(b.v >= MIN_VIS)) { return null; }
    var leftIsLm11 = a.x <= b.x;
    var size = player.size || Math.abs(a.x - b.x) || 1;
    function arm(s, e, w) { return [segAngle(kp, s, e, size), segAngle(kp, e, w, size)]; }
    var arm11 = arm(11, 13, 15), arm12 = arm(12, 14, 16);
    return leftIsLm11 ? { l: arm11, r: arm12 } : { l: arm12, r: arm11 };
  }

  /**
   * Absolute difference of two angles, wrapped.
   *
   * @param {number} a Angle [deg].
   * @param {number} b Angle [deg].
   * @returns {number} Difference [deg], 0..180.
   */
  function angDiff(a, b) {
    var d = Math.abs(a - b) % 360;
    return d > 180 ? 360 - d : d;
  }

  /**
   * Scores how well a player copies a pose: the mean angular error of the
   * four arm segments (a missing segment counts `MISSING_ERR` degrees) maps
   * to 0..1.
   *
   * @param {Object} player Tracked player.
   * @param {{l:number[],r:number[]}} target Target pose angles [deg].
   * @returns {number} Match 0..1.
   */
  function matchScore(player, target) {
    var m = armAngles(player);
    if (!m) { return 0; }
    var sum = 0;
    ["l", "r"].forEach(function (side) {
      for (var i = 0; i < 2; i++) {
        var v = m[side][i];
        sum += v === null ? MISSING_ERR : angDiff(v, target[side][i]);
      }
    });
    var err = sum / 4;
    return Math.max(0, Math.min(1, 1 - Math.max(0, err - FREE_ERR) / ERR_SPAN));
  }

  /**
   * Draws a pose as a thick outlined stick figure.
   *
   * @param {number} cx Shoulder-line centre x [px].
   * @param {number} cy Shoulder-line centre y [px].
   * @param {number} u Unit length (half shoulder width) [px].
   * @param {{l:number[],r:number[]}} p Pose angles [deg].
   * @param {number} line Stroke width of the figure [px].
   * @param {string} edge Outline colour.
   * @param {string} fill Inner colour.
   */
  function drawPoseFigure(cx, cy, u, p, line, edge, fill) {
    var segs = [];
    function arm(sx, sy, ang) {
      var ex = sx + Math.cos(ang[0] * Math.PI / 180) * u * 1.5;
      var ey = sy + Math.sin(ang[0] * Math.PI / 180) * u * 1.5;
      var wx = ex + Math.cos(ang[1] * Math.PI / 180) * u * 1.5;
      var wy = ey + Math.sin(ang[1] * Math.PI / 180) * u * 1.5;
      segs.push([sx, sy, ex, ey], [ex, ey, wx, wy]);
    }
    arm(cx - u, cy, p.l);
    arm(cx + u, cy, p.r);
    segs.push([cx - u, cy, cx + u, cy], [cx, cy, cx, cy + u * 2.2]);
    segs.push([cx, cy + u * 2.2, cx - u * 0.8, cy + u * 4.4], [cx, cy + u * 2.2, cx + u * 0.8, cy + u * 4.4]);
    var hx = cx, hy = cy - u * 1.15, hr = u * 0.7;
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    [[edge, line], [fill, line * 0.62]].forEach(function (pass) {
      ctx.strokeStyle = pass[0];
      ctx.fillStyle = pass[0];
      ctx.lineWidth = pass[1];
      ctx.beginPath();
      segs.forEach(function (s) { ctx.moveTo(s[0], s[1]); ctx.lineTo(s[2], s[3]); });
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(hx, hy, hr + (pass[1] === line ? line * 0.5 : 0), 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.restore();
  }

  /**
   * Starts a new target pose: clears matching and holding state.
   *
   * @param {number} idx Pose number in the game, 0..POSE_COUNT-1.
   */
  function startPose(idx) {
    poseIdx = idx;
    hold = [0, 0, 0, 0, 0, 0];
    got = [false, false, false, false, false, false];
    match = [0, 0, 0, 0, 0, 0];
    Audio.select();
  }

  /**
   * Gives a player a point for the current pose with effects.
   *
   * @param {Object} p Tracked player.
   */
  function scorePlayer(p) {
    scores[p.slot] += 1;
    got[p.slot] = true;
    Audio.pop(Math.min(7, scores[p.slot]), true);
    var hp = global.BodyTrack.headPoint(p) || { x: W / 2, y: H / 2, r: 60 * U };
    for (var i = 0; i < 12; i++) {
      var a = (i / 12) * Math.PI * 2;
      var sp = (260 + Math.random() * 240) * U;
      particles.push({ x: hp.x, y: hp.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: 10 * U, color: i % 2 ? "#FFC233" : p.color, life: 1 });
    }
    particles.push({ ring: true, x: hp.x, y: hp.y, r: hp.r, color: p.color, life: 1 });
    floaters.push({ x: hp.x, y: hp.y - hp.r * 1.8, star: true, color: p.color, life: 1.3 });
  }

  /**
   * Advances the pose timeline, per-player matching and scoring.
   *
   * @param {number} dt Frame time [ms].
   * @param {number} elapsed Time since the round started [ms].
   */
  function updatePlay(dt, elapsed) {
    var idx = Math.min(POSE_COUNT - 1, Math.floor(elapsed / POSE_MS));
    if (idx !== poseIdx) { startPose(idx); }
    var within = elapsed - idx * POSE_MS;
    var target = POSES[order[idx]];
    tracker.players.forEach(function (p) {
      var s = p.slot;
      played[s] = true;
      var m = matchScore(p, target);
      match[s] += (m - match[s]) * Math.min(1, dt / 120);
      if (got[s] || within < GRACE_MS) { return; }
      if (match[s] >= MATCH_AT) {
        hold[s] += dt;
        if (hold[s] >= HOLD_MS) { scorePlayer(p); }
      } else {
        hold[s] = Math.max(0, hold[s] - dt * 2);
      }
    });
    updateEffects(dt / 1000);
  }

  /**
   * Advances particles and floating stars.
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
    floaters.forEach(function (f) { f.life -= s * 0.9; f.y -= 60 * U * s; });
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

  /** Draws pop particles, rings and floating stars. */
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
    floaters.forEach(function (f) {
      ctx.globalAlpha = Math.max(0, Math.min(1, f.life));
      drawStar(f.x, f.y, 60 * U);
    });
    ctx.globalAlpha = 1;
  }

  /**
   * Draws every player as a full blob body, with a match ring around the head
   * (fills with the match; gold with a white hold arc once matching) and a
   * hello ring on join.
   *
   * @param {boolean} rings Whether to draw the match rings.
   */
  function drawPlayers(rings) {
    tracker.players.forEach(function (p) {
      global.BodyTrack.drawBlob(ctx, p, 1);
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
      if (!rings) { return; }
      var s = p.slot;
      var rr = hp.r * 1.45 + 8 * U;
      var done = got[s];
      var m = done ? 1 : match[s];
      ctx.save();
      ctx.lineCap = "round";
      ctx.lineWidth = 16 * U;
      ctx.strokeStyle = "rgba(255,255,255,0.8)";
      ctx.beginPath();
      ctx.arc(hp.x, hp.y, rr, 0, Math.PI * 2);
      ctx.stroke();
      if (m > 0.01) {
        ctx.strokeStyle = done || m >= MATCH_AT ? "#FFC233" : p.color;
        ctx.beginPath();
        ctx.arc(hp.x, hp.y, rr, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * m);
        ctx.stroke();
      }
      if (!done && hold[s] > 0) {
        ctx.strokeStyle = INK;
        ctx.lineWidth = 6 * U;
        ctx.beginPath();
        ctx.arc(hp.x, hp.y, rr + 16 * U, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, hold[s] / HOLD_MS));
        ctx.stroke();
      }
      ctx.restore();
      if (done) { drawStar(hp.x, hp.y - rr - 34 * U, 30 * U); }
    });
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
   * Draws the lobby with pictures instead of words: player blob chips,
   * a "walk in" hint while nobody is seen, a pose figure and a bouncing hand
   * pointing at the play button.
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
    var wave = Math.sin(t * 3) * 0.5 + 0.5;
    var demo = { l: [-130 + wave * 40, -130 + wave * 40], r: [mir(-130 + wave * 40), mir(-130 + wave * 40)] };
    drawPoseFigure(W / 2, H * 0.62, 38 * U, demo, 26 * U, INK, "#FFFFFF");
    if (n === 0) {
      var wx = W / 2 + Math.sin(t * 1.5) * 160 * U;
      drawMiniBlob(wx, H * 0.86 + Math.abs(Math.sin(t * 5)) * -20 * U, 60 * U, "#FFC233", true);
    } else {
      var b = lobbyMenu.get("play");
      drawPointer(b.x - 70 * U + Math.abs(Math.sin(t * 4)) * 30 * U, b.y + b.h / 2);
    }
    lobbyMenu.draw(ctx);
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

  /**
   * Draws the target pose big and flat, with its icon card and the shrinking
   * timer bar at the top, plus pose progress dots and per-player score chips.
   *
   * @param {number} elapsed Time since the round started [ms].
   */
  function drawPlayHud(elapsed) {
    var within = elapsed - Math.max(0, poseIdx) * POSE_MS;
    var target = POSES[order[Math.max(0, poseIdx)]];
    var pop = Math.min(1, within / 350);
    var scale = 0.6 + 0.4 * (1 - Math.pow(1 - pop, 3));
    var u = 80 * U * scale;
    ctx.save();
    ctx.globalAlpha = 0.55;
    drawPoseFigure(W / 2, H * 0.6, u, target, 56 * U * scale, INK, "#FFFFFF");
    ctx.restore();

    var cw = 200 * U, cx = W / 2 - cw / 2, cyTop = 24 * U;
    global.HoverButtons.roundRect(ctx, cx, cyTop, cw, cw, 36 * U);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
    ctx.lineWidth = 6 * U;
    ctx.strokeStyle = INK;
    ctx.stroke();
    drawPoseFigure(W / 2, cyTop + cw * 0.3, cw * 0.075, target, cw * 0.075, INK, "#FFFFFF");

    var bw = 640 * U, bh = 22 * U, bx = W / 2 - bw / 2, by = cyTop + cw + 14 * U;
    var left = Math.max(0, 1 - within / POSE_MS);
    global.HoverButtons.roundRect(ctx, bx, by, bw, bh, bh / 2);
    ctx.fillStyle = "rgba(43,45,66,0.18)";
    ctx.fill();
    if (left > 0.01) {
      global.HoverButtons.roundRect(ctx, bx, by, bw * left, bh, bh / 2);
      ctx.fillStyle = left < 0.25 ? "#FF5A5F" : "#2BC48A";
      ctx.fill();
    }
    var dot = 12 * U, dgap = 14 * U;
    var dtot = POSE_COUNT * dot * 2 + (POSE_COUNT - 1) * dgap;
    for (var i = 0; i < POSE_COUNT; i++) {
      ctx.fillStyle = i < poseIdx ? INK : (i === poseIdx ? "#FFC233" : "rgba(43,45,66,0.2)");
      ctx.beginPath();
      ctx.arc(W / 2 - dtot / 2 + dot + i * (dot * 2 + dgap), by + bh + 26 * U, dot, 0, Math.PI * 2);
      ctx.fill();
    }

    var slots = activeSlots();
    var pw = 150 * U, ph = 96 * U, step = 170 * U;
    for (var k = 0; k < slots.length; k++) {
      var col = k % 3;
      var sx = k < 3 ? 40 * U + col * step : W - 40 * U - pw - col * step;
      global.HoverButtons.roundRect(ctx, sx, 40 * U, pw, ph, 28 * U);
      ctx.fillStyle = global.BodyTrack.COLORS[slots[k]].hex;
      ctx.fill();
      text(String(scores[slots[k]]), sx + pw / 2, 40 * U + ph / 2 + 3 * U, 64 * U, "#FFFFFF");
    }
  }

  /**
   * Draws the countdown number with the figure to be copied.
   *
   * @param {number} elapsed Time since the countdown started [ms].
   */
  function drawCountdown(elapsed) {
    var n = 3 - Math.floor(elapsed / 1000);
    var frac = (elapsed % 1000) / 1000;
    var size = (260 + 120 * (1 - frac)) * U;
    ctx.fillStyle = ["#2BC48A", "#FFC233", "#1FB5FF", "#FF5A5F"][Math.max(0, n)];
    ctx.beginPath();
    ctx.arc(W / 2, H * 0.4, size * 0.75, 0, Math.PI * 2);
    ctx.fill();
    text(n > 0 ? String(n) : "Já!", W / 2, H * 0.4 + 8 * U, size * (n > 0 ? 1 : 0.6), "#FFFFFF");
    drawPoseFigure(W / 2, H * 0.74, 34 * U, POSES[1], 24 * U, INK, "#FFFFFF");
  }

  /** Draws the results: one bar per player, crown on the best, total stars. */
  function drawResults() {
    var slots = activeSlots();
    var best = Math.max.apply(null, scores.concat([1]));
    var total = scores.reduce(function (a, b) { return a + b; }, 0);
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
      var s = slots[i];
      var h = Math.max(30 * U, maxH * scores[s] / best * t);
      var x = W / 2 - totalW / 2 + i * (barW + gap);
      global.HoverButtons.roundRect(ctx, x, base - h, barW, h, 28 * U);
      ctx.fillStyle = global.BodyTrack.COLORS[s].hex;
      ctx.fill();
      text(String(scores[s]), x + barW / 2, base - h + 50 * U, Math.min(80 * U, barW * 0.45), "#FFFFFF");
      if (scores[s] === best && scores[s] > 0 && t >= 1) { drawCrown(x + barW / 2, base - h - 50 * U, Math.min(90 * U, barW * 0.6)); }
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
      drawPlayers(false);
      drawLobby();
    } else if (state === "countdown") {
      var n = 3 - Math.floor(elapsed / 1000);
      if (n !== lastCountdown) { lastCountdown = n; Audio.countdown(Math.max(0, n)); }
      drawPlayers(false);
      drawCountdown(elapsed);
      if (elapsed >= COUNTDOWN_MS + 400) { setState("play"); }
    } else if (state === "play") {
      updatePlay(dt, elapsed);
      drawPlayHud(elapsed);
      drawPlayers(true);
      drawEffects();
      if (elapsed >= POSE_MS * POSE_COUNT) { setState("results"); }
    } else if (state === "results") {
      resultsMenu.update(allHands(), dt);
      updateEffects(dt / 1000);
      drawPlayers(false);
      drawResults();
    } else {
      drawPlayers(false);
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
