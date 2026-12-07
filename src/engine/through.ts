import * as THREE from "three/webgpu";
import type { Shared } from "./paint";
import type { createPost } from "./post";
import type { SunShadow } from "./sunshadow";
import type { WorldView } from "./worldview";
import { obliqueNear, type Portal } from "../play/portal";

// The portal pass: the next world drawn through an open rift, before this world draws. A
// virtual camera stands where the player's camera would be if the rift's frame were the
// exit anchor's (M · camera); its near plane is bent onto the exit plane, so nothing
// between it and the plane draws (it often stands inside a hill or the tree). The next
// world draws with the kit's materials into a second post chain's scene target, made like
// the first (same attachments, same MRT), so its render objects are the ones it keeps once
// crossed into; that chain paints it with its own grade, and the first chain's brush pass
// shows the finished painting wherever the hole marked the portal mask. The weave and grain
// are fixed to the frame, so they run on as one canvas over both worlds.

type Post = ReturnType<typeof createPost>;

export type Through = {
  view: WorldView;
  portal: Portal;
  /** The exit plane in the far world: a point on it and its normal into what draws. */
  point: THREE.Vector3;
  normal: THREE.Vector3;
};

export type PortalPassDeps = {
  renderer: THREE.WebGPURenderer;
  s: Shared;
  post: Post;
  far: Post;
  sunShadow: SunShadow | null;
  computeNodes: () => THREE.ComputeNode[] | null;
  skyInWorld: boolean;
  /** Where the sun shadow is framed in this world (the figure). */
  focus: THREE.Vector3;
  /** Around the far world's draw: the figure put into it (mapped) and back. */
  enter?: (t: Through) => void;
  leave?: () => void;
};

export function createPortalPass(d: PortalPassDeps) {
  const vcam = new THREE.PerspectiveCamera();
  vcam.name = "portal";
  // The renderer's depth range from the start: it would switch the camera on its first render
  // and remake the projection, dropping that frame's oblique near plane.
  vcam.coordinateSystem = d.renderer.coordinateSystem;
  const m = new THREE.Matrix4();
  const basis = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const focus = new THREE.Vector3();
  const out = new THREE.RenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    depthBuffer: false,
    generateMipmaps: false,
  });
  out.texture.name = "portal:out";
  d.far.setOutput(out);
  const farSteps = d.far.steps(d.renderer);
  /** Each far world's shadow steps, made once. */
  const shadowSteps = new WeakMap<WorldView, (() => void)[]>();
  let oblique = false;
  let ms = 0;

  /** Places the virtual camera for this frame (the camera's matrices current). */
  const place = (camera: THREE.PerspectiveCamera, t: Through) => {
    m.multiplyMatrices(t.portal.M, camera.matrixWorld);
    m.decompose(vcam.position, vcam.quaternion, vcam.scale);
    vcam.fov = camera.fov;
    vcam.aspect = camera.aspect;
    vcam.near = camera.near;
    vcam.far = camera.far;
    vcam.updateProjectionMatrix();
    vcam.updateMatrixWorld(true);
    oblique = obliqueNear(vcam, t.normal, t.point);
    return vcam;
  };

  /** The far world's frame, into the far chain's output. Sets and leaves the shared
   *  camera uniforms for the virtual camera; the near world's updateFrame resets them. */
  const run = (camera: THREE.PerspectiveCamera, t: Through) => {
    const t0 = performance.now();
    const { renderer, s, sunShadow } = d;
    place(camera, t);
    vcam.matrixWorld.extractBasis(basis[0], basis[1], basis[2]);
    s.u.camRight.value.copy(basis[0]);
    s.u.camUp.value.copy(basis[1]);
    s.u.camForward.value.copy(basis[2]).negate();
    const v = t.view;
    d.enter?.(t);
    v.bind();
    v.update(vcam);
    if (sunShadow) {
      focus.copy(d.focus).applyMatrix4(t.portal.M);
      sunShadow.focus(focus);
      let steps = shadowSteps.get(v);
      if (!steps) shadowSteps.set(v, (steps = sunShadow.steps(v.scene)));
      for (const run of steps) run();
    }
    const nodes = d.computeNodes();
    if (nodes?.length) renderer.compute(nodes);
    renderer.setRenderTarget(d.far.sceneRT);
    renderer.setMRT(d.post.mrt);
    renderer.autoClear = true;
    renderer.render(v.scene, vcam);
    renderer.autoClear = false;
    if (!d.skyInWorld) renderer.render(v.sky.scene, vcam);
    renderer.setMRT(null);
    d.leave?.();
    for (const [, step] of farSteps) step();
    d.post.setPortal(out.texture);
    ms = performance.now() - t0;
  };

  return {
    vcam,
    out,
    place,
    run,
    /** Nothing shows through (no rift open onto a ready world). */
    off() {
      d.post.setPortal(null);
    },
    setSize(w: number, h: number) {
      d.far.setSize(w, h);
      out.setSize(w, h);
    },
    get oblique() {
      return oblique;
    },
    /** CPU time of the last run. */
    get ms() {
      return ms;
    },
  };
}

export type PortalPass = ReturnType<typeof createPortalPass>;
