/**
 * @file bodytrack.js
 * @description Camera + multi-person body tracking layer shared by the Jogos TV
 * body-controlled games (Bubble Pop and the games that follow it).
 *
 * Opens the front, back or back ultra-wide camera, runs the self-hosted
 * MediaPipe Pose Landmarker (up to 4 people) on every new video frame, keeps a
 * stable player slot and colour per person, smooths the landmarks and maps them
 * to canvas pixels (cover fit, mirrored for the front camera). All inference
 * runs on the device; no frames are stored or sent anywhere.
 *
 * Main components:
 * - `BodyTrack.create(options)`: builds a tracker (`start`, `setCamera`,
 *   `update`, `drawVideo`, `players`, `cameraMode`, `status`).
 * - `BodyTrack.COLORS`: flat player colours, one per slot.
 * - `BodyTrack.LM`: MediaPipe landmark indices by name.
 * - `BodyTrack.limbPoints(player)`: hand, foot and head contact points.
 * - `BodyTrack.drawSkeleton(ctx, player, scale)`: flat-style avatar drawing.
 * - Demo mode (`demo: true`): two synthetic dancers plus the mouse as a hand,
 *   for testing on a computer without a camera.
 */
(function (global) {
  "use strict";

  var SCRIPT_SRC = (document.currentScript && document.currentScript.src) || "";
  var VENDOR_BASE = new URL("../vendor/mediapipe-1.5.0/", SCRIPT_SRC || global.location.href).href;

  /** Flat player colours by slot. */
  var COLORS = [
    { hex: "#FF5A5F", name: "Vermelho" },
    { hex: "#1FB5FF", name: "Azul" },
    { hex: "#FFC233", name: "Amarelo" },
    { hex: "#7C5CFF", name: "Roxo" }
  ];

  /** MediaPipe Pose landmark indices used by the games. */
  var LM = {
    NOSE: 0, L_SHOULDER: 11, R_SHOULDER: 12, L_ELBOW: 13, R_ELBOW: 14,
    L_WRIST: 15, R_WRIST: 16, L_INDEX: 19, R_INDEX: 20,
    L_HIP: 23, R_HIP: 24, L_KNEE: 25, R_KNEE: 26, L_ANKLE: 27, R_ANKLE: 28,
    L_FOOT: 31, R_FOOT: 32
  };

  /** Limb segments drawn by `drawSkeleton`, as landmark index pairs. */
  var BONES = [
    [11, 13], [13, 15], [12, 14], [14, 16],
    [11, 23], [12, 24], [23, 25], [25, 27], [24, 26], [26, 28]
  ];

  var NUM_LANDMARKS = 33;
  var MIN_VISIBILITY = 0.45;
  var SMOOTHING = 0.6;
  var LOST_AFTER_MS = 900;
  var MATCH_DISTANCE = 0.28;

  /**
   * Returns the camera constraints for a camera mode.
   *
   * @param {string} mode "front", "back" or "wide".
   * @param {string|null} deviceId Device id of the ultra-wide camera, if known.
   * @returns {MediaStreamConstraints} getUserMedia constraints.
   */
  function constraintsFor(mode, deviceId) {
    var video = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } };
    if (mode === "wide" && deviceId) {
      video.deviceId = { exact: deviceId };
    } else if (mode === "front") {
      video.facingMode = "user";
    } else {
      video.facingMode = { ideal: "environment" };
    }
    return { audio: false, video: video };
  }

  /**
   * Finds the back ultra-wide camera among the video inputs (iPhone labels
   * contain "Ultra"; labels are only filled once camera permission is granted).
   *
   * @returns {Promise<string|null>} Its device id, or null when there is none.
   */
  function findUltraWide() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) { return Promise.resolve(null); }
    return navigator.mediaDevices.enumerateDevices().then(function (devices) {
      for (var i = 0; i < devices.length; i++) {
        var d = devices[i];
        if (d.kind === "videoinput" && /ultra/i.test(d.label) && !/front|frontal|dianteira/i.test(d.label)) {
          return d.deviceId;
        }
      }
      return null;
    }).catch(function () { return null; });
  }

  /**
   * Returns the mean canvas position of the visible landmarks in `idx`.
   *
   * @param {Array<{x:number,y:number,v:number}>} kp Player landmarks [px].
   * @param {number[]} idx Landmark indices.
   * @returns {{x:number,y:number}|null} Mean point, or null if none visible.
   */
  function meanPoint(kp, idx) {
    var sx = 0, sy = 0, n = 0;
    for (var i = 0; i < idx.length; i++) {
      var p = kp[idx[i]];
      if (p && p.v >= MIN_VISIBILITY) { sx += p.x; sy += p.y; n++; }
    }
    return n ? { x: sx / n, y: sy / n } : null;
  }

  /**
   * Returns the torso centre of a landmark set (shoulders and hips, else nose).
   *
   * @param {Array<{x:number,y:number,v:number}>} kp Landmarks [px].
   * @returns {{x:number,y:number}|null} Centre point [px].
   */
  function torsoCentre(kp) {
    return meanPoint(kp, [11, 12, 23, 24]) || meanPoint(kp, [0]);
  }

  /**
   * Returns the contact points of a player: hands, feet and head, each with
   * the limb kind and a contact radius relative to the shoulder width.
   *
   * @param {Object} player Tracked player.
   * @returns {Array<{x:number,y:number,r:number,kind:string}>} Contact points [px].
   * @example
   *   BodyTrack.limbPoints(player).forEach(function (p) { hitTest(p.x, p.y, p.r); });
   */
  function limbPoints(player) {
    var kp = player.kp;
    var out = [];
    var size = player.size;
    var lh = meanPoint(kp, [15, 17, 19, 21]);
    var rh = meanPoint(kp, [16, 18, 20, 22]);
    var lf = meanPoint(kp, [27, 29, 31]);
    var rf = meanPoint(kp, [28, 30, 32]);
    var hd = meanPoint(kp, [0]);
    if (lh) { out.push({ x: lh.x, y: lh.y, r: size * 0.32, kind: "hand" }); }
    if (rh) { out.push({ x: rh.x, y: rh.y, r: size * 0.32, kind: "hand" }); }
    if (lf) { out.push({ x: lf.x, y: lf.y, r: size * 0.3, kind: "foot" }); }
    if (rf) { out.push({ x: rf.x, y: rf.y, r: size * 0.3, kind: "foot" }); }
    if (hd) { out.push({ x: hd.x, y: hd.y, r: size * 0.45, kind: "head" }); }
    return out;
  }

  /**
   * Returns only the hand contact points of a player.
   *
   * @param {Object} player Tracked player.
   * @returns {Array<{x:number,y:number,r:number,kind:string}>} Hand points [px].
   */
  function handPoints(player) {
    return limbPoints(player).filter(function (p) { return p.kind === "hand"; });
  }

  /**
   * Draws a player as a flat avatar: thick rounded limbs, round head and big
   * hand dots in the player's colour.
   *
   * @param {CanvasRenderingContext2D} ctx Target context (canvas px).
   * @param {Object} player Tracked player.
   * @param {number} alpha Opacity 0..1.
   */
  function drawSkeleton(ctx, player, alpha) {
    var kp = player.kp;
    var size = player.size;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = player.color;
    ctx.lineWidth = Math.max(8, size * 0.16);
    for (var i = 0; i < BONES.length; i++) {
      var a = kp[BONES[i][0]], b = kp[BONES[i][1]];
      if (a.v < MIN_VISIBILITY || b.v < MIN_VISIBILITY) { continue; }
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    var sh = meanPoint(kp, [11, 12]);
    var hp = meanPoint(kp, [23, 24]);
    if (sh && hp) {
      ctx.lineWidth = Math.max(14, size * 0.42);
      ctx.beginPath();
      ctx.moveTo(sh.x, sh.y);
      ctx.lineTo(hp.x, hp.y);
      ctx.stroke();
    }
    var head = meanPoint(kp, [0]);
    if (head) {
      ctx.fillStyle = player.color;
      ctx.beginPath();
      ctx.arc(head.x, head.y, size * 0.38, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath();
      ctx.arc(head.x - size * 0.13, head.y - size * 0.05, size * 0.07, 0, Math.PI * 2);
      ctx.arc(head.x + size * 0.13, head.y - size * 0.05, size * 0.07, 0, Math.PI * 2);
      ctx.fill();
    }
    var hands = handPoints(player);
    for (var h = 0; h < hands.length; h++) {
      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath();
      ctx.arc(hands[h].x, hands[h].y, hands[h].r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = player.color;
      ctx.beginPath();
      ctx.arc(hands[h].x, hands[h].y, hands[h].r * 0.72, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /**
   * Creates a body tracker bound to a canvas.
   *
   * @param {Object} options Tracker options.
   * @param {HTMLCanvasElement} options.canvas Canvas whose CSS size defines the
   *   coordinate space of the landmarks [px].
   * @param {string} [options.camera="back"] "front", "back" or "wide".
   * @param {number} [options.maxPlayers=4] Maximum tracked people (1..4).
   * @param {boolean} [options.demo=false] Synthetic dancers instead of a camera.
   * @param {function(string, string)} [options.onStatus] Called with
   *   (state, message); state is "loading", "ready" or "error".
   * @returns {Object} Tracker.
   * @example
   *   var tracker = BodyTrack.create({ canvas: canvas, camera: "back" });
   *   tracker.start().then(loop);
   *   function loop(now) { tracker.update(now); tracker.drawVideo(ctx, 0.5); requestAnimationFrame(loop); }
   */
  function create(options) {
    var canvas = options.canvas;
    var maxPlayers = Math.max(1, Math.min(4, options.maxPlayers || 4));
    var onStatus = options.onStatus || function () {};
    var video = document.createElement("video");
    video.setAttribute("playsinline", "");
    video.setAttribute("muted", "");
    video.muted = true;
    video.autoplay = true;

    var tracker = {
      players: [],
      cameraMode: options.camera || "back",
      hasUltraWide: false,
      status: "loading",
      demo: !!options.demo,
      video: video,
      start: start,
      setCamera: setCamera,
      update: update,
      drawVideo: drawVideo
    };

    var landmarker = null;
    var stream = null;
    var ultraWideId = null;
    var lastVideoTime = -1;
    var lastTimestamp = 0;
    var nextSlotSeq = 0;
    var mouse = null;

    /**
     * Reports a status change.
     *
     * @param {string} state "loading", "ready" or "error".
     * @param {string} message Human-readable PT message.
     */
    function setStatus(state, message) {
      tracker.status = state;
      onStatus(state, message);
    }

    /**
     * Loads the pose model, trying the GPU delegate first and the CPU second.
     *
     * @returns {Promise<void>} Resolves once the landmarker is ready.
     */
    function loadModel() {
      return import(VENDOR_BASE + "vision_bundle.mjs").then(function (vision) {
        return vision.FilesetResolver.forVisionTasks(VENDOR_BASE + "wasm").then(function (fileset) {
          var opts = function (delegate) {
            return {
              baseOptions: { modelAssetPath: VENDOR_BASE + "models/pose_landmarker_lite.task", delegate: delegate },
              runningMode: "VIDEO",
              numPoses: maxPlayers,
              minPoseDetectionConfidence: 0.5,
              minPosePresenceConfidence: 0.5,
              minTrackingConfidence: 0.5
            };
          };
          return vision.PoseLandmarker.createFromOptions(fileset, opts("GPU")).catch(function () {
            return vision.PoseLandmarker.createFromOptions(fileset, opts("CPU"));
          });
        });
      }).then(function (lm) { landmarker = lm; });
    }

    /**
     * Opens the camera for the current mode, falling back to any camera.
     *
     * @returns {Promise<void>} Resolves when the video is playing.
     */
    function openCamera() {
      if (stream) { stream.getTracks().forEach(function (t) { t.stop(); }); stream = null; }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        return Promise.reject(new Error("no-camera-api"));
      }
      var mode = tracker.cameraMode;
      return navigator.mediaDevices.getUserMedia(constraintsFor(mode, ultraWideId)).catch(function () {
        return navigator.mediaDevices.getUserMedia({ audio: false, video: true });
      }).then(function (s) {
        stream = s;
        video.srcObject = s;
        lastVideoTime = -1;
        return video.play();
      }).then(function () {
        return findUltraWide();
      }).then(function (id) {
        ultraWideId = id;
        tracker.hasUltraWide = !!id;
        if (mode === "wide" && id && !isUsingDevice(id)) { return openCamera(); }
        return undefined;
      });
    }

    /**
     * Returns true when the open stream comes from `deviceId`.
     *
     * @param {string} deviceId Camera device id.
     * @returns {boolean} Whether the stream uses that camera.
     */
    function isUsingDevice(deviceId) {
      if (!stream) { return false; }
      var track = stream.getVideoTracks()[0];
      var settings = track && track.getSettings ? track.getSettings() : {};
      return settings.deviceId === deviceId;
    }

    /**
     * Loads the model and opens the camera (or starts demo mode).
     *
     * @returns {Promise<void>} Resolves when tracking is running.
     */
    function start() {
      if (tracker.demo) {
        canvas.addEventListener("mousemove", function (e) {
          var r = canvas.getBoundingClientRect();
          mouse = { x: e.clientX - r.left, y: e.clientY - r.top };
        });
        canvas.addEventListener("mouseleave", function () { mouse = null; });
        setStatus("ready", "Modo demonstração");
        return Promise.resolve();
      }
      setStatus("loading", "A preparar a câmara…");
      return openCamera().then(function () {
        setStatus("loading", "A carregar o detetor de corpos…");
        return loadModel();
      }).then(function () {
        setStatus("ready", "Pronto");
      }).catch(function (err) {
        var denied = err && (err.name === "NotAllowedError" || err.name === "SecurityError");
        setStatus("error", denied ? "Sem acesso à câmara. Permite a câmara nas definições do Safari." : "Não foi possível iniciar a câmara ou o detetor.");
        throw err;
      });
    }

    /**
     * Switches camera mode ("front", "back", "wide") and reopens the stream.
     *
     * @param {string} mode Camera mode.
     * @returns {Promise<void>} Resolves when the new camera is playing.
     */
    function setCamera(mode) {
      tracker.cameraMode = mode;
      tracker.players = [];
      if (tracker.demo) { return Promise.resolve(); }
      return openCamera().catch(function () {
        setStatus("error", "Não foi possível mudar de câmara.");
      });
    }

    /**
     * Returns the cover-fit mapping from video pixels to canvas CSS pixels.
     *
     * @returns {{sx:number, ox:number, oy:number, vw:number, vh:number, mirror:boolean}|null}
     */
    function videoMapping() {
      var vw = video.videoWidth, vh = video.videoHeight;
      if (!vw || !vh) { return null; }
      var cw = canvas.clientWidth, ch = canvas.clientHeight;
      var s = Math.max(cw / vw, ch / vh);
      return { sx: s, ox: (cw - vw * s) / 2, oy: (ch - vh * s) / 2, vw: vw, vh: vh, mirror: tracker.cameraMode === "front" };
    }

    /**
     * Draws the camera image covering the canvas (mirrored for the front camera).
     *
     * @param {CanvasRenderingContext2D} ctx Context in canvas CSS pixels.
     * @param {number} alpha Opacity 0..1.
     */
    function drawVideo(ctx, alpha) {
      var m = videoMapping();
      if (!m || tracker.demo) { return; }
      ctx.save();
      ctx.globalAlpha = alpha;
      if (m.mirror) {
        ctx.translate(canvas.clientWidth, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(video, m.ox, m.oy, m.vw * m.sx, m.vh * m.sx);
      ctx.restore();
    }

    /**
     * Converts MediaPipe poses (normalised to the video) to canvas landmarks.
     *
     * @param {Array<Array<{x:number,y:number,visibility:number}>>} poses Raw poses.
     * @returns {Array<Array<{x:number,y:number,v:number}>>} Poses in canvas px.
     */
    function toCanvas(poses) {
      var m = videoMapping();
      var cw = canvas.clientWidth;
      var out = [];
      for (var p = 0; p < poses.length; p++) {
        var kp = [];
        for (var i = 0; i < poses[p].length; i++) {
          var l = poses[p][i];
          var x = m.ox + l.x * m.vw * m.sx;
          kp.push({ x: m.mirror ? cw - x : x, y: m.oy + l.y * m.vh * m.sx, v: l.visibility == null ? 1 : l.visibility });
        }
        out.push(kp);
      }
      return out;
    }

    /**
     * Builds two synthetic dancing poses (and a mouse-hand pose) for demo mode.
     *
     * @param {number} now Time [ms].
     * @returns {Array<Array<{x:number,y:number,v:number}>>} Poses in canvas px.
     */
    function demoPoses(now) {
      var cw = canvas.clientWidth, ch = canvas.clientHeight;
      var poses = [];
      var t = now / 1000;
      var count = mouse ? 1 : 2;
      for (var d = 0; d < count; d++) {
        var cx = cw * (0.33 + 0.34 * d) + Math.sin(t * 0.7 + d) * cw * 0.08;
        var s = ch * 0.11;
        var kp = [];
        for (var i = 0; i < NUM_LANDMARKS; i++) { kp.push({ x: cx, y: ch * 0.5, v: 1 }); }
        var set = function (idx, x, y) { kp[idx] = { x: x, y: y, v: 1 }; };
        var top = ch * 0.3;
        set(0, cx, top);
        set(11, cx - s * 0.9, top + s * 1.1); set(12, cx + s * 0.9, top + s * 1.1);
        set(23, cx - s * 0.6, top + s * 3.2); set(24, cx + s * 0.6, top + s * 3.2);
        set(25, cx - s * 0.7, top + s * 4.6); set(26, cx + s * 0.7, top + s * 4.6);
        set(27, cx - s * 0.8, top + s * 6.0); set(28, cx + s * 0.8, top + s * 6.0);
        set(31, cx - s * 1.0, top + s * 6.2); set(32, cx + s * 1.0, top + s * 6.2);
        var la = t * (2.2 + d * 0.6) + d, ra = t * (1.7 + d * 0.5) + 2 + d;
        var lw = { x: cx - s * 0.9 - Math.cos(la) * s * 2.4, y: top + s * 1.1 - Math.sin(la) * s * 2.4 };
        var rw = { x: cx + s * 0.9 + Math.cos(ra) * s * 2.4, y: top + s * 1.1 - Math.sin(ra) * s * 2.4 };
        if (mouse && d === 0) { rw = { x: mouse.x, y: mouse.y }; }
        set(13, (kp[11].x + lw.x) / 2, (kp[11].y + lw.y) / 2 + s * 0.3);
        set(14, (kp[12].x + rw.x) / 2, (kp[12].y + rw.y) / 2 + s * 0.3);
        set(15, lw.x, lw.y); set(16, rw.x, rw.y);
        set(17, lw.x, lw.y); set(18, rw.x, rw.y);
        set(19, lw.x, lw.y); set(20, rw.x, rw.y);
        set(21, lw.x, lw.y); set(22, rw.x, rw.y);
        poses.push(kp);
      }
      return poses;
    }

    /**
     * Matches new poses to known players (nearest torso centre), smooths
     * landmarks, adds new players in free colour slots and drops lost ones.
     *
     * @param {Array<Array<{x:number,y:number,v:number}>>} poses Poses in canvas px.
     * @param {number} now Time [ms].
     */
    function assign(poses, now) {
      var players = tracker.players;
      var cw = canvas.clientWidth;
      var used = {};
      var i, j;
      for (i = 0; i < players.length; i++) { players[i].isNew = false; }
      for (j = 0; j < poses.length; j++) {
        var kp = poses[j];
        var c = torsoCentre(kp);
        if (!c) { continue; }
        var best = null, bestD = MATCH_DISTANCE * cw;
        for (i = 0; i < players.length; i++) {
          if (used[players[i].id]) { continue; }
          var pc = players[i].centre;
          var dd = Math.hypot(pc.x - c.x, pc.y - c.y);
          if (dd < bestD) { bestD = dd; best = players[i]; }
        }
        if (best) {
          for (i = 0; i < NUM_LANDMARKS; i++) {
            var o = best.kp[i], n = kp[i];
            o.x += (n.x - o.x) * SMOOTHING;
            o.y += (n.y - o.y) * SMOOTHING;
            o.v = n.v;
          }
        } else if (players.length < maxPlayers) {
          var slot = freeSlot();
          best = {
            id: "p" + (nextSlotSeq++),
            slot: slot,
            color: COLORS[slot].hex,
            colorName: COLORS[slot].name,
            kp: kp.map(function (p) { return { x: p.x, y: p.y, v: p.v }; }),
            joinedAt: now,
            isNew: true
          };
          players.push(best);
        } else {
          continue;
        }
        used[best.id] = true;
        best.lastSeen = now;
        best.centre = torsoCentre(best.kp) || c;
        var sh = best.kp[11], sr = best.kp[12];
        var width = Math.hypot(sh.x - sr.x, sh.y - sr.y);
        best.size = Math.max(40, Math.min(canvas.clientHeight * 0.3, width || canvas.clientHeight * 0.12));
      }
      tracker.players = players.filter(function (p) { return now - p.lastSeen < LOST_AFTER_MS; });
      tracker.players.sort(function (a, b) { return a.slot - b.slot; });
    }

    /**
     * Returns the lowest colour slot not used by a current player.
     *
     * @returns {number} Slot index 0..3.
     */
    function freeSlot() {
      for (var s = 0; s < COLORS.length; s++) {
        var taken = tracker.players.some(function (p) { return p.slot === s; });
        if (!taken) { return s; }
      }
      return 0;
    }

    /**
     * Runs detection on a new video frame and refreshes `tracker.players`.
     * Call once per animation frame.
     *
     * @param {number} now Time [ms] (requestAnimationFrame timestamp).
     */
    function update(now) {
      if (tracker.demo) { assign(demoPoses(now), now); return; }
      if (!landmarker || video.readyState < 2 || video.currentTime === lastVideoTime) {
        assign([], now);
        return;
      }
      lastVideoTime = video.currentTime;
      var ts = Math.max(lastTimestamp + 1, performance.now());
      lastTimestamp = ts;
      var result;
      try {
        result = landmarker.detectForVideo(video, ts);
      } catch (e) {
        return;
      }
      assign(toCanvas(result.landmarks || []), now);
    }

    return tracker;
  }

  global.BodyTrack = {
    COLORS: COLORS,
    LM: LM,
    create: create,
    limbPoints: limbPoints,
    handPoints: handPoints,
    drawSkeleton: drawSkeleton
  };
})(window);
