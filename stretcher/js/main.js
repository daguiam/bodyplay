/**
 * @file main.js
 * @description Team Stretcher: a calm cooperative body game. Two players each
 * hold one end of a stretcher with a sleepy animal on it and carry it, level,
 * to a cosy bed on the other side of the screen. Seen by the phone camera,
 * each player is a head blob with two hand blobs; with a single player both
 * own hands are the two ends.
 *
 * Main components:
 * - Game states: "loading", "lobby", "countdown", "play", "results", "error".
 * - Stretcher: modes "rest", "carried", "returning", "delivered"; grabbing
 *   (hand near each end, 0.6 s), carrying (bar drawn between the two hands),
 *   setting down (hands too far apart or a hand lost for 0.4 s).
 * - Animal: 1D sliding along the tilted bar, soft fall with a cloud, sleeping
 *   again at the start spot, snuggling into the bed on delivery.
 * - Tilt indicator (spirit level) on the bar, team hearts, per-player bars.
 * - Camera background on/off (lobby button, `?bg=0|1`), camera choice and
 *   mirror saved in `localStorage`.
 * - Demo hook (`?demo=N`, `?auto=0|fall`): two simulated hands grab the ends
 *   and carry the bar to the bed, for testing without a camera.
 */
(function (global) {
  "use strict";

  var Audio = global.BodyPlayAudio;
  var ROUND_MS = 120000;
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
  var GRAB_S = 0.6;
  var LOST_S = 0.4;
  var DELIVER_S = 0.5;
  var TILT_SLIDE = 25 * Math.PI / 180;
  var BAR_THICK = 46;
  var TOO_FAR = 3.5;
  var FALL_RESPAWN_S = 1.5;

  var canvas = document.getElementById("game-canvas");
  var ctx = canvas.getContext("2d");
  var statusEl = document.getElementById("status-msg");
  var params = new URLSearchParams(global.location.search);

  var W = 0, H = 0, U = 1;
  var state = "loading";
  var stateAt = 0;
  var lastNow = 0;
  var showCamera = true;
  var scores = [0, 0, 0, 0, 0, 0];
  var team = 0;
  var particles = [];
  var floaters = [];
  var lastCountdown = -1;
  var wakeLock = null;
  var bar = null;
  var animal = null;
  var bedAnimal = null;
  var animalCount = 0;
  var hands = [];
  var demoDrive = (parseInt(params.get("demo"), 10) || 0) > 0 && params.get("auto") !== "0";
  var demoFall = params.get("auto") === "fall";
  var demoHandsOut = null;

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
      particles = []; floaters = [];
      scores = [0, 0, 0, 0, 0, 0];
      team = 0;
      animalCount = 0;
      bedAnimal = null;
      bar = newBar();
      animal = newAnimal();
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
    if (bar && bar.mode === "rest" && !bar.moved) { bar.x = startSpot().x; bar.y = startSpot().y; }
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
   * Returns the start spot where the sleepy animal appears.
   *
   * @returns {{x:number,y:number}} Bar centre at the start [px].
   */
  function startSpot() { return { x: W * 0.2, y: H * 0.68 }; }

  /**
   * Returns the cosy bed zone.
   *
   * @returns {{x:number,y:number,r:number}} Zone centre and radius [px].
   */
  function bedZone() { return { x: W * 0.8, y: H * 0.66, r: 210 * U }; }

  /**
   * Returns the average shoulder width of the players in view.
   *
   * @returns {number} Average player size [px] (a default when nobody is seen).
   */
  function avgSize() {
    var ps = tracker.players;
    if (!ps.length) { return 150 * U; }
    return ps.reduce(function (a, p) { return a + p.size; }, 0) / ps.length;
  }

  /**
   * Returns the resting bar length for the current players.
   *
   * @returns {number} Bar length [px].
   */
  function restLength() { return Math.max(240 * U, Math.min(680 * U, 2.6 * avgSize())); }

  /**
   * Creates the stretcher lying at the start spot.
   *
   * @returns {Object} Bar state.
   */
  function newBar() {
    var sp = startSpot();
    return {
      mode: "rest", x: sp.x, y: sp.y, ang: 0, len: restLength(), moved: false,
      grab: 0, holders: [], deliverT: 0, timer: 0, carriers: [], tiltSmooth: 0
    };
  }

  /**
   * Creates a new sleepy animal (alternating cat and bear) on the bar.
   *
   * @returns {Object} Animal state.
   */
  function newAnimal() {
    var a = { kind: animalCount % 2, mode: "sleep", s: 0, v: 0, x: 0, y: 0, vx: 0, vy: 0, rot: 0, t: 0, landed: false };
    animalCount++;
    return a;
  }

  /**
   * Returns the two bar end points from its centre, angle and length.
   *
   * @returns {Array<{x:number,y:number}>} Left and right end [px].
   */
  function barEnds() {
    var c = Math.cos(bar.ang) * bar.len / 2, s = Math.sin(bar.ang) * bar.len / 2;
    return [{ x: bar.x - c, y: bar.y - s }, { x: bar.x + c, y: bar.y + s }];
  }

  /**
   * Returns the world position of a point in the bar frame.
   *
   * @param {number} u Distance along the bar from its centre [px].
   * @param {number} n Distance along the up normal of the bar [px].
   * @returns {{x:number,y:number}} World point [px].
   */
  function barPoint(u, n) {
    var c = Math.cos(bar.ang), s = Math.sin(bar.ang);
    return { x: bar.x + c * u + s * n, y: bar.y + s * u - c * n };
  }

  /**
   * Builds the list of hand contact points of every player, using the
   * simulated hands in demo mode for the two driven players.
   *
   * @param {number} elapsed Time since the round started [ms].
   * @returns {Array<{x:number,y:number,r:number,player:Object,sim:boolean}>} Hands [px].
   */
  function collectHands(elapsed) {
    var out = [];
    var ps = tracker.players;
    var sim = demoDrive && state === "play" ? demoHandPair(elapsed) : null;
    demoHandsOut = sim;
    ps.forEach(function (p, i) {
      if (sim && (i === 0 || (i === 1 && ps.length > 1))) {
        var mine = ps.length > 1 ? [sim[i]] : sim;
        mine.forEach(function (h) { out.push({ x: h.x, y: h.y, r: p.size * 0.28, player: p, sim: true }); });
        return;
      }
      global.BodyTrack.handPoints(p).forEach(function (l) { out.push({ x: l.x, y: l.y, r: l.r, player: p, sim: false }); });
    });
    return out;
  }

  /**
   * Scripted demo: two hands approach the bar ends, hold, lift, carry the bar
   * with a gentle wobble to the bed, hold there, then go back (18 s cycle).
   *
   * @param {number} elapsed Time since the round started [ms].
   * @returns {Array<{x:number,y:number}>} Two simulated hand points [px].
   */
  function demoHandPair(elapsed) {
    var t = elapsed / 1000;
    var cyc = Math.floor(t / 18), c = t % 18;
    var sp = startSpot(), bz = bedZone();
    var L = restLength();
    var eased = function (a) { a = Math.max(0, Math.min(1, a)); return a * a * (3 - 2 * a); };
    var mx, my, ang = 0.08, k = 1;
    var wob = 0.2 * Math.sin(t * 1.4);
    if (c < 1.8) {
      k = eased(c / 1.5); mx = sp.x; my = sp.y; ang = 0;
    } else if (c < 3.2) {
      k = 1; mx = sp.x; my = sp.y; ang = 0;
    } else if (c < 13) {
      var f = eased((c - 3.2) / 8.6);
      mx = sp.x + (bz.x - sp.x) * f;
      my = sp.y + (bz.y - sp.y) * f - Math.sin(f * Math.PI) * 60 * U;
      ang = wob * (1 - Math.abs(f - 0.5) * 0.4);
      if (demoFall && cyc === 0 && c > 6 && c < 7.6) { ang = 0.95 * Math.sin((c - 6) / 1.6 * Math.PI); }
    } else if (c < 15.2) {
      mx = bz.x; my = bz.y; ang = 0.05;
    } else {
      k = 1 - eased((c - 15.2) / 2.5);
      mx = bz.x; my = bz.y; ang = 0.05;
    }
    var away = { x: 0, y: -280 * U };
    var cx = Math.cos(ang) * L / 2, cy = Math.sin(ang) * L / 2;
    var a = { x: mx - cx, y: my - cy }, b = { x: mx + cx, y: my + cy };
    if (c < 1.8 || c >= 15.2) {
      var kk = c < 1.8 ? k : 1 - k;
      var ra = c < 1.8 ? sp.x - L / 2 : a.x;
      var rb = c < 1.8 ? sp.x + L / 2 : b.x;
      var ay = (c < 1.8 ? sp.y : a.y), by = (c < 1.8 ? sp.y : b.y);
      var fa = { x: ra, y: ay + away.y * (1 - (c < 1.8 ? k : kk)) }, fb = { x: rb, y: by + away.y * (1 - (c < 1.8 ? k : kk)) };
      if (c >= 15.2) {
        fa = { x: a.x + (sp.x - L / 2 - a.x) * (1 - k), y: a.y + (sp.y + away.y - a.y) * (1 - k) };
        fb = { x: b.x + (sp.x + L / 2 - b.x) * (1 - k), y: b.y + (sp.y + away.y - b.y) * (1 - k) };
      }
      return [fa, fb];
    }
    return [a, b];
  }

  /**
   * Finds the best pair of hands, one near each bar end, from different
   * players (any two own hands when a single player is in view).
   *
   * @returns {Array<Object>|null} Two hands [left end, right end] or null.
   */
  function findGrabPair() {
    var ends = barEnds();
    var reach = Math.max(140 * U, 0.65 * avgSize());
    var solo = tracker.players.length < 2;
    var best = null, bestCost = Infinity;
    for (var i = 0; i < hands.length; i++) {
      var da = Math.hypot(hands[i].x - ends[0].x, hands[i].y - ends[0].y);
      if (da > reach) { continue; }
      for (var j = 0; j < hands.length; j++) {
        if (i === j) { continue; }
        if (!solo && hands[i].player.id === hands[j].player.id) { continue; }
        var db = Math.hypot(hands[j].x - ends[1].x, hands[j].y - ends[1].y);
        if (db > reach) { continue; }
        if (da + db < bestCost) { bestCost = da + db; best = [hands[i], hands[j]]; }
      }
    }
    return best;
  }

  /**
   * Returns the end indices (0 left, 1 right) that currently have a hand in reach.
   *
   * @returns {boolean[]} Whether each end has a hand near it.
   */
  function endsTouched() {
    var ends = barEnds();
    var reach = Math.max(140 * U, 0.65 * avgSize());
    return ends.map(function (e) {
      return hands.some(function (h) { return Math.hypot(h.x - e.x, h.y - e.y) < reach; });
    });
  }

  /**
   * Adds a soft cloud of puffs.
   *
   * @param {number} x Centre x [px].
   * @param {number} y Centre y [px].
   */
  function puff(x, y) {
    for (var i = 0; i < 9; i++) {
      var a = Math.PI + (i / 8) * Math.PI + (Math.random() - 0.5) * 0.3;
      var sp = (80 + Math.random() * 120) * U;
      particles.push({ kind: "puff", x: x, y: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp * 0.5, r: (26 + Math.random() * 22) * U, life: 1 });
    }
  }

  /**
   * Adds floating hearts around a point.
   *
   * @param {number} x Centre x [px].
   * @param {number} y Centre y [px].
   * @param {number} n Number of hearts.
   */
  function hearts(x, y, n) {
    var cols = ["#FF5A5F", "#FF6FB5", "#FFC233"];
    for (var i = 0; i < n; i++) {
      particles.push({
        kind: "heart", x: x + (Math.random() - 0.5) * 180 * U, y: y + (Math.random() - 0.5) * 40 * U,
        vx: (Math.random() - 0.5) * 60 * U, vy: -(90 + Math.random() * 110) * U, r: (16 + Math.random() * 16) * U,
        color: cols[i % cols.length], life: 1 + Math.random() * 0.4
      });
    }
  }

  /**
   * Sets the bar down where it is: carriers are released and it levels out.
   */
  function setDown() {
    bar.mode = "rest";
    bar.holders = [];
    bar.grab = 0;
    bar.deliverT = 0;
    bar.moved = true;
    animal.v = 0;
    Audio.hoverTick(0.2);
  }

  /** Makes the animal slip off the bar softly: the bar returns to the start, the animal wakes up grumpy. */
  function dropAnimal() {
    var p = barPoint(animal.s, BAR_THICK * U / 2 + 30 * U);
    animal.mode = "fall";
    animal.x = p.x; animal.y = p.y;
    animal.vx = Math.cos(bar.ang) * animal.v * 0.4;
    animal.vy = -80 * U;
    animal.rot = bar.ang;
    animal.t = 0;
    animal.landed = false;
    animal.ground = Math.min(H - 90 * U, bar.y + 180 * U);
    bar.mode = "returning";
    bar.holders = [];
    bar.timer = 0;
    bar.deliverT = 0;
    Audio.pop(0, false);
  }

  /** Delivers the animal into the bed: points for both carriers, team heart, hearts and chime. */
  function deliver() {
    var bz = bedZone();
    var p = barPoint(animal.s, BAR_THICK * U / 2 + 30 * U);
    bedAnimal = { kind: animal.kind, x0: p.x, y0: p.y, rot0: bar.ang, t: 0 };
    team++;
    bar.carriers.forEach(function (slot) { scores[slot]++; });
    bar.mode = "delivered";
    bar.timer = 0;
    bar.holders = [];
    bar.deliverT = 0;
    animal.mode = "gone";
    Audio.pop(4, true);
    global.setTimeout(function () { Audio.pop(7, true); }, 160);
    hearts(bz.x, bz.y - 60 * U, 14);
    floaters.push({ x: bz.x, y: bz.y - 150 * U, text: "+1", color: "#FF5A5F", life: 1.2 });
  }

  /**
   * Advances the stretcher, the animal and the effects.
   *
   * @param {number} dt Frame time [ms].
   * @param {number} elapsed Time since the round started [ms].
   */
  function updatePlay(dt, elapsed) {
    var s = dt / 1000;
    hands = collectHands(elapsed);
    var ease = 1 - Math.exp(-6 * s);
    var sp = startSpot();

    if (bar.mode === "rest") {
      bar.ang -= bar.ang * ease;
      bar.len += (restLength() - bar.len) * ease;
      bar.x = Math.max(bar.len / 2 + 20 * U, Math.min(W - bar.len / 2 - 20 * U, bar.x));
      bar.y = Math.max(160 * U, Math.min(H - 150 * U, bar.y));
      if (animal.mode === "sleep") {
        animal.s -= animal.s * ease;
        animal.v = 0;
        var pair = findGrabPair();
        if (pair) {
          bar.grab += s;
          if (bar.grab >= GRAB_S) { startCarry(pair); }
        } else {
          bar.grab = Math.max(0, bar.grab - 2 * s);
        }
        checkDelivery(s, false);
      }
    } else if (bar.mode === "carried") {
      updateCarry(s);
    } else if (bar.mode === "returning") {
      bar.timer += s;
      bar.x += (sp.x - bar.x) * ease * 0.6;
      bar.y += (sp.y - bar.y) * ease * 0.6;
      bar.ang -= bar.ang * ease;
      bar.len += (restLength() - bar.len) * ease;
      if (bar.timer >= FALL_RESPAWN_S) {
        bar.mode = "rest";
        bar.moved = false;
        bar.x = sp.x; bar.y = sp.y; bar.ang = 0;
        var keepKind = animal.kind;
        animal = newAnimal();
        animal.kind = keepKind;
        animalCount--;
      }
    } else if (bar.mode === "delivered") {
      bar.timer += s;
      bar.x += (sp.x - bar.x) * ease * 0.5;
      bar.y += (sp.y - bar.y) * ease * 0.5;
      bar.ang -= bar.ang * ease;
      bar.len += (restLength() - bar.len) * ease;
      if (bar.timer >= 1.8) {
        bar.mode = "rest";
        bar.moved = false;
        bar.x = sp.x; bar.y = sp.y; bar.ang = 0;
        animal = newAnimal();
      }
    }

    if (animal.mode === "fall") {
      animal.t += s;
      animal.vy += 1500 * U * s;
      animal.x += animal.vx * s;
      animal.y += animal.vy * s;
      animal.rot += (0 - animal.rot) * ease * 0.5;
      if (animal.y >= animal.ground) {
        animal.y = animal.ground;
        if (!animal.landed) { animal.landed = true; puff(animal.x, animal.y); }
        animal.vy = 0; animal.vx *= 0.9;
      }
    }
    if (bedAnimal) { bedAnimal.t += s; }
    updateEffects(s);
  }

  /**
   * Starts carrying: binds the two hands as holders and lifts the bar.
   *
   * @param {Array<Object>} pair Two hands [left end, right end].
   */
  function startCarry(pair) {
    bar.mode = "carried";
    bar.holders = pair.map(function (h) { return { pid: h.player.id, slot: h.player.slot, x: h.x, y: h.y, lost: 0 }; });
    bar.carriers = [];
    pair.forEach(function (h) { if (bar.carriers.indexOf(h.player.slot) < 0) { bar.carriers.push(h.player.slot); } });
    bar.grab = 0;
    bar.deliverT = 0;
    bar.moved = true;
    Audio.select();
  }

  /**
   * Updates a carried bar: follows the two holding hands, sets the bar down
   * when they are too far apart or one is lost, slides the animal with the
   * tilt and checks delivery.
   *
   * @param {number} s Frame time [s].
   */
  function updateCarry(s) {
    var taken = [];
    var reach = Math.max(260 * U, 1.8 * avgSize());
    bar.holders.forEach(function (h) {
      var best = null, bd = Infinity;
      hands.forEach(function (x) {
        if (x.player.id !== h.pid || taken.indexOf(x) >= 0) { return; }
        var d = Math.hypot(x.x - h.x, x.y - h.y);
        if (d < bd) { bd = d; best = x; }
      });
      if (best && bd < reach) { h.x = best.x; h.y = best.y; h.lost = 0; taken.push(best); }
      else { h.lost += s; }
    });
    if (bar.holders.some(function (h) { return h.lost > LOST_S; })) { setDown(); return; }
    var a = bar.holders[0], b = bar.holders[1];
    if (b.x < a.x) { var tmp = a; a = b; b = tmp; }
    var dist = Math.hypot(b.x - a.x, b.y - a.y);
    if (dist > Math.max(TOO_FAR * avgSize(), restLength() * 1.3)) { setDown(); return; }
    bar.x = (a.x + b.x) / 2;
    bar.y = (a.y + b.y) / 2;
    bar.len = Math.max(110 * U, dist);
    bar.ang = Math.atan2(b.y - a.y, b.x - a.x);

    var over = Math.abs(bar.ang) > TILT_SLIDE;
    animal.v += 1100 * U * Math.sin(bar.ang) * (over ? 1 : 0.12) * s;
    animal.v *= Math.exp(-(over ? 1.2 : 5) * s);
    animal.s += animal.v * s;
    if (Math.abs(animal.s) > bar.len / 2 - 14 * U) { dropAnimal(); return; }
    checkDelivery(s, true);
  }

  /**
   * Counts how long the bar centre stays in the bed zone and delivers.
   *
   * @param {number} s Frame time [s].
   * @param {boolean} carried Whether the bar is being carried.
   */
  function checkDelivery(s, carried) {
    var bz = bedZone();
    var inside = Math.hypot(bar.x - bz.x, bar.y - bz.y) < bz.r && bar.carriers.length > 0 && bar.moved;
    if (inside) { bar.deliverT += s; } else { bar.deliverT = Math.max(0, bar.deliverT - 2 * s); }
    if (bar.deliverT >= DELIVER_S) { deliver(); }
  }

  /**
   * Advances particles and floating texts.
   *
   * @param {number} s Frame time [s].
   */
  function updateEffects(s) {
    particles.forEach(function (p) {
      p.life -= s * (p.kind === "puff" ? 1.3 : 0.7);
      p.x += p.vx * s; p.y += p.vy * s;
      if (p.kind === "puff") { p.r += 40 * U * s; p.vx *= 0.96; p.vy *= 0.96; }
      else { p.vx += Math.sin(p.life * 6) * 20 * U * s; }
    });
    particles = particles.filter(function (p) { return p.life > 0; });
    floaters.forEach(function (f) { f.life -= s * 0.8; f.y -= 70 * U * s; });
    floaters = floaters.filter(function (f) { return f.life > 0; });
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

  /**
   * Draws a flat heart.
   *
   * @param {number} x Centre x [px].
   * @param {number} y Centre y [px].
   * @param {number} r Half width [px].
   * @param {string} color Fill colour.
   * @param {string} [outline] Outline colour.
   */
  function drawHeart(x, y, r, color, outline) {
    ctx.beginPath();
    ctx.moveTo(x, y + r * 0.9);
    ctx.bezierCurveTo(x - r * 1.3, y + r * 0.1, x - r * 0.9, y - r * 0.9, x, y - r * 0.35);
    ctx.bezierCurveTo(x + r * 0.9, y - r * 0.9, x + r * 1.3, y + r * 0.1, x, y + r * 0.9);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    if (outline) {
      ctx.lineWidth = Math.max(3, r * 0.14);
      ctx.strokeStyle = outline;
      ctx.lineJoin = "round";
      ctx.stroke();
    }
  }

  /**
   * Draws a sleeping or grumpy animal standing on the point (x, y), origin at
   * the bottom centre of its body.
   *
   * @param {number} kind 0 cat, 1 bear.
   * @param {number} x Contact x [px].
   * @param {number} y Contact y [px].
   * @param {number} rot Rotation [rad].
   * @param {number} k Scale factor (1 = 150 px wide at U = 1).
   * @param {boolean} awake Grumpy and eyes open when true, sleeping when false.
   */
  function drawAnimal(kind, x, y, rot, k, awake) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.scale(k, k);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    var body = kind === 0 ? "#FF8A3D" : "#C98A5B";
    var dark = kind === 0 ? "#E0702A" : "#A86F45";
    ctx.strokeStyle = dark;
    ctx.lineWidth = 16;
    ctx.beginPath();
    ctx.moveTo(60, -16);
    ctx.bezierCurveTo(105, -18, 104, -62, 72, -64);
    ctx.stroke();
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.ellipse(10, -38, 72, 38, 0, 0, Math.PI * 2);
    ctx.fill();
    if (kind === 0) {
      ctx.strokeStyle = dark;
      ctx.lineWidth = 7;
      [[10, -72], [32, -70], [52, -62]].forEach(function (p) {
        ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(p[0] + 5, p[1] + 20); ctx.stroke();
      });
    }
    ctx.fillStyle = body;
    if (kind === 0) {
      ctx.beginPath();
      ctx.moveTo(-76, -58); ctx.lineTo(-72, -100); ctx.lineTo(-48, -68);
      ctx.moveTo(-50, -68); ctx.lineTo(-28, -98); ctx.lineTo(-22, -58);
      ctx.fill();
      ctx.fillStyle = "#FF6FB5";
      ctx.beginPath();
      ctx.moveTo(-70, -66); ctx.lineTo(-69, -88); ctx.lineTo(-56, -70);
      ctx.moveTo(-44, -70); ctx.lineTo(-32, -86); ctx.lineTo(-30, -66);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(-70, -70, 14, 0, Math.PI * 2);
      ctx.arc(-26, -72, 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = dark;
      ctx.beginPath();
      ctx.arc(-70, -70, 7, 0, Math.PI * 2);
      ctx.arc(-26, -72, 7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.arc(-48, -40, 34, 0, Math.PI * 2);
    ctx.fill();
    if (kind === 1) {
      ctx.fillStyle = "#F2D9B8";
      ctx.beginPath();
      ctx.ellipse(-48, -28, 17, 13, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = kind === 1 ? INK : "#FF6FB5";
    ctx.beginPath();
    ctx.ellipse(-48, kind === 1 ? -33 : -30, 5, 3.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 4;
    if (awake) {
      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath();
      ctx.arc(-60, -46, 8, 0, Math.PI * 2);
      ctx.arc(-36, -46, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = INK;
      ctx.beginPath();
      ctx.arc(-59, -45, 4, 0, Math.PI * 2);
      ctx.arc(-37, -45, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-70, -60); ctx.lineTo(-52, -54);
      ctx.moveTo(-26, -60); ctx.lineTo(-44, -54);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(-48, -14, 9, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(-60, -46, 7, 0.1 * Math.PI, 0.9 * Math.PI);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(-36, -46, 7, 0.1 * Math.PI, 0.9 * Math.PI);
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * Draws floating "Z" letters above a sleeping animal.
   *
   * @param {number} x Anchor x [px].
   * @param {number} y Anchor y [px].
   */
  function drawZzz(x, y) {
    var t = lastNow / 1000;
    for (var i = 0; i < 3; i++) {
      var ph = ((t * 0.5 + i / 3) % 1);
      ctx.globalAlpha = Math.sin(ph * Math.PI);
      text("Z", x + ph * 50 * U + i * 6 * U, y - ph * 90 * U, (30 + i * 10) * U, "#7C5CFF", "#FFFFFF");
    }
    ctx.globalAlpha = 1;
  }

  /** Draws the start pad and the bed zone (bed, pillow, blanket and delivery ring). */
  function drawScene() {
    var sp = startSpot(), bz = bedZone();
    ctx.fillStyle = "rgba(43,196,138,0.18)";
    ctx.fillRect(0, H - 110 * U, W, 110 * U);
    ctx.fillStyle = "rgba(43,196,138,0.32)";
    ctx.beginPath();
    ctx.ellipse(sp.x, sp.y + 70 * U, restLength() * 0.7, 60 * U, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(124,92,255,0.16)";
    ctx.beginPath();
    ctx.arc(bz.x, bz.y, bz.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.setLineDash([16 * U, 14 * U]);
    ctx.lineWidth = 6 * U;
    ctx.strokeStyle = "rgba(124,92,255,0.5)";
    ctx.beginPath();
    ctx.arc(bz.x, bz.y, bz.r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    var bw = 360 * U, bh = 70 * U, bx = bz.x - bw / 2, by = bz.y + 20 * U;
    ctx.fillStyle = "#A86F45";
    global.HoverButtons.roundRect(ctx, bx - 14 * U, by - 90 * U, 30 * U, bh + 100 * U, 14 * U);
    ctx.fill();
    global.HoverButtons.roundRect(ctx, bx + bw - 16 * U, by - 40 * U, 30 * U, bh + 50 * U, 14 * U);
    ctx.fill();
    global.HoverButtons.roundRect(ctx, bx, by, bw, bh, 22 * U);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
    ctx.lineWidth = 5 * U;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.fillStyle = "#FFFFFF";
    global.HoverButtons.roundRect(ctx, bx + 10 * U, by - 36 * U, 110 * U, 48 * U, 24 * U);
    ctx.fill();
    ctx.stroke();
    if (bedAnimal) {
      var f = Math.min(1, bedAnimal.t / 0.7);
      f = f * f * (3 - 2 * f);
      var ax = bedAnimal.x0 + (bz.x - 20 * U - bedAnimal.x0) * f;
      var ay = bedAnimal.y0 + (by + 6 * U - bedAnimal.y0) * f;
      drawAnimal(bedAnimal.kind, ax, ay, bedAnimal.rot0 * (1 - f), 0.9 * U, false);
      if (bedAnimal.t > 0.7) { drawZzz(ax - 40 * U, ay - 110 * U); }
    }
    ctx.fillStyle = "#FF6FB5";
    global.HoverButtons.roundRect(ctx, bx + 120 * U, by - 14 * U, bw - 110 * U, bh + 10 * U, 22 * U);
    ctx.fill();
    ctx.lineWidth = 5 * U;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,0.5)";
    for (var i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.arc(bx + 170 * U + i * 60 * U, by + 22 * U, 9 * U, 0, Math.PI * 2);
      ctx.fill();
    }
    if (bar && bar.deliverT > 0) {
      ctx.lineWidth = 14 * U;
      ctx.strokeStyle = "#2BC48A";
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.arc(bz.x, bz.y - 40 * U, bz.r + 14 * U, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, bar.deliverT / DELIVER_S));
      ctx.stroke();
    }
  }

  /** Draws the stretcher (fabric, poles, glowing ends), the animal on it and the spirit level. */
  function drawBar() {
    var ends = barEnds();
    var th = BAR_THICK * U;
    var touched = bar.mode === "rest" && animal.mode === "sleep" ? endsTouched() : [false, false];
    ctx.save();
    ctx.translate(bar.x, bar.y);
    ctx.rotate(bar.ang);
    var hl = bar.len / 2;
    ctx.fillStyle = INK;
    global.HoverButtons.roundRect(ctx, -hl - 30 * U, -th / 2 - 5 * U, bar.len + 60 * U, th + 10 * U, th / 2 + 5 * U);
    ctx.fill();
    ctx.fillStyle = "#1FB5FF";
    global.HoverButtons.roundRect(ctx, -hl - 25 * U, -th / 2, bar.len + 50 * U, th, th / 2);
    ctx.fill();
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(-hl + 10 * U, -th * 0.12, bar.len - 20 * U, th * 0.24);
    ctx.restore();

    for (var i = 0; i < 2; i++) {
      var e = ends[i];
      var held = bar.mode === "carried";
      var near = touched[i];
      var pulse = 1 + Math.sin(lastNow / 260 + i) * 0.06;
      var col = "#FFC233";
      if (held && bar.holders[i]) { col = global.BodyTrack.COLORS[bar.holders[i].slot].hex; }
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(e.x + (i ? 18 : -18) * U * Math.cos(bar.ang), e.y + (i ? 18 : -18) * U * Math.sin(bar.ang), (near || held ? 34 : 28) * U * pulse, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 5 * U;
      ctx.strokeStyle = INK;
      ctx.stroke();
      if (bar.mode === "rest" && animal.mode === "sleep") {
        ctx.save();
        ctx.lineWidth = (near ? 10 : 5) * U;
        ctx.strokeStyle = near ? "#2BC48A" : "rgba(255,194,51,0.7)";
        if (!near) { ctx.setLineDash([12 * U, 10 * U]); }
        ctx.beginPath();
        ctx.arc(e.x, e.y, Math.max(140 * U, 0.65 * avgSize()), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
    if (bar.mode === "rest" && animal.mode === "sleep" && bar.grab > 0) {
      var c = barPoint(0, 0);
      ctx.lineWidth = 16 * U;
      ctx.lineCap = "round";
      ctx.strokeStyle = "#2BC48A";
      ctx.beginPath();
      ctx.arc(c.x, c.y - 150 * U, 40 * U, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, bar.grab / GRAB_S));
      ctx.stroke();
    }

    if (animal.mode === "sleep") {
      var p = barPoint(animal.s, th / 2);
      drawAnimal(animal.kind, p.x, p.y, bar.ang, 0.95 * U, false);
      if (bar.mode !== "carried") { drawZzz(p.x - 40 * U, p.y - 110 * U); }
    }
    if (bar.mode === "carried" || bar.mode === "rest") { drawLevel(); }
  }

  /** Draws the spirit-level capsule under the bar: the bubble drifts to the high end and turns orange then red as the tilt grows. */
  function drawLevel() {
    var w = 190 * U, h = 34 * U;
    var tilt = bar.ang;
    ctx.save();
    ctx.translate(bar.x, bar.y);
    ctx.rotate(bar.ang);
    ctx.translate(0, BAR_THICK * U / 2 + 34 * U);
    global.HoverButtons.roundRect(ctx, -w / 2, -h / 2, w, h, h / 2);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
    ctx.lineWidth = 5 * U;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.strokeStyle = "rgba(43,45,66,0.45)";
    ctx.lineWidth = 3 * U;
    [-14 * U, 14 * U].forEach(function (mx) {
      ctx.beginPath(); ctx.moveTo(mx, -h / 2 + 5 * U); ctx.lineTo(mx, h / 2 - 5 * U); ctx.stroke();
    });
    var a = Math.abs(tilt);
    var col = a < 10 * Math.PI / 180 ? "#2BC48A" : (a < TILT_SLIDE ? "#FFC233" : "#FF5A5F");
    var bx = -Math.max(-1, Math.min(1, tilt / TILT_SLIDE)) * (w / 2 - h * 0.7);
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(bx, 0, h * 0.34, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /** Draws the fallen grumpy animal with a puff of cloud. */
  function drawFallenAnimal() {
    if (animal.mode !== "fall") { return; }
    drawAnimal(animal.kind, animal.x, animal.y, animal.rot, 0.95 * U, true);
    if (animal.landed && animal.t < 1.4) {
      text("!", animal.x - 50 * U, animal.y - 130 * U, 60 * U, "#FF5A5F", "#FFFFFF");
    }
  }

  /** Draws pop particles (puffs, hearts) and floating score texts. */
  function drawEffects() {
    particles.forEach(function (p) {
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life));
      if (p.kind === "puff") {
        ctx.fillStyle = "#FFFFFF";
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      } else {
        drawHeart(p.x, p.y, p.r, p.color, "#FFFFFF");
      }
    });
    ctx.globalAlpha = 1;
    floaters.forEach(function (f) {
      ctx.globalAlpha = Math.max(0, Math.min(1, f.life));
      text(f.text, f.x, f.y, 90 * U, f.color, "#FFFFFF");
    });
    ctx.globalAlpha = 1;
  }

  /** Draws every tracked player as a head blob with hand blobs (simulated hands in demo mode) and a hello ring on join. */
  function drawPlayers() {
    tracker.players.forEach(function (p, i) {
      var driven = demoDrive && state === "play" && demoHandsOut && (i === 0 || (i === 1 && tracker.players.length > 1));
      if (driven) {
        var mine = tracker.players.length > 1 ? [demoHandsOut[i]] : demoHandsOut;
        mine.forEach(function (h) {
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(h.x, h.y, p.size * 0.32, 0, Math.PI * 2);
          ctx.fill();
          ctx.lineWidth = 6 * U;
          ctx.strokeStyle = "#FFFFFF";
          ctx.stroke();
        });
      } else {
        global.BodyTrack.drawHandBlobs(ctx, p, 1);
      }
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
   * Draws the pictogram of two blobs holding a bar with a sleeping animal;
   * the second blob is a dashed ghost when a friend is missing.
   *
   * @param {number} x Centre x [px].
   * @param {number} y Centre y [px].
   * @param {number} k Scale factor.
   * @param {boolean} ghost Draw the second blob as an empty outline with a "+".
   * @param {string} [c1] Left blob colour.
   * @param {string} [c2] Right blob colour.
   */
  function drawPair(x, y, k, ghost, c1, c2) {
    var bob = Math.sin(lastNow / 300) * 6 * U * k;
    var half = 120 * U * k, r = 58 * U * k;
    var by = y + 30 * U * k + bob;
    ctx.fillStyle = INK;
    global.HoverButtons.roundRect(ctx, x - half - 10 * U * k, by - 16 * U * k, 2 * half + 20 * U * k, 32 * U * k, 16 * U * k);
    ctx.fill();
    ctx.fillStyle = "#1FB5FF";
    global.HoverButtons.roundRect(ctx, x - half - 4 * U * k, by - 11 * U * k, 2 * half + 8 * U * k, 22 * U * k, 11 * U * k);
    ctx.fill();
    drawAnimal(0, x, by - 12 * U * k, 0, 0.5 * U * k, false);
    drawMiniBlob(x - half - 70 * U * k, y + 40 * U * k, r, c1 || "#FF5A5F", true);
    ctx.fillStyle = c1 || "#FF5A5F";
    ctx.beginPath();
    ctx.arc(x - half, by, 22 * U * k, 0, Math.PI * 2);
    ctx.fill();
    if (ghost) {
      ctx.save();
      ctx.setLineDash([14 * U * k, 10 * U * k]);
      ctx.lineWidth = 6 * U * k;
      ctx.strokeStyle = "rgba(43,45,66,0.5)";
      ctx.beginPath();
      ctx.ellipse(x + half + 70 * U * k, y + 40 * U * k, r, r * 0.92, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x + half, by, 22 * U * k, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      text("+", x + half + 70 * U * k, y + 40 * U * k, 70 * U * k, "rgba(43,45,66,0.55)");
    } else {
      drawMiniBlob(x + half + 70 * U * k, y + 40 * U * k, r, c2 || "#1FB5FF", true);
      ctx.fillStyle = c2 || "#1FB5FF";
      ctx.beginPath();
      ctx.arc(x + half, by, 22 * U * k, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /**
   * Draws the lobby with pictures instead of words: player blob chips, a
   * "walk in" hint while nobody is seen, a "need a friend" picture for one
   * player, and a bouncing hand pointing at the play button.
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
      var c1 = global.BodyTrack.COLORS[tracker.players[0].slot].hex;
      var c2 = n > 1 ? global.BodyTrack.COLORS[tracker.players[1].slot].hex : null;
      drawPair(W / 2, H * 0.68, 1.1, n < 2, c1, c2);
    }
    lobbyMenu.draw(ctx);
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
   * Draws the team hearts at the top and the round timer ring.
   *
   * @param {number} remaining Time left [ms].
   */
  function drawHud(remaining) {
    var hr = 40 * U, cy = 30 * U + hr;
    var shown = Math.min(team, 8);
    var big = team > 8;
    var slots = big ? 1 : Math.max(shown, 1);
    var step = hr * 2.3;
    var total = slots * step + (big ? 130 * U : 0);
    var x0 = W / 2 - total / 2 + step / 2;
    if (team === 0) {
      drawHeart(x0, cy, hr, "rgba(43,45,66,0.14)");
    } else if (big) {
      drawHeart(x0, cy, hr * 1.2, "#FF5A5F", "#FFFFFF");
      text("× " + team, x0 + 110 * U, cy + 3 * U, 80 * U, INK, "#FFFFFF");
    } else {
      for (var i = 0; i < shown; i++) { drawHeart(x0 + i * step, cy, hr, "#FF5A5F", "#FFFFFF"); }
    }
    var r = 52 * U, tx = W - 40 * U - r, ty = 30 * U + r;
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.arc(tx, ty, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = remaining < 10000 ? "#FF5A5F" : "#2BC48A";
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.arc(tx, ty, r * 0.86, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (remaining / ROUND_MS));
    ctx.closePath();
    ctx.fill();
    text(String(Math.ceil(remaining / 1000)), tx, ty + 3 * U, r * 0.8, "#FFFFFF", INK);
    if (tracker.players.length === 1 && bar.mode === "rest" && animal.mode === "sleep") {
      drawPair(W / 2, 250 * U, 0.55, true, global.BodyTrack.COLORS[tracker.players[0].slot].hex);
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
    ctx.arc(W / 2, H / 2 - 60 * U, size * 0.75, 0, Math.PI * 2);
    ctx.fill();
    text(n > 0 ? String(n) : "Já!", W / 2, H / 2 - 52 * U, size * (n > 0 ? 1 : 0.6), "#FFFFFF");
    var np = tracker.players.length;
    drawPair(W / 2, H / 2 + 330 * U, 1, np < 2,
      np > 0 ? global.BodyTrack.COLORS[tracker.players[0].slot].hex : null,
      np > 1 ? global.BodyTrack.COLORS[tracker.players[1].slot].hex : null);
  }

  /** Draws the results: team hearts total, one bar per player, crown on the best. */
  function drawResults() {
    var slots = scores.map(function (v, s) { return s; }).filter(function (s) { return scores[s] > 0; });
    var best = Math.max.apply(null, scores.concat([1]));
    var stars = team >= 8 ? 3 : (team >= 4 ? 2 : (team >= 1 ? 1 : 0));
    for (var st = -1; st <= 1; st++) {
      var idx = st + 1;
      if (idx < stars) { drawStar(W / 2 + st * 130 * U, 110 * U + Math.abs(st) * 25 * U, (st === 0 ? 75 : 55) * U); }
      else {
        ctx.save();
        ctx.globalAlpha = 0.2;
        drawStar(W / 2 + st * 130 * U, 110 * U + Math.abs(st) * 25 * U, (st === 0 ? 75 : 55) * U);
        ctx.restore();
      }
    }
    drawHeart(W / 2 - 110 * U, 260 * U, 62 * U, "#FF5A5F", "#FFFFFF");
    text("× " + team, W / 2 + 60 * U, 264 * U, 110 * U, INK, "#FFFFFF");
    var gap = 40 * U, base = H - 120 * U, maxH = H * 0.38;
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
      drawScene();
      drawBar();
      drawPlayers();
      drawCountdown(elapsed);
      if (elapsed >= COUNTDOWN_MS + 400) { setState("play"); }
    } else if (state === "play") {
      updatePlay(dt, elapsed);
      drawScene();
      drawBar();
      drawFallenAnimal();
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

  bar = newBar();
  animal = newAnimal();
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
