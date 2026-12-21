/**
 * @file hoverbuttons.js
 * @description Body-only menu buttons for the Jogos TV camera games: a button
 * is chosen by holding a hand over it until its progress fill completes.
 *
 * Buttons are flat rounded cards with a big icon and a short label, drawn on
 * a canvas. Hands come from `BodyTrack.handPoints`. Shared by every
 * body-controlled game.
 *
 * Buttons can also be tapped or clicked (`tap`).
 *
 * Main components:
 * - `HoverButtons.create(options)`: a button set with `layout`, `update`,
 *   `draw`, `tap`, `reset` and `get`.
 * - `HoverButtons.drawIcon(ctx, name, x, y, size, color)`: flat icons
 *   ("play", "camera", "home", "again", "wide", "mirror", "eye",
 *   "eyeoff").
 */
(function (global) {
  "use strict";

  var DWELL_MS = 1100;
  var DECAY_PER_MS = 2;

  /**
   * Draws a rounded rectangle path.
   *
   * @param {CanvasRenderingContext2D} ctx Context.
   * @param {number} x Left [px].
   * @param {number} y Top [px].
   * @param {number} w Width [px].
   * @param {number} h Height [px].
   * @param {number} r Corner radius [px].
   */
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /**
   * Draws a flat icon centred at (x, y).
   *
   * @param {CanvasRenderingContext2D} ctx Context.
   * @param {string} name "play", "camera", "wide", "home", "again", "mirror",
   *   "eye" (open eye) or "eyeoff" (eye crossed out).
   * @param {number} x Centre x [px].
   * @param {number} y Centre y [px].
   * @param {number} s Icon size [px].
   * @param {string} color Fill colour.
   */
  function drawIcon(ctx, name, x, y, s, color) {
    ctx.save();
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    ctx.lineWidth = s * 0.12;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    if (name === "play") {
      ctx.moveTo(x - s * 0.3, y - s * 0.42);
      ctx.lineTo(x + s * 0.42, y);
      ctx.lineTo(x - s * 0.3, y + s * 0.42);
      ctx.closePath();
      ctx.fill();
    } else if (name === "camera" || name === "wide") {
      var w = name === "wide" ? s * 1.1 : s * 0.84;
      roundRect(ctx, x - w / 2, y - s * 0.28, w, s * 0.6, s * 0.1);
      ctx.fill();
      ctx.fillRect(x - s * 0.14, y - s * 0.4, s * 0.28, s * 0.14);
      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath();
      ctx.arc(x, y + s * 0.02, s * 0.17, 0, Math.PI * 2);
      ctx.fill();
    } else if (name === "home") {
      ctx.moveTo(x, y - s * 0.45);
      ctx.lineTo(x + s * 0.45, y - s * 0.02);
      ctx.lineTo(x + s * 0.32, y - s * 0.02);
      ctx.lineTo(x + s * 0.32, y + s * 0.42);
      ctx.lineTo(x - s * 0.32, y + s * 0.42);
      ctx.lineTo(x - s * 0.32, y - s * 0.02);
      ctx.lineTo(x - s * 0.45, y - s * 0.02);
      ctx.closePath();
      ctx.fill();
    } else if (name === "mirror") {
      ctx.moveTo(x - s * 0.08, y - s * 0.36);
      ctx.lineTo(x - s * 0.08, y + s * 0.36);
      ctx.lineTo(x - s * 0.48, y + s * 0.36);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(x + s * 0.08, y - s * 0.36);
      ctx.lineTo(x + s * 0.08, y + s * 0.36);
      ctx.lineTo(x + s * 0.48, y + s * 0.36);
      ctx.closePath();
      ctx.lineWidth = s * 0.08;
      ctx.stroke();
    } else if (name === "eye" || name === "eyeoff") {
      ctx.moveTo(x - s * 0.5, y);
      ctx.quadraticCurveTo(x, y - s * 0.55, x + s * 0.5, y);
      ctx.quadraticCurveTo(x, y + s * 0.55, x - s * 0.5, y);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath();
      ctx.arc(x, y, s * 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, s * 0.09, 0, Math.PI * 2);
      ctx.fill();
      if (name === "eyeoff") {
        ctx.lineWidth = s * 0.2;
        ctx.strokeStyle = "#FFFFFF";
        ctx.beginPath();
        ctx.moveTo(x - s * 0.42, y - s * 0.42);
        ctx.lineTo(x + s * 0.42, y + s * 0.42);
        ctx.stroke();
        ctx.lineWidth = s * 0.1;
        ctx.strokeStyle = color;
        ctx.stroke();
      }
    } else if (name === "again") {
      ctx.arc(x, y, s * 0.32, -Math.PI * 0.35, Math.PI * 1.45);
      ctx.stroke();
      ctx.beginPath();
      var ax = x + Math.cos(-Math.PI * 0.35) * s * 0.32, ay = y + Math.sin(-Math.PI * 0.35) * s * 0.32;
      ctx.moveTo(ax + s * 0.16, ay - s * 0.12);
      ctx.lineTo(ax + s * 0.04, ay + s * 0.16);
      ctx.lineTo(ax - s * 0.2, ay - s * 0.02);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  /**
   * Creates a set of hand-hover buttons.
   *
   * @param {Object} options Options.
   * @param {Array<Object>} options.buttons Button specs: `{id, icon, color,
   *   label?, badge?}`; without a label the icon fills the card; the badge is
   *   a short tag ("0.5×") in a corner bubble. Positions are set by `layout`.
   * @param {function(string)} options.onSelect Called with the button id when
   *   a hand completes the dwell.
   * @param {function(number)} [options.onProgress] Called with progress 0..1
   *   about every 150 ms while a hand dwells.
   * @returns {Object} Button set.
   * @example
   *   var menu = HoverButtons.create({ buttons: [{ id: "play", label: "Jogar", icon: "play", color: "#2BC48A" }], onSelect: go });
   *   menu.layout([{ x: 100, y: 100, w: 300, h: 300 }]);
   *   menu.update(handPoints, dt); menu.draw(ctx);
   */
  function create(options) {
    var buttons = options.buttons.map(function (b) {
      return { id: b.id, label: b.label || "", icon: b.icon, badge: b.badge || "", color: b.color, x: 0, y: 0, w: 0, h: 0, progress: 0, hot: false, hidden: false };
    });
    var lastTick = 0;
    var cooldown = 0;

    /**
     * Sets button rectangles, in the same order as the specs.
     *
     * @param {Array<{x:number,y:number,w:number,h:number}>} rects Rects [px].
     */
    function layout(rects) {
      for (var i = 0; i < buttons.length && i < rects.length; i++) {
        buttons[i].x = rects[i].x; buttons[i].y = rects[i].y;
        buttons[i].w = rects[i].w; buttons[i].h = rects[i].h;
      }
    }

    /**
     * Advances dwell progress from the hands over each button and fires
     * `onSelect` when one completes.
     *
     * @param {Array<{x:number,y:number}>} hands Hand points [px].
     * @param {number} dt Frame time [ms].
     */
    function update(hands, dt) {
      cooldown = Math.max(0, cooldown - dt);
      for (var i = 0; i < buttons.length; i++) {
        var b = buttons[i];
        if (b.hidden) { b.progress = 0; b.hot = false; continue; }
        b.hot = hands.some(function (h) { return h.x >= b.x && h.x <= b.x + b.w && h.y >= b.y && h.y <= b.y + b.h; });
        if (b.hot && cooldown === 0) {
          b.progress = Math.min(1, b.progress + dt / DWELL_MS);
          lastTick += dt;
          if (lastTick > 150 && options.onProgress) { lastTick = 0; options.onProgress(b.progress); }
          if (b.progress >= 1) {
            b.progress = 0;
            cooldown = 900;
            options.onSelect(b.id);
            return;
          }
        } else {
          b.progress = Math.max(0, b.progress - dt * DECAY_PER_MS / DWELL_MS);
        }
      }
    }

    /**
     * Draws the buttons: flat card, progress fill rising from the bottom, icon,
     * optional label and optional corner badge.
     *
     * @param {CanvasRenderingContext2D} ctx Context in canvas CSS px.
     */
    function draw(ctx) {
      for (var i = 0; i < buttons.length; i++) {
        var b = buttons[i];
        if (b.hidden || !b.w) { continue; }
        var grow = b.hot ? 1.06 : 1;
        var w = b.w * grow, h = b.h * grow;
        var x = b.x - (w - b.w) / 2, y = b.y - (h - b.h) / 2;
        var r = Math.min(w, h) * 0.18;
        ctx.save();
        roundRect(ctx, x, y, w, h, r);
        ctx.fillStyle = "#FFFFFF";
        ctx.fill();
        ctx.clip();
        ctx.fillStyle = b.color;
        ctx.globalAlpha = 0.22;
        ctx.fillRect(x, y, w, h);
        ctx.globalAlpha = 1;
        ctx.fillRect(x, y + h * (1 - b.progress), w, h * b.progress);
        ctx.restore();
        ctx.save();
        roundRect(ctx, x, y, w, h, r);
        ctx.lineWidth = Math.max(4, h * 0.035);
        ctx.strokeStyle = b.color;
        ctx.stroke();
        ctx.restore();
        var iconColor = b.progress > 0.55 ? "#FFFFFF" : b.color;
        var iconSize = Math.min(w, h) * (b.label ? 0.42 : 0.58);
        drawIcon(ctx, b.icon, x + w / 2, y + h * (b.label ? 0.42 : 0.5), iconSize, iconColor);
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        if (b.label) {
          ctx.fillStyle = b.progress > 0.2 ? "#FFFFFF" : "#2B2D42";
          ctx.font = "800 " + Math.round(Math.min(w * 0.14, h * 0.13)) + "px 'Nunito', 'Arial Rounded MT Bold', 'Helvetica Neue', sans-serif";
          ctx.fillText(b.label, x + w / 2, y + h * 0.8);
        }
        if (b.badge) {
          var br = Math.min(w, h) * 0.2;
          ctx.fillStyle = "#2B2D42";
          ctx.beginPath();
          ctx.arc(x + w - br * 0.6, y + h - br * 0.6, br, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#FFFFFF";
          ctx.font = "900 " + Math.round(br * (b.badge.length > 2 ? 0.7 : 0.9)) + "px 'Nunito', 'Arial Rounded MT Bold', 'Helvetica Neue', sans-serif";
          ctx.fillText(b.badge, x + w - br * 0.6, y + h - br * 0.55);
        }
      }
    }

    /**
     * Selects the button under a tap or click, if any.
     *
     * @param {number} px Pointer x [canvas CSS px].
     * @param {number} py Pointer y [canvas CSS px].
     * @returns {boolean} True when a button was selected.
     */
    function tap(px, py) {
      if (cooldown > 0) { return false; }
      for (var i = 0; i < buttons.length; i++) {
        var b = buttons[i];
        if (!b.hidden && b.w && px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) {
          b.progress = 0;
          cooldown = 400;
          options.onSelect(b.id);
          return true;
        }
      }
      return false;
    }

    /** Clears every button's progress. */
    function reset() {
      buttons.forEach(function (b) { b.progress = 0; b.hot = false; });
      cooldown = 600;
    }

    /**
     * Returns a button by id (to change its label, icon or visibility).
     *
     * @param {string} id Button id.
     * @returns {Object|undefined} Button.
     */
    function get(id) {
      return buttons.filter(function (b) { return b.id === id; })[0];
    }

    return { buttons: buttons, layout: layout, update: update, draw: draw, tap: tap, reset: reset, get: get };
  }

  global.HoverButtons = { create: create, drawIcon: drawIcon, roundRect: roundRect };
})(window);
