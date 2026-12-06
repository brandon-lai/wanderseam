// Everything a player can press: keyboard, mouse and a gamepad. Each frame the loop reads
// one Intent from it. The test hook (window.__ws.play) goes through the same listeners
// with synthetic DOM events, and through a virtual pad that the same poller reads, so a
// scripted walk takes exactly the player's path.
//
// Keyboard: WASD or the arrows move, relative to the camera; Shift runs while held; Space
// hops; E sits and stands. For anyone without a mouse, , and . turn the camera and - and =
// zoom it. F held draws the knife, and Space while it's drawn cuts a doorway straight
// ahead, so the knife works without a mouse.
// Mouse: drag with the left button to look; the wheel (or a trackpad pinch) zooms. Hold
// the right button to draw the knife; a left drag while it is held is a cut, released to
// land. A left drag that began as a look stays a look until it's released. No pointer
// lock, so the cursor stays to aim the cut, and no browser banner appears.
// Gamepad (standard mapping): left stick moves, right stick looks, clicking the left
// stick runs until the stick comes back to rest, A hops, X sits, the d-pad's up and down
// zoom. Hold the left trigger to draw the knife; with it held the right stick no longer
// looks, and a flick of it (out and back) cuts along the flick. Pads without the standard
// mapping are ignored: their axes are in no fixed order, and a trigger resting at -1 read
// as a stick would spin the camera.
// Touch is Phase 5; touches are ignored until then.

export type Intent = {
  /** Camera-relative move: x to the right, y forward (away from the camera), length 0 to 1. */
  move: [number, number];
  run: boolean;
  /** Pressed since the last read. */
  hop: boolean;
  sit: boolean;
  /** Look to apply now, radians: yaw (to the right positive) and pitch (up positive). */
  look: [number, number];
  /** Zoom to apply now, in natural-log units of distance (positive is wider). */
  zoom: number;
  /** Anything held, pressed or moved since the last read: the idle timer restarts. */
  active: boolean;
  /** The knife is drawn (held) now. */
  knife: boolean;
  /** The cut being drawn since the last read, in order (screen points in NDC). */
  stroke: StrokeEvent[];
  /** A cut with no drawn stroke, through the middle of the knife's plane: a direction on
   *  the plane (right, up; unit) and a length in metres. A pad's flick, or Space with the
   *  knife drawn (a doorway). */
  quickCut: { dir: [number, number]; len: number } | null;
};

export type StrokeEvent = { kind: "start" | "move" | "end" | "cancel"; x: number; y: number };

/** A gamepad's state in the standard mapping: axes -1 to 1, buttons pressed or not. */
export type PadState = { axes: number[]; buttons: boolean[] };

const MOVE: Record<string, [number, number]> = {
  KeyW: [0, 1],
  ArrowUp: [0, 1],
  KeyS: [0, -1],
  ArrowDown: [0, -1],
  KeyA: [-1, 0],
  ArrowLeft: [-1, 0],
  KeyD: [1, 0],
  ArrowRight: [1, 0],
};
const HANDLED = new Set([...Object.keys(MOVE), "ShiftLeft", "ShiftRight", "Space", "KeyE", "KeyF", "Comma", "Period", "Minus", "Equal"]);

/** Mouse look, radians per CSS pixel of drag: a 400 px drag turns about 100°. */
const MOUSE = 0.0044;
/** Keyboard look and zoom rates, per second. */
const KEY_TURN = 1.6;
const KEY_ZOOM = 0.9;
/** Right stick at full tilt, rad/s (with a squared response, so small tilts are fine). */
const PAD_YAW = 2.4;
const PAD_PITCH = 1.3;
const PAD_ZOOM = 0.9;
const DEADZONE = 0.2;
/** Wheel zoom per pixel of scroll; a pinch arrives as ctrl+wheel with much smaller deltas. */
const WHEEL = 0.0012;
const PINCH = 0.01;

