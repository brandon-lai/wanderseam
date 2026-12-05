// Everything a player can press: keyboard, mouse and a gamepad. Each frame the loop reads
// one Intent from it. The test hook (window.__ws.play) goes through the same listeners
// with synthetic DOM events, and through a virtual pad that the same poller reads, so a
// scripted walk takes exactly the player's path.
//
// Keyboard: WASD or the arrows move, relative to the camera; Shift runs while held; Space
// hops; E sits and stands. For anyone without a mouse, , and . turn the camera and - and =
// zoom it.
// Mouse: drag with the left button to look; the wheel (or a trackpad pinch) zooms. The
// right button is left alone: from Phase 2 holding it draws the knife, and a left drag
// while it is held cuts instead of looking. No pointer lock, so the cursor stays to aim
// the cut, and no browser banner appears.
// Gamepad (standard mapping): left stick moves, right stick looks, clicking the left
// stick runs until the stick comes back to rest, A hops, X sits, the d-pad's up and down
// zoom. Pads without the standard mapping are ignored: their axes are in no fixed order,
// and a trigger resting at -1 read as a stick would spin the camera.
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
};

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
const HANDLED = new Set([...Object.keys(MOVE), "ShiftLeft", "ShiftRight", "Space", "KeyE", "Comma", "Period", "Minus", "Equal"]);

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

const PAD = { A: 0, X: 2, L3: 10, UP: 12, DOWN: 13 } as const;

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
  let drag = -1;
  let virtual: PadState | null = null;
  let padRun = false;
  const prevButtons = new Map<number, boolean[]>();

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !HANDLED.has(e.code)) return;
    e.preventDefault();
    poked = true;
    if (e.repeat) return;
    keys.add(e.code);
    tapped.add(e.code);
    if (e.code === "Space") hop = true;
    if (e.code === "KeyE") sit = true;
  };
  const onKeyUp = (e: KeyboardEvent) => {
    if (keys.delete(e.code)) e.preventDefault();
  };
  const release = () => {
    keys.clear();
    tapped.clear();
    drag = -1;
  };
  const onPointerDown = (e: PointerEvent) => {
    if (e.pointerType === "touch" || e.button !== 0) return;
    drag = e.pointerId;
    poked = true;
    // Capture can throw for a pointer that is no longer down; the drag still works without it.
    try {
      target.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };
  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerId !== drag) return;
    lookX += e.movementX * MOUSE;
    lookY -= e.movementY * MOUSE;
    poked = true;
  };
  const onPointerUp = (e: PointerEvent) => {
    if (e.pointerId === drag) drag = -1;
  };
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

  const pads = (): PadState[] => {
    const out: PadState[] = [];
    const list = typeof navigator.getGamepads === "function" ? navigator.getGamepads() : [];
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
    let active = poked || down.size > 0 || drag >= 0;
    poked = false;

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
      yaw += rx * Math.abs(rx) * PAD_YAW * dt;
      pitch -= ry * Math.abs(ry) * PAD_PITCH * dt;
      if (p.buttons[PAD.UP]) z -= PAD_ZOOM * dt;
      if (p.buttons[PAD.DOWN]) z += PAD_ZOOM * dt;
      if (pressed(PAD.A)) hop = true;
      if (pressed(PAD.X)) sit = true;
      if (lm > 0 || rx !== 0 || ry !== 0 || p.buttons.some(Boolean)) active = true;
      prevButtons.set(i, p.buttons.slice());
    });

    const intent: Intent = { move: [mx, my], run, hop, sit, look: [yaw, pitch], zoom: z, active: active || hop || sit };
    hop = sit = false;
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
    dragging: () => drag >= 0,
    dispose: () => {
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
    },
  };
}
