import { Box3, Group, Material, Mesh, MeshStandardMaterial, Object3D, Vector3 } from 'three';

/**
 * Pure logic for a real `.glb` bearing: finding its parts by node name, normalising its size and orientation, and moving the parts
 * apart for the scroll "explode". Only three.js core is imported (no loaders, no WebGL), so all of it is unit tested.
 *
 * Expected node names in `/models/bearing.glb` (case and separators are ignored, a name only has to CONTAIN a keyword):
 *   - outer ring:  `outer_ring`   (also: outer, exterior, outside)
 *   - inner ring:  `inner_ring`   (also: inner, interior, bore)
 *   - cage:        `cage`         (also: retainer, jaula, separador)
 *   - balls:       `ball_01`, `ball_02`... one node per ball (also: rolling, bola, esfera)
 *   - seals:       `seal_front`, `seal_back` (also: shield, sello). Hidden at rest, they fade in and slide out along the axis
 *                  while the explode runs, so the balls and the cage are visible in the hero.
 * Anything else stays where it is. A node's children belong to it, so a named group can hold several meshes.
 */
export type PartKind = 'outer' | 'inner' | 'cage' | 'balls' | 'seals';

/** Checked in this order: a cage called `cage_inner` is a cage, a `ball_outer` is a ball. */
const PART_PATTERNS: readonly [PartKind, RegExp][] = [
  ['seals', /seal|shield|sello/],
  ['cage', /cage|retainer|jaula|separador/],
  ['balls', /ball|rolling|bola|esfera/],
  ['inner', /inner|interior|bore/],
  ['outer', /outer|exterior|outside/],
];

export function classifyNode(name: string): PartKind | null {
  const key = name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  return PART_PATTERNS.find(([, re]) => re.test(key))?.[0] ?? null;
}

export type BearingParts = Record<PartKind, Object3D[]>;

/** Finds the top-most node of each part. Once a node is classified its descendants are not visited. */
export function findParts(root: Object3D): BearingParts {
  const parts: BearingParts = { outer: [], inner: [], cage: [], balls: [], seals: [] };
  const visit = (node: Object3D): void => {
    const kind = node === root ? null : classifyNode(node.name);
    if (kind) {
      parts[kind].push(node);
      return;
    }
    node.children.forEach(visit);
  };
  visit(root);
  return parts;
}

/** The explode needs at least both rings; without them it is switched off. */
export function canExplode(parts: BearingParts): boolean {
  return parts.outer.length > 0 && parts.inner.length > 0;
}

export interface NormalizedModel {
  /** Axis along +Y, centred on the origin, outer radius 1. Add this to the scene. */
  root: Group;
  /** The axis of the source model that was turned into +Y (0 = x, 1 = y, 2 = z): its shortest dimension. */
  sourceAxis: 0 | 1 | 2;
  /** Scale applied to the source model. */
  scale: number;
}

/**
 * Orients, centres and scales the model like the procedural bearing: rotation axis +Y, centred, outer radius 1 (so the camera
 * fit that was made for the procedural bearing stays right). A bearing is a short cylinder, so its shortest bounding-box
 * dimension is taken as the axis.
 */
export function normalizeBearing(source: Object3D): NormalizedModel {
  const pivot = new Group();
  pivot.add(source);
  const box = new Box3().setFromObject(pivot);
  const size = box.getSize(new Vector3());
  const dims = [size.x, size.y, size.z];
  const sourceAxis = dims.indexOf(Math.min(...dims)) as 0 | 1 | 2;
  if (sourceAxis === 0) pivot.rotation.z = Math.PI / 2;
  else if (sourceAxis === 2) pivot.rotation.x = -Math.PI / 2;

  const oriented = new Box3().setFromObject(pivot);
  const orientedSize = oriented.getSize(new Vector3());
  const radius = Math.max(orientedSize.x, orientedSize.z) / 2;
  const scale = radius > 0 ? 1 / radius : 1;
  const center = oriented.getCenter(new Vector3());
  pivot.scale.setScalar(scale);
  pivot.position.copy(center).multiplyScalar(-scale);

  const root = new Group();
  root.add(pivot);
  root.updateMatrixWorld(true);
  return { root, sourceAxis, scale };
}

/** True when the model's own material is not a textured PBR one, so the scene should replace it with its steel / brass. */
export function needsMaterialOverride(material: Material | Material[]): boolean {
  const list = Array.isArray(material) ? material : [material];
  return !list.some((m) => {
    if (!(m instanceof MeshStandardMaterial)) return false;
    return Boolean(m.map || m.normalMap || m.roughnessMap || m.metalnessMap);
  });
}