const PAD = { A: 0, X: 2, LT: 6, L3: 10, UP: 12, DOWN: 13 } as const;
/** A flick: the right stick out past FLICK_OUT and back under FLICK_BACK. Its cut is this
 *  many metres long per unit of the flick's furthest reach. */
const FLICK_OUT = 0.5;
const FLICK_BACK = 0.25;
const FLICK_LEN = 2.4;
/** The keyboard's cut (Space with F held): a doorway this tall. */
const KEY_CUT = 2.6;
const LEFT = 1;
const RIGHT = 2;

function stick(x: number, y: number): [number, number] {
  const m = Math.hypot(x, y);
  if (m < DEADZONE) return [0, 0];
  const k = Math.min(1, (m - DEADZONE) / (1 - DEADZONE)) / m;
  return [x * k, y * k];
}

export type Input = ReturnType<typeof createInput>;

export function createInput(target: HTMLElement) {
  const keys = new Set<string>();
  // Keys pressed since the last read: a tap that goes down and up between two frames still
  // counts as held for one read, so a quick press stands the walker up or nudges a step.
  const tapped = new Set<string>();
  let hop = false;
  let sit = false;
  let lookX = 0;
  let lookY = 0;
  let zoom = 0;
  let poked = false;
  /** The mouse's buttons held (bit 1 left, bit 2 right), and the pointer they belong to. */
  let mask = 0;
  let mouse = -1;
  /**
   * A press made with Ctrl held, the trackpad's one-press cut: macOS turns Ctrl-click into a
   * right click (button 2, or button 0 with ctrlKey, by browser), and a trackpad can't hold
   * the right button while dragging with the left. While it is held, it is both: the knife
   * drawn and the left drag cutting.
   */
  let ctrlPress = false;
  /** A cut was released this frame: the knife stays drawn for it even if both buttons let go
   *  at once (a Ctrl-press, or a mouse's two buttons released together). */
  let ended = false;
  const held = (buttons: number) => {
    const b = buttons & (LEFT | RIGHT);
    if (!b) ctrlPress = false;
    return ctrlPress && b ? LEFT | RIGHT : b;
  };
  /** What the left button is doing: looking, or drawing a cut. */
  let drag = false;
  let stroking = false;
  let stroke: StrokeEvent[] = [];
  let quickCut: Intent["quickCut"] = null;
  /** The pad's knife: the trigger held, and the flick being made. */
  let padKnife = false;
  let flickPeak = 0;
  let flickDir: [number, number] = [0, 0];
  let virtual: PadState | null = null;
  let padRun = false;
  const prevButtons = new Map<number, boolean[]>();

  const knifeHeld = () => (mask & RIGHT) !== 0 || keys.has("KeyF") || padKnife;

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !HANDLED.has(e.code)) return;
    e.preventDefault();
    poked = true;
    if (e.repeat) return;
    keys.add(e.code);
    tapped.add(e.code);
    if (e.code === "Space") {
      if (knifeHeld()) quickCut = { dir: [0, 1], len: KEY_CUT };
      else hop = true;
    }
    if (e.code === "KeyE") sit = true;
  };
  const onKeyUp = (e: KeyboardEvent) => {
    if (keys.delete(e.code)) e.preventDefault();
    if (e.code === "KeyF") endKnife();
  };
  /** The knife was put away: a cut still being drawn is dropped. */
  const endKnife = () => {
    if (stroking && !knifeHeld()) {
      stroking = false;
      stroke.push({ kind: "cancel", x: 0, y: 0 });
    }
  };
  const release = () => {
    keys.clear();
    tapped.clear();
    mask = 0;
    ctrlPress = false;
    drag = false;
    endKnife();
  };
  const ndc = (e: PointerEvent): [number, number] => {
    const r = target.getBoundingClientRect();
    return [((e.clientX - r.left) / Math.max(1, r.width)) * 2 - 1, 1 - ((e.clientY - r.top) / Math.max(1, r.height)) * 2];
  };
  // The mouse's buttons, from each event's whole mask: a second button pressed while one
  // is held arrives as a pointermove, not a pointerdown.
  const onButtons = (e: PointerEvent, now: number) => {
    const was = mask;
    mask = now;
    const [x, y] = ndc(e);
    if (now & ~was & LEFT) {
      if (knifeHeld()) {
        stroking = true;
        stroke.push({ kind: "start", x, y });
      } else drag = true;
    }
    if (was & ~now & LEFT) {
      if (stroking) {
        stroking = false;
        stroke.push({ kind: "end", x, y });
        ended = true;
      }
      drag = false;
    }
    if (was & ~now & RIGHT) endKnife();
    if (now !== was) poked = true;
  };
  const onPointerDown = (e: PointerEvent) => {
    if (e.pointerType === "touch") return;
    mouse = e.pointerId;
    const bit = e.button === 0 ? LEFT : e.button === 2 ? RIGHT : 0;
    if (e.ctrlKey && bit && !(mask & (LEFT | RIGHT))) ctrlPress = true;
    onButtons(e, held(e.buttons || bit));
    // Capture can throw for a pointer that is no longer down; the drag still works without it.
    try {
      target.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };
  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerType === "touch" || e.pointerId !== mouse) return;
    if (e.button >= 0) onButtons(e, held(e.buttons));
    if (stroking) {
      const [x, y] = ndc(e);
      stroke.push({ kind: "move", x, y });
      poked = true;
    } else if (drag) {
      lookX += e.movementX * MOUSE;
      lookY -= e.movementY * MOUSE;
      poked = true;
    }
  };
  const onPointerUp = (e: PointerEvent) => {
    if (e.pointerId !== mouse) return;
    onButtons(e, held(e.type === "pointerup" ? e.buttons : 0));
  };
  // The right button is the knife's, so its menu doesn't open over the canvas.
  const onContextMenu = (e: Event) => e.preventDefault();
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const px = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    zoom += px * (e.ctrlKey ? PINCH : WHEEL);
    poked = true;
  };

  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", release);
  document.addEventListener("visibilitychange", release);
  target.addEventListener("pointerdown", onPointerDown);
  target.addEventListener("pointermove", onPointerMove);
  target.addEventListener("pointerup", onPointerUp);
  target.addEventListener("pointercancel", onPointerUp);
  target.addEventListener("lostpointercapture", onPointerUp);
  target.addEventListener("wheel", onWheel, { passive: false });
  target.addEventListener("contextmenu", onContextMenu);

  // The browser shows a pad only once it has been used on the page, and says so with
  // gamepadconnected; until then there is nothing to poll (getGamepads costs a few µs a frame).
  let padSeen = typeof navigator.getGamepads === "function" && navigator.getGamepads().some((g) => !!g);
  const onPad = () => (padSeen = true);
  window.addEventListener("gamepadconnected", onPad);
  const pads = (): PadState[] => {
    const out: PadState[] = [];
    const list = padSeen && typeof navigator.getGamepads === "function" ? navigator.getGamepads() : [];
    for (const gp of list) {
      if (!gp || !gp.connected || gp.mapping !== "standard") continue;
      out.push({ axes: Array.from(gp.axes), buttons: gp.buttons.map((b) => b.pressed) });
    }
    if (virtual) out.push(virtual);
    return out;
  };

  /** Everything since the last read, for a frame dt seconds long. */
  const read = (dt: number): Intent => {
    const down = tapped.size ? new Set([...keys, ...tapped]) : keys;
    tapped.clear();
    let mx = 0;
    let my = 0;
    for (const code of down) {
      const m = MOVE[code];
      if (m) {
        mx += m[0];
        my += m[1];
      }
    }
    const kl = Math.hypot(mx, my);
    if (kl > 1) {
      mx /= kl;
      my /= kl;
    }
    let run = down.has("ShiftLeft") || down.has("ShiftRight");
    let yaw = lookX;
    let pitch = lookY;
    let z = zoom;
    lookX = lookY = zoom = 0;
    if (down.has("Comma")) yaw -= KEY_TURN * dt;
    if (down.has("Period")) yaw += KEY_TURN * dt;
    if (down.has("Minus")) z += KEY_ZOOM * dt;
    if (down.has("Equal")) z -= KEY_ZOOM * dt;
    let active = poked || down.size > 0 || mask !== 0;
    poked = false;

    let anyLT = false;
    pads().forEach((p, i) => {
      const prev = prevButtons.get(i) ?? [];
      const pressed = (b: number) => !!p.buttons[b] && !prev[b];
      const [lx, ly] = stick(p.axes[0] ?? 0, p.axes[1] ?? 0);
      const [rx, ry] = stick(p.axes[2] ?? 0, p.axes[3] ?? 0);
      const lm = Math.hypot(lx, ly);
      if (lm > Math.hypot(mx, my)) {
        // Stick up is negative y.
        mx = lx;
        my = -ly;
      }
      if (pressed(PAD.L3)) padRun = true;
      if (lm === 0) padRun = false;
      run ||= padRun;
      if (p.buttons[PAD.LT]) {
        // The knife: the right stick cuts instead of looking. A flick is measured raw (no
        // dead zone), from its furthest reach.
        anyLT = true;
        const fx = p.axes[2] ?? 0;
        const fy = -(p.axes[3] ?? 0);
        const fm = Math.hypot(fx, fy);
        if (fm > flickPeak) {
          flickPeak = fm;
          flickDir = [fx / fm, fy / fm];
        }
        if (flickPeak >= FLICK_OUT && fm < FLICK_BACK) {
          quickCut = { dir: flickDir, len: FLICK_LEN * Math.min(1, flickPeak) };
          flickPeak = 0;
        } else if (flickPeak < FLICK_OUT && fm < FLICK_BACK) flickPeak = 0;
      } else {
        yaw += rx * Math.abs(rx) * PAD_YAW * dt;
        pitch -= ry * Math.abs(ry) * PAD_PITCH * dt;
      }
      if (p.buttons[PAD.UP]) z -= PAD_ZOOM * dt;
      if (p.buttons[PAD.DOWN]) z += PAD_ZOOM * dt;
      if (pressed(PAD.A)) hop = true;
      if (pressed(PAD.X)) sit = true;
      if (lm > 0 || rx !== 0 || ry !== 0 || p.buttons.some(Boolean)) active = true;
      prevButtons.set(i, p.buttons.slice());
    });
    if (padKnife && !anyLT) {
      padKnife = false;
      flickPeak = 0;
      endKnife();
    }
    padKnife = anyLT;

    const knife = knifeHeld() || ended;
    ended = false;
    const intent: Intent = {
      move: [mx, my],
      run,
      hop,
      sit,
      look: [yaw, pitch],
      zoom: z,
      active: active || hop || sit || knife || quickCut !== null,
      knife,
      stroke,
      quickCut: knife ? quickCut : null,
    };
    hop = sit = false;
    stroke = [];
    quickCut = null;
    return intent;
  };

  return {
    read,
    /** The test hook's pad: read by the same poller as a real one (null to unplug it). */
    setVirtualPad: (p: PadState | null) => {
      virtual = p ? { axes: p.axes.slice(), buttons: p.buttons.slice() } : null;
    },
    /** Keys and buttons currently held, for the test hook. */
    held: () => [...keys],
    dragging: () => drag || stroking,
    dispose: () => {
      window.removeEventListener("gamepadconnected", onPad);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", release);
      document.removeEventListener("visibilitychange", release);
      target.removeEventListener("pointerdown", onPointerDown);
      target.removeEventListener("pointermove", onPointerMove);
      target.removeEventListener("pointerup", onPointerUp);
      target.removeEventListener("pointercancel", onPointerUp);
      target.removeEventListener("lostpointercapture", onPointerUp);
      target.removeEventListener("wheel", onWheel);
      target.removeEventListener("contextmenu", onContextMenu);
    },
  };
}
