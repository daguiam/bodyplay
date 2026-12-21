/**
 * @fileoverview Procedural Web Audio sound effects and light music shared by
 * the BodyPlay games.
 *
 * Synthesizes every sound with oscillators and filtered noise, with no audio
 * files. Every call is a silent no-op while the context is missing or not
 * running. Compatible with `AudioContext` / `webkitAudioContext`.
 *
 * Main components:
 * - `BodyPlayAudio.unlock` / `isRunning`: lazy context creation and resume
 *   (also exposed as `BubblePop.Audio`).
 * - `pop`, `join`, `hoverTick`, `select`, `countdown`, `fanfare`: one-shot SFX.
 * - `startMusic` / `stopMusic`: lookahead-scheduled pentatonic marimba loop.
 * - `setMuted` / `isMuted`: master mute.
 */
(function (global) {
  "use strict";

  var BubblePop = global.BubblePop = global.BubblePop || {};

  /** C-major pentatonic frequencies [Hz], two octaves-ish (index 0..7). */
  var SCALE_HZ = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25];

  /** Master gain [-] when unmuted. */
  var MASTER_LEVEL = 0.5;

  /** Music bus gain [-] relative to the master. */
  var MUSIC_LEVEL = 0.12;

  /** Music tempo: seconds per eighth note [s]. */
  var STEP_S = 0.22;

  /** Music melody as scale indices (-1 is a rest), 16 steps. */
  var MELODY = [0, 2, 4, 2, 5, 4, 2, -1, 3, 4, 5, 4, 2, 0, 2, -1];

  /** Music bass as scale indices (-1 is a rest), one per 4 steps. */
  var BASS = [0, 3, 1, 3];

  var ctx = null;
  var master = null;
  var noiseBuf = null;
  var muted = false;
  var music = { bus: null, timer: null, nextTime: 0, step: 0 };

  /**
   * Returns the context only when it exists and is running.
   *
   * @returns {AudioContext|null} Running context or null.
   */
  function live() {
    return ctx && ctx.state === "running" && master ? ctx : null;
  }

  /**
   * Creates the context lazily and tries to resume it.
   *
   * @returns {AudioContext|null} The context, or null if unsupported.
   */
  function unlock() {
    try {
      if (!ctx) {
        var Ctor = global.AudioContext || global.webkitAudioContext;
        if (!Ctor) { return null; }
        ctx = new Ctor();
        master = ctx.createGain();
        master.gain.value = muted ? 0 : MASTER_LEVEL;
        master.connect(ctx.destination);
      }
      if (ctx.state !== "running" && ctx.resume) {
        var p = ctx.resume();
        if (p && p.catch) { p.catch(function () {}); }
      }
      return ctx;
    } catch (e) {
      return null;
    }
  }

  /**
   * Reports whether the context is running.
   *
   * @returns {boolean} True when the context state is "running".
   */
  function isRunning() {
    return !!(ctx && ctx.state === "running");
  }

  /**
   * Plays one enveloped oscillator note.
   *
   * @param {string} type - Oscillator type.
   * @param {number} f0 - Start frequency [Hz].
   * @param {number} f1 - End frequency [Hz] (equal to f0 for no sweep).
   * @param {number} t - Start time on the context clock [s].
   * @param {number} dur - Duration [s].
   * @param {number} vol - Peak gain [-].
   * @param {AudioNode} [dest] - Destination node (default master).
   */
  function tone(type, f0, f1, t, dur, vol, dest) {
    var c = ctx;
    var osc = c.createOscillator();
    var g = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) { osc.frequency.exponentialRampToValueAtTime(f1, t + dur); }
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(dest || master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  /**
   * Plays a short band-passed noise burst.
   *
   * @param {number} t - Start time [s].
   * @param {number} dur - Duration [s].
   * @param {number} freq - Band-pass centre [Hz].
   * @param {number} vol - Peak gain [-].
   */
  function click(t, dur, freq, vol) {
    var c = ctx;
    if (!noiseBuf) {
      noiseBuf = c.createBuffer(1, Math.floor(c.sampleRate * 0.2), c.sampleRate);
      var d = noiseBuf.getChannelData(0);
      for (var i = 0; i < d.length; i++) { d[i] = Math.random() * 2 - 1; }
    }
    var src = c.createBufferSource();
    var f = c.createBiquadFilter();
    var g = c.createGain();
    src.buffer = noiseBuf;
    f.type = "bandpass";
    f.frequency.value = freq;
    f.Q.value = 1.2;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f);
    f.connect(g);
    g.connect(master);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  /**
   * Wraps a sound function so it never throws and only runs when live.
   *
   * @param {Function} fn - Function receiving the running context first.
   * @returns {Function} Safe public function.
   */
  function safe(fn) {
    return function () {
      try {
        var c = live();
        if (!c) { return; }
        var args = [c].concat(Array.prototype.slice.call(arguments));
        fn.apply(null, args);
      } catch (e) { /* silent */ }
    };
  }

  /**
   * Bubble pop: pitch-swept sine bloop plus a filtered noise click.
   *
   * @param {number} note - Pentatonic index 0..7.
   * @param {boolean} golden - Adds a sparkly bell chime when true.
   */
  var pop = safe(function (c, note, golden) {
    var i = Math.max(0, Math.min(7, Math.floor(note) || 0));
    var f = SCALE_HZ[i] * 2;
    var t = c.currentTime;
    tone("sine", f * 1.6, f * 0.7, t, 0.14, 0.4);
    tone("triangle", f * 3.2, f * 1.4, t, 0.05, 0.08);
    click(t, 0.04, 3000, 0.18);
    if (golden) {
      [f * 2, f * 3, f * 4].forEach(function (hz, k) {
        tone("sine", hz, hz, t + 0.04 + k * 0.07, 0.5, 0.12);
      });
    }
  });

  /** Friendly rising two-note hello chirp for a new player. */
  var join = safe(function (c) {
    var t = c.currentTime;
    tone("sine", SCALE_HZ[3], SCALE_HZ[3] * 1.04, t, 0.12, 0.28);
    tone("sine", SCALE_HZ[5], SCALE_HZ[5] * 1.04, t + 0.11, 0.2, 0.28);
  });

  /**
   * Very quiet tick whose pitch rises with progress.
   *
   * @param {number} progress - Dwell progress 0..1.
   */
  var hoverTick = safe(function (c, progress) {
    var p = Math.max(0, Math.min(1, Number(progress) || 0));
    tone("sine", 600 + 900 * p, 600 + 900 * p, c.currentTime, 0.04, 0.05);
  });

  /** Clear confirmation chime. */
  var select = safe(function (c) {
    var t = c.currentTime;
    tone("sine", SCALE_HZ[5], SCALE_HZ[5], t, 0.18, 0.25);
    tone("sine", SCALE_HZ[7] * 1.5, SCALE_HZ[7] * 1.5, t + 0.08, 0.3, 0.22);
  });

  /**
   * Countdown beep: plain beep for n > 0, brighter rising sound for n === 0.
   *
   * @param {number} n - Seconds remaining (3, 2, 1, 0).
   */
  var countdown = safe(function (c, n) {
    var t = c.currentTime;
    if (n > 0) {
      tone("square", 440, 440, t, 0.16, 0.1);
    } else {
      tone("square", 880, 1320, t, 0.4, 0.12);
      tone("sine", 1760, 1760, t + 0.05, 0.45, 0.15);
    }
  });

  /** Short cheerful end-of-round fanfare (about 1.5 s). */
  var fanfare = safe(function (c) {
    var t = c.currentTime;
    var seq = [[0, 0.15], [2, 0.15], [3, 0.15], [5, 0.3], [3, 0.15], [5, 0.7]];
    var at = t;
    seq.forEach(function (s) {
      var hz = SCALE_HZ[s[0] + 1];
      tone("triangle", hz, hz, at, s[1] + 0.12, 0.3);
      tone("sine", hz * 2, hz * 2, at, s[1] + 0.12, 0.1);
      at += s[1];
    });
  });

  /**
   * Schedules a marimba-like pluck.
   *
   * @param {number} hz - Frequency [Hz].
   * @param {number} t - Start time [s].
   * @param {number} vol - Peak gain [-].
   */
  function pluck(hz, t, vol) {
    tone("sine", hz, hz, t, 0.3, vol, music.bus);
    tone("sine", hz * 4, hz * 4, t, 0.06, vol * 0.3, music.bus);
  }

  /** Schedules music steps that fall inside the lookahead window. */
  function scheduleMusic() {
    var c = live();
    if (!c || !music.bus) { return; }
    try {
      while (music.nextTime < c.currentTime + 0.5) {
        var s = music.step % MELODY.length;
        if (music.nextTime < c.currentTime) { music.nextTime = c.currentTime + 0.02; }
        if (MELODY[s] >= 0) { pluck(SCALE_HZ[MELODY[s]] * 2, music.nextTime, 0.5); }
        if (s % 4 === 0) { pluck(SCALE_HZ[BASS[(s / 4) | 0]] / 2, music.nextTime, 0.7); }
        music.nextTime += STEP_S;
        music.step++;
      }
    } catch (e) { /* silent */ }
  }

  /** Starts the looping background tune; idempotent. */
  function startMusic() {
    try {
      var c = live();
      if (!c || music.timer) { return; }
      music.bus = c.createGain();
      music.bus.gain.value = MUSIC_LEVEL;
      music.bus.connect(master);
      music.nextTime = c.currentTime + 0.05;
      music.step = 0;
      music.timer = global.setInterval(scheduleMusic, 120);
      scheduleMusic();
    } catch (e) { /* silent */ }
  }

  /** Stops the background tune; idempotent. */
  function stopMusic() {
    try {
      if (music.timer) { global.clearInterval(music.timer); music.timer = null; }
      if (music.bus) {
        var bus = music.bus;
        music.bus = null;
        if (ctx) { bus.gain.setTargetAtTime(0, ctx.currentTime, 0.05); }
        global.setTimeout(function () { try { bus.disconnect(); } catch (e) {} }, 800);
      }
    } catch (e) { /* silent */ }
  }

  /**
   * Mutes or unmutes all audio through the master gain.
   *
   * @param {boolean} m - True to mute.
   */
  function setMuted(m) {
    muted = !!m;
    try {
      if (master) { master.gain.value = muted ? 0 : MASTER_LEVEL; }
    } catch (e) { /* silent */ }
  }

  /**
   * Reports the mute state.
   *
   * @returns {boolean} True when muted.
   */
  function isMuted() {
    return muted;
  }

  BubblePop.Audio = global.BodyPlayAudio = {
    unlock: unlock, isRunning: isRunning, pop: pop, join: join,
    hoverTick: hoverTick, select: select, countdown: countdown,
    fanfare: fanfare, startMusic: startMusic, stopMusic: stopMusic,
    setMuted: setMuted, isMuted: isMuted
  };
})(window);
