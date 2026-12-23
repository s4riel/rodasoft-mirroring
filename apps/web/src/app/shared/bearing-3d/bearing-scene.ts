import {
  ACESFilmicToneMapping,
  DoubleSide,
  BufferGeometry,
  CylinderGeometry,
  DirectionalLight,
  Group,
  InstancedMesh,
  LatheGeometry,
  MathUtils,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  Object3D,
  PerspectiveCamera,
  PMREMGenerator,
  PointLight,
  Quaternion,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  Texture,
  TorusGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { applyBearingMaterials, contactShadow } from './bearing-materials';
import { ballAngle, BEARING, ProfileRun, innerRingRuns, outerRingRuns } from './bearing-model';
import { ExplodeRig, findParts, normalizeBearing } from './bearing-model-parts';

const MODEL_URL = '/models/bearing.glb';
const ENV_URL = '/models/env.hdr';

/** True when the URL answers 200 with something that is not an HTML page (a dev server may serve index.html for a missing file). */
async function assetExists(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { method: 'HEAD' });
    return res.ok && !(res.headers.get('content-type') ?? '').includes('text/html');
  } catch {
    return false;
  }
}

const LATHE_SEGMENTS = 128;
/** Angle between the bearing axis and the view direction (the mockup tilt). */
const TILT = (32 * Math.PI) / 180;
/** The idle spin keeps going this long after the last input (or the first frame); then the render loop sleeps. */
const IDLE_SPIN_MS = 4000;
/** Pixel ratio cap: the bearing is smooth shaded geometry, more than 1.5x only costs fill rate. */
const MAX_DPR = 1.5;
/** Closest camera distance: on a wide canvas the bearing fills the height. */
const CAMERA_DISTANCE = 4.2;
/** Half-width the camera must always see (outer radius plus room for the sway and the exploded balls). */
const FIT_HALF_WIDTH = 1.15;
/** How far the rings separate along the axis and how far the balls move outward at full explosion. */
const RING_SPREAD = 0.85;
const BALL_SPREAD = 0.75;
/** The whole bearing shrinks by this much at full explosion: the spread (seals travel up to 1.6) would otherwise leave the canvas. */
const EXPLODE_SHRINK = 0.4;

function latheFromRuns(runs: readonly ProfileRun[]): BufferGeometry {
  const parts = runs.map((run) => new LatheGeometry(run.map(([r, y]) => new Vector2(r, y)), LATHE_SEGMENTS));
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged;
}

/**
 * The procedural bearing scene: lathe rings with a raceway groove and chamfers, instanced balls and a cage, chrome-like physical
 * materials lit by a PMREM room environment, ACES tone mapping and a transparent background. Owns every GPU resource and releases
 * them in `dispose()`. Driven from outside through `setPointer`, `setExplode` and `resize`.
 *
 * `loadAssets()` swaps the procedural bearing for `/models/bearing.glb` (and the room lighting for `/models/env.hdr`) when those files
 * exist; if they are missing or fail to load the procedural bearing simply stays. See `docs/plans/store/bearing-model.md`.
 */
export class BearingScene {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(28, 1, 0.1, 50);
  private readonly tilt = new Group();
  private readonly spin = new Group();
  private readonly outerRing: Mesh;
  private readonly innerRing: Mesh;
  private readonly cage = new Group();
  private readonly balls: InstancedMesh;
  private readonly disposables: { dispose(): void }[] = [];
  /** Geometry and materials of the procedural bearing, freed as soon as a real model replaces it. */
  private readonly proceduralDisposables: { dispose(): void }[] = [];
  private modelRoot: Object3D | null = null;
  private rig: ExplodeRig | null = null;
  private disposed = false;

  private raf = 0;
  private last = 0;
  private running = false;
  private paused = false;
  private activeUntil = 0;
  private sway = 0;
  private pointer = new Vector2();
  private pointerSmooth = new Vector2();
  private explodeTarget = 0;
  private explode = 0;
  private readonly staticFrame: boolean;
  private envTarget: { dispose(): void } | null = null;

