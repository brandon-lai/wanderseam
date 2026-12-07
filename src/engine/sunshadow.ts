import * as THREE from "three/webgpu";
import { T, type N } from "./paint";

// Real sun shadows for everything that can move or that stands near the player: the
// walker, rocks and props. (The tree stays analytic, in shadow.ts: it is still, and its
// dappled canopy is a density, not a surface.) Our materials are unlit node materials
// that do their own painterly light, so this is an explicit pass rather than three's
// light shadows.
//
// Each frame, casters are drawn into a depth map from an orthographic sun camera framed
// on a window around a focus point (the player). A second, cheap pass then turns the
// depth map into a ground visibility mask: one texel per ground point, the ground's own
// height looked up, nine compare taps. Ground receivers (terrain per fragment, grass and
// flowers per vertex, at the point where their sun ray meets the ground) read that mask
// with plain filtering, which the vertex stage can do and a depth compare can't. Solid
// receivers (the figure, rocks, wood) compare against the depth map directly.
//
// Both grids are snapped to whole texels in light space, so as the window follows the
// player a shadow edge stays put on the ground instead of crawling.

export const SHADOW_LAYER = 1;

export type SunShadowOpts = {
  /** Depth map texels per side. */
  size?: number;
  /** Ground mask texels per side. */
  maskSize?: number;
  /** Half-width of the ground window, metres. */
  extent?: number;
  /** Ground height at a world xz, for the mask pass. */
  heightAt: (xz: N) => N;
};

export type SunShadow = ReturnType<typeof createSunShadow>;