/** Every mesh below the given nodes. */
export function meshesOf(nodes: readonly Object3D[]): Mesh[] {
  const out: Mesh[] = [];
  nodes.forEach((n) => n.traverse((o) => o instanceof Mesh && out.push(o)));
  return out;
}

/** How far the parts move at full explosion (the same numbers as the procedural bearing). */
/** `ballSpread` is how far the balls (and the cage around them) move outward: 0 keeps them seated in the cage pockets, as in a real bearing. */
export const EXPLODE = { ringSpread: 0.85, innerFactor: 0.7, ballSpread: 0, sealTravel: 1.6, sealFadeFrom: 0.1, sealFadeTo: 0.4 } as const;

/** 0 below `from`, 1 above `to`, smooth in between. */
export function smoothstep(from: number, to: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/**
 * Moves the parts of a normalised model for the scroll explode: rings separate along the axis, the cage (and balls) spread
 * outward. Each part is re-parented (keeping its world transform) under a slot group at the origin, so the maths happens in the
 * model's own normalised space whatever the glTF node hierarchy was.
 */
export class ExplodeRig {
  readonly enabled: boolean;
  private readonly outerSlot = new Group();
  private readonly innerSlot = new Group();
  private readonly cageSlot = new Group();
  private readonly seals: { slot: Group; sign: number }[] = [];
  private readonly sealMaterials: Material[] = [];
  private readonly balls: { node: Object3D; base: Vector3; direction: Vector3; radius: number }[] = [];

  constructor(
    private readonly root: Group,
    parts: BearingParts,
  ) {
    this.enabled = canExplode(parts);
    if (!this.enabled) return;
    root.add(this.outerSlot, this.innerSlot, this.cageSlot);
    root.updateMatrixWorld(true);
    parts.outer.forEach((n) => this.outerSlot.attach(n));
    parts.inner.forEach((n) => this.innerSlot.attach(n));
    parts.cage.forEach((n) => this.cageSlot.attach(n));

    root.updateMatrixWorld(true);
    for (const node of parts.seals) {
      const sign = new Box3().setFromObject(node).getCenter(new Vector3()).y >= 0 ? 1 : -1;
      const slot = new Group();
      root.add(slot);
      slot.attach(node);
      this.seals.push({ slot, sign });
      for (const mesh of meshesOf([node])) {
        // each seal fades on its own material: transparent, no depth writes
        const clone = Array.isArray(mesh.material) ? mesh.material.map((m) => m.clone()) : mesh.material.clone();
        mesh.material = clone;
        for (const m of Array.isArray(clone) ? clone : [clone]) {
          m.transparent = true;
          m.depthWrite = false;
          this.sealMaterials.push(m);
        }
      }
    }
    this.apply(0);

    if (parts.balls.length === 1) {
      // balls merged into one node: it can only travel with the cage
      this.cageSlot.attach(parts.balls[0]);
    } else {
      root.updateMatrixWorld(true);
      for (const node of parts.balls) {
        const centre = new Box3().setFromObject(node).getCenter(new Vector3());
        const radial = new Vector3(centre.x, 0, centre.z);
        const radius = radial.length();
        this.root.attach(node);
        this.balls.push({ node, base: node.position.clone(), direction: radius > 1e-6 ? radial.divideScalar(radius) : new Vector3(), radius });
      }
    }
  }

  /** `progress` 0 (assembled) to 1 (apart). */
  apply(progress: number): void {
    if (!this.enabled) return;
    this.outerSlot.position.y = EXPLODE.ringSpread * progress;
    this.innerSlot.position.y = -EXPLODE.ringSpread * EXPLODE.innerFactor * progress;
    const k = 1 + EXPLODE.ballSpread * progress;
    this.cageSlot.scale.set(k, 1, k);
    // seals: hidden at rest (so the hero shows the balls), they fade in and slide out along the axis
    const sealOpacity = smoothstep(EXPLODE.sealFadeFrom, EXPLODE.sealFadeTo, progress);
    for (const m of this.sealMaterials) m.opacity = sealOpacity;
    for (const s of this.seals) {
      s.slot.visible = sealOpacity > 0.01;
      s.slot.position.y = s.sign * EXPLODE.sealTravel * progress;
    }
    for (const b of this.balls) {
      b.node.position.copy(b.base).addScaledVector(b.direction, b.radius * EXPLODE.ballSpread * progress);
    }
  }
}