  constructor(canvas: HTMLCanvasElement, options: { animate: boolean }) {
    this.staticFrame = !options.animate;
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_DPR));

    const pmrem = new PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    const envTarget = pmrem.fromScene(room, 0.04);
    this.scene.environment = envTarget.texture;
    pmrem.dispose();
    room.dispose();
    this.disposables.push(envTarget);
    this.envTarget = envTarget;

    const steel = new MeshPhysicalMaterial({ color: 0xb4bac2, metalness: 1, roughness: 0.3, envMapIntensity: 1.05, clearcoat: 0.25, clearcoatRoughness: 0.3, side: DoubleSide });
    const ballSteel = new MeshPhysicalMaterial({ color: 0xd5d9de, metalness: 1, roughness: 0.18, envMapIntensity: 1.2 });
    const cageSteel = new MeshPhysicalMaterial({ color: 0x8c9096, metalness: 1, roughness: 0.38, envMapIntensity: 1 });
    this.proceduralDisposables.push(steel, ballSteel, cageSteel);

    const outerGeo = latheFromRuns(outerRingRuns());
    const innerGeo = latheFromRuns(innerRingRuns());
    const ballGeo = new SphereGeometry(BEARING.ballRadius, 48, 32);
    const railGeo = new TorusGeometry(BEARING.pitchRadius, 0.016, 12, 96);
    const bridgeGeo = new CylinderGeometry(0.02, 0.02, 0.15, 10);
    this.proceduralDisposables.push(outerGeo, innerGeo, ballGeo, railGeo, bridgeGeo);

    this.outerRing = new Mesh(outerGeo, steel);
    this.innerRing = new Mesh(innerGeo, steel);

    this.balls = new InstancedMesh(ballGeo, ballSteel, BEARING.ballCount);
    this.proceduralDisposables.push(this.balls);

    // cage: two thin rails and a bridge between each pair of balls
    for (const y of [0.062, -0.062]) {
      const rail = new Mesh(railGeo, cageSteel);
      rail.rotation.x = Math.PI / 2;
      rail.position.y = y;
      this.cage.add(rail);
    }
    const bridges = new InstancedMesh(bridgeGeo, cageSteel, BEARING.ballCount);
    const m = new Matrix4();
    const q = new Quaternion();
    for (let i = 0; i < BEARING.ballCount; i++) {
      const a = ballAngle(i) + Math.PI / BEARING.ballCount;
      m.compose(new Vector3(Math.cos(a) * BEARING.pitchRadius, 0, Math.sin(a) * BEARING.pitchRadius), q, new Vector3(1, 1, 1));
      bridges.setMatrixAt(i, m);
    }
    this.cage.add(bridges);
    this.proceduralDisposables.push(bridges);

    this.spin.add(this.outerRing, this.innerRing, this.balls, this.cage);
    this.tilt.rotation.order = 'YXZ';
    this.tilt.add(this.spin);
    this.scene.add(this.tilt);

    const key = new DirectionalLight(0xffffff, 2.2);
    key.position.set(-3, 4, 5);
    const rim = new PointLight(0xff2d2d, 14, 12, 2);
    rim.position.set(3, -2, 3);
    this.scene.add(key, rim);

    this.camera.position.set(0, 0, CAMERA_DISTANCE);
    this.applyPose(0);
    this.updateBalls();
  }

  /**
   * Looks for the optional real assets and swaps them in. Resolves `true` when a real model is now showing. Never throws: a
   * missing or broken file leaves the procedural bearing in place. The loader code is only downloaded when a file exists.
   */
  async loadAssets(options: { environment: boolean } = { environment: true }): Promise<boolean> {
    try {
      const [hasModel, hasEnv] = await Promise.all([assetExists(MODEL_URL), options.environment ? assetExists(ENV_URL) : false]);
      if ((!hasModel && !hasEnv) || this.disposed) return false;
      const loaders = await import('./bearing-model-loader');
      if (hasEnv) {
        try {
          const hdr = await loaders.loadHdrEnvironment(ENV_URL);
          if (this.disposed) return false;
          const pmrem = new PMREMGenerator(this.renderer);
          const target = pmrem.fromEquirectangular(hdr);
          pmrem.dispose();
          hdr.dispose();
          this.envTarget?.dispose();
          this.envTarget = target;
          this.disposables.push(target);
          this.scene.environment = target.texture;
        } catch {
          // keep the room lighting
        }
      }
      if (hasModel) {
        const root = await loaders.loadBearingModel(this.renderer, MODEL_URL);
        if (this.disposed) return false;
        this.showModel(root);
        return true;
      }
    } catch {
      // keep the procedural bearing
    }
    if (!this.disposed) this.renderFrame();
    return false;
  }

  /** Replaces the procedural bearing with a loaded model: normalised, re-materialled where needed and wired to the explode. */
  private showModel(source: Object3D): void {
    const { root } = normalizeBearing(source);
    const parts = findParts(root);
    const meshes: Mesh[] = [];
    root.traverse((o) => o instanceof Mesh && meshes.push(o));
    const materials = applyBearingMaterials(parts, meshes);
    this.disposables.push(...materials.disposables);
    this.rig = new ExplodeRig(root, parts);

    this.spin.remove(this.outerRing, this.innerRing, this.balls, this.cage);
    this.proceduralDisposables.splice(0).forEach((d) => d.dispose());
    this.spin.add(root);
    this.modelRoot = root;

    const shadow = contactShadow();
    this.disposables.push(...shadow.disposables);
    this.scene.add(shadow.mesh);

    this.applyPose(this.sway);
    this.renderFrame();
    this.wake();
  }

  resize(width: number, height: number): void {
    if (!width || !height) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    // the field of view is vertical: on a canvas taller than it is wide, back the camera off so the bearing also fits the width
    const halfFovTan = Math.tan(MathUtils.degToRad(this.camera.fov / 2));
    this.camera.position.z = Math.max(CAMERA_DISTANCE, FIT_HALF_WIDTH / (halfFovTan * this.camera.aspect));
    this.camera.updateProjectionMatrix();
    this.renderFrame();
  }

  /** Pointer position over the stage, each axis in -1..1. Wakes the loop; it sleeps again once the pose has settled. */
  setPointer(x: number, y: number): void {
    this.pointer.set(x, y);
    this.wake();
  }

  /** Scroll "explode" progress, 0 (assembled) to 1 (apart). */
  setExplode(progress: number): void {
    this.explodeTarget = Math.min(1, Math.max(0, progress));
    // a still scene (reduced motion) jumps to the pose instead of easing into it
    if (this.staticFrame) {
      this.explode = this.explodeTarget;
      this.applyPose(this.sway);
      if (!this.modelRoot) this.updateBalls();
      this.renderFrame();
      return;
    }
    this.wake();
  }

  /**
   * Render on demand: the loop only runs while something changes (the idle spin for a short while after any input, the pointer
   * smoothing or the explode easing). When all of that has settled it stops by itself and nothing is drawn until the next `wake()`.
   */
  wake(): void {
    if (this.staticFrame || this.paused) return;
    this.activeUntil = performance.now() + IDLE_SPIN_MS;
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  /** Off-screen or hidden tab: stop drawing entirely. */
  pause(): void {
    this.paused = true;
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  /** Back on screen: draw one frame and let the loop run for the idle window. */
  resume(): void {
    this.paused = false;
    if (this.staticFrame) {
      this.renderFrame();
      return;
    }
    this.wake();
  }

  dispose(): void {
    this.disposed = true;
    this.pause();
    this.proceduralDisposables.forEach((d) => d.dispose());
    this.modelRoot?.traverse(disposeNode);
    this.disposables.forEach((d) => d.dispose());
    this.scene.environment = null;
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  private readonly tick = (now: number): void => {
    if (!this.running) return;
    const dt = Math.min((now - this.last) / 1000, 0.1);
    this.last = now;
    const spinning = now < this.activeUntil;
    if (spinning) this.spin.rotation.y += dt * 0.22;
    this.pointerSmooth.lerp(this.pointer, 1 - Math.exp(-dt * 4));
    this.explode += (this.explodeTarget - this.explode) * (1 - Math.exp(-dt * 6));
    this.sway = Math.sin(this.spin.rotation.y * 1.6) * 0.08;
    this.applyPose(this.sway);
    if (!this.modelRoot) this.updateBalls();
    this.renderFrame();

    const settled = this.pointerSmooth.distanceToSquared(this.pointer) < 1e-6 && Math.abs(this.explodeTarget - this.explode) < 1e-3;
    if (spinning || !settled) {
      this.raf = requestAnimationFrame(this.tick);
    } else {
      this.running = false; // nothing moves any more: sleep until the next wake()
    }
  };

  private applyPose(sway: number): void {
    // the axis points at the camera, leaned by TILT; a slow sway and the pointer parallax move it a little
    this.tilt.rotation.x = Math.PI / 2 - TILT + this.pointerSmooth.y * 0.14;
    this.tilt.rotation.y = -0.42 + sway + this.pointerSmooth.x * 0.2;
    this.tilt.rotation.z = 0.12;
    const e = this.explode;
    this.spin.scale.setScalar(1 - EXPLODE_SHRINK * e);
    if (this.modelRoot) {
      this.rig?.apply(e);
      return;
    }
    this.outerRing.position.y = RING_SPREAD * e;
    this.innerRing.position.y = -RING_SPREAD * 0.7 * e;
    this.cage.scale.setScalar(1 + BALL_SPREAD * e);
  }

  private updateBalls(): void {
    const m = new Matrix4();
    const o = new Object3D();
    const r = BEARING.pitchRadius * (1 + BALL_SPREAD * this.explode);
    for (let i = 0; i < BEARING.ballCount; i++) {
      const a = ballAngle(i);
      o.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
      o.updateMatrix();
      m.copy(o.matrix);
      this.balls.setMatrixAt(i, m);
    }
    this.balls.instanceMatrix.needsUpdate = true;
  }

  private renderFrame(): void {
    this.renderer.render(this.scene, this.camera);
  }
}

/** Frees the GPU resources of a loaded model node. */
function disposeNode(node: Object3D): void {
  if (!(node instanceof Mesh)) return;
  node.geometry.dispose();
  const materials = Array.isArray(node.material) ? node.material : [node.material];
  for (const m of materials) {
    for (const value of Object.values(m)) if (value instanceof Texture) value.dispose();
    m.dispose();
  }
}