export function createSunShadow(renderer: THREE.WebGPURenderer, sunDir: THREE.Vector3, opts: SunShadowOpts) {
  const size = opts.size ?? 2048;
  const maskSize = opts.maskSize ?? 1024;
  const Em = opts.extent ?? 30;
  // The depth map's half-width: the mask window's ground footprint plus ground heights
  // seen along the slanted sun, with a margin (see the frame below).
  const Es = Em * 1.12;
  const reach = 220; // metres from the window toward the sun that casters may stand

  // Light frame: r is horizontal across the sun, a is horizontal toward the sun's
  // azimuth, and up is the depth map's vertical, at right angles to L and r. Each world
  // has its own sun (setSun()).
  const L = new THREE.Vector3();
  const r = new THREE.Vector3();
  const a = new THREE.Vector3();
  const up = new THREE.Vector3();
  const frame = (dir: THREE.Vector3) => {
    L.copy(dir).normalize();
    r.set(L.z, 0, -L.x).normalize();
    a.set(L.x, 0, L.z).normalize();
    up.crossVectors(L, r).normalize();
  };
  frame(sunDir);
  // A window of ±Em along r covers ±Em of the map. Along a, ±Em of ground spans
  // ±Em·sin(elevation) of the map, plus ±Δh·cos(elevation) for ground Δh above or below
  // the focus; Es = 1.12·Em leaves room for about ±10 m of relief at the default size.

  const depth = new THREE.DepthTexture(size, size);
  depth.compareFunction = THREE.LessEqualCompare;
  depth.minFilter = THREE.LinearFilter; // hardware 2×2 PCF on every compare tap
  depth.magFilter = THREE.LinearFilter;
  depth.name = "sun-shadow-depth";
  const rt = new THREE.RenderTarget(size, size, { depthBuffer: true, generateMipmaps: false, format: THREE.RedFormat });
  rt.depthTexture = depth;

  const mask = new THREE.RenderTarget(maskSize, maskSize, {
    type: THREE.HalfFloatType,
    format: THREE.RedFormat,
    depthBuffer: false,
    generateMipmaps: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  mask.texture.name = "sun-shadow-ground";

  const camera = new THREE.OrthographicCamera(-Es, Es, Es, -Es, 1, reach + 200);
  camera.layers.set(SHADOW_LAYER);
  camera.up.copy(up);
  camera.coordinateSystem = renderer.coordinateSystem;
  camera.updateProjectionMatrix();

  const u = {
    matrix: T.uniform(new THREE.Matrix4()),
    /** The mask window's centre (world xz). */
    center: T.uniform(new THREE.Vector2()),
    r: T.uniform(new THREE.Vector2(r.x, r.z)),
    a: T.uniform(new THREE.Vector2(a.x, a.z)),
  };
  const texel = (2 * Es) / size;
  const maskTexel = (2 * Em) / maskSize;
  // Depth runs linearly over the camera's near..far; a few centimetres of bias.
  const bias = -0.05 / (camera.far - camera.near);

  /** Shadow-map coordinates for a world point: uv and the receiver's depth. */
  const coord = (p: N) => {
    const c = u.matrix.mul(T.vec4(p, 1));
    return { uv: T.vec2(c.x, T.float(1).sub(c.y)), z: c.z.add(bias) };
  };
  const tap = (uv: N, z: N) => T.texture(depth, uv).compare(z);

  // The ground mask: each texel is a ground point in the window, compared in a 3×3 grid a
  // texel apart (each tap filtered 2×2), for a soft edge about 12 cm wide.
  const maskQuad = (() => {
    const st = T.screenUV.sub(0.5).mul(2 * Em);
    const xz = u.center.add(u.r.mul(st.x)).add(u.a.mul(st.y));
    const y = opts.heightAt(xz);
    const { uv, z } = coord(T.vec3(xz.x, y.add(0.02), xz.y));
    let sum: N = T.float(0);
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) sum = sum.add(tap(uv.add(T.vec2(i * 1.2, j * 1.2).div(size)), z));
    const m = new THREE.MeshBasicNodeMaterial();
    m.fragmentNode = T.vec4(sum.div(9), 0, 0, 1);
    m.depthTest = false;
    m.depthWrite = false;
    return new THREE.QuadMesh(m);
  })();

  /** Sun visibility on the ground at a world xz from the mask (1 outside the window). */
  const ground = (xz: N): N => {
    const d = xz.sub(u.center);
    const uv = T.vec2(T.dot(d, u.r), T.dot(d, u.a)).div(2 * Em).add(0.5);
    const edge = T.max(T.abs(uv.x.sub(0.5)), T.abs(uv.y.sub(0.5)));
    const inside = T.float(1).sub(T.smoothstep(0.44, 0.5, edge));
    // A cubic B-spline from four bilinear taps, not one bilinear tap: the receivers sharpen
    // the mask (shapeShadow), and bilinear's isolines step at the 6 cm texel, so the
    // figure's shadow read blocky at the feet.
    const tc = uv.mul(maskSize).sub(0.5);
    const f = T.fract(tc);
    const b = T.floor(tc);
    const f2 = f.mul(f);
    const f3 = f2.mul(f);
    const w0 = T.vec2(1).sub(f).pow(3).div(6);
    const w1 = f3.mul(3).sub(f2.mul(6)).add(4).div(6);
    const w2 = f2.sub(f3).mul(3).add(f.mul(3)).add(1).div(6);
    const w3 = f3.div(6);
    const g0 = w0.add(w1);
    const g1 = w2.add(w3);
    const p0 = b.sub(0.5).add(w1.div(g0)).div(maskSize);
    const p1 = b.add(1.5).add(w3.div(g1)).div(maskSize);
    const tx = (x: N, y: N) => T.texture(mask.texture, T.vec2(x, y)).r;
    const cubic = g0.y
      .mul(g0.x.mul(tx(p0.x, p0.y)).add(g1.x.mul(tx(p1.x, p0.y))))
      .add(g1.y.mul(g0.x.mul(tx(p0.x, p1.y)).add(g1.x.mul(tx(p1.x, p1.y)))));
    return T.mix(T.float(1), cubic, inside);
  };

  /** Sun visibility at a solid surface point, compared against the depth map (fragment only). */
  const at = (p: N, n: N): N => {
    // Push the point out along its normal by a texel and a half, so a lit face never
    // shadows itself.
    const { uv, z } = coord(p.add(n.mul(texel * 1.5)));
    let sum: N = tap(uv, z);
    for (const [i, j] of [
      [0.9, 0.9],
      [-0.9, 0.9],
      [0.9, -0.9],
      [-0.9, -0.9],
    ])
      sum = sum.add(tap(uv.add(T.vec2(i, j).div(size)), z));
    const inside = T.step(T.max(T.abs(uv.x.sub(0.5)), T.abs(uv.y.sub(0.5))), 0.499);
    return T.mix(T.float(1), sum.div(5), inside);
  };

  const depthMaterial = new THREE.MeshBasicNodeMaterial();
  depthMaterial.colorWrite = false;
  depthMaterial.side = THREE.DoubleSide;
  depthMaterial.name = "sun-shadow-caster";

  /** Make a mesh cast: a twin sharing its geometry (and skeleton, or instances), on the shadow layer only. */
  const cast = (mesh: THREE.Mesh) => {
    let twin: THREE.Mesh;
    if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
      const sm = mesh as THREE.SkinnedMesh;
      const t = new THREE.SkinnedMesh(sm.geometry, depthMaterial);
      t.bind(sm.skeleton, sm.bindMatrix);
      twin = t;
    } else if ((mesh as THREE.InstancedMesh).isInstancedMesh) {
      const im = mesh as THREE.InstancedMesh;
      const t = new THREE.InstancedMesh(im.geometry, depthMaterial, im.count);
      t.instanceMatrix = im.instanceMatrix;
      // Its bounds as made (props.ts), or the first shadow pass would work them out.
      if (im.boundingSphere) t.boundingSphere = im.boundingSphere.clone();
      twin = t;
    } else twin = new THREE.Mesh(mesh.geometry, depthMaterial);
    twin.name = `${mesh.name}:caster`;
    twin.layers.set(SHADOW_LAYER);
    // Culled against the sun camera, so only casters in the window and up-sun of it draw.
    // (A skinned mesh's bounds don't follow its pose, and the walker is always in view.)
    twin.frustumCulled = !(mesh as THREE.SkinnedMesh).isSkinnedMesh;
    mesh.add(twin);
    return twin;
  };

  const focusAt = new THREE.Vector3(Number.NaN, 0, 0);
  /** Turn the light frame to another world's sun; the next focus() re-frames the camera. */
  const setSun = (dir: THREE.Vector3) => {
    frame(dir);
    camera.up.copy(up);
    u.r.value.set(r.x, r.z);
    u.a.value.set(a.x, a.z);
    focusAt.set(Number.NaN, 0, 0);
  };
  /** Centre the window on a world point, snapped to texels. Returns true if it moved. */
  const focus = (p: THREE.Vector3) => {
    const sr = Math.round(p.dot(r) / texel) * texel;
    const su = Math.round(p.dot(up) / texel) * texel;
    const sl = p.dot(L);
    const next = new THREE.Vector3().addScaledVector(r, sr).addScaledVector(up, su).addScaledVector(L, sl);
    const mr = Math.round(p.dot(r) / maskTexel) * maskTexel;
    const ma = Math.round(p.dot(a) / maskTexel) * maskTexel;
    u.center.value.set(r.x * mr + a.x * ma, r.z * mr + a.z * ma);
    if (next.equals(focusAt)) return false;
    focusAt.copy(next);
    camera.position.copy(next).addScaledVector(L, reach);
    camera.lookAt(next);
    camera.updateMatrixWorld();
    // Shadow-map space: clip space to [0, 1] uv and depth (WebGPU's depth is already 0..1).
    const B =
      camera.coordinateSystem === THREE.WebGPUCoordinateSystem
        ? new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 1, 0, 0, 0, 0, 1)
        : new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    u.matrix.value.copy(B).multiply(camera.projectionMatrix).multiply(camera.matrixWorldInverse);
    return true;
  };

  /** Draw the casters into the shadow map. */
  const casters = (scene: THREE.Scene) => {
    renderer.setMRT(null);
    renderer.setRenderTarget(rt);
    renderer.autoClear = true;
    renderer.render(scene, camera);
    renderer.autoClear = false;
  };
  /** Rebuild the ground mask from the shadow map. */
  const rebuildMask = () => {
    renderer.setMRT(null);
    renderer.setRenderTarget(mask);
    renderer.autoClear = false;
    maskQuad.render(renderer);
  };
  /**
   * Both passes, as two frame steps. The bench drains the GPU between steps, not inside
   * one, so as one step the mask pass began while the casters were still drawing and the
   * bench charged their overlap twice: 0.61 ms against 0.27 live.
   */
  const steps = (scene: THREE.Scene): [() => void, () => void] => [() => casters(scene), rebuildMask];
  /** Builds the casters' shaders for the shadow map's pass (the caller shows them all). */
  const compile = (scene: THREE.Scene) => {
    renderer.setMRT(null);
    renderer.setRenderTarget(rt);
    return renderer.compileAsync(scene, camera);
  };

  return { ground, at, cast, focus, setSun, steps, compile, camera, texel, extent: Em };
}
