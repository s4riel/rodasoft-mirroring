import { BoxGeometry, Box3, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, Texture, Vector3 } from 'three';
import { canExplode, classifyNode, EXPLODE, ExplodeRig, findParts, meshesOf, needsMaterialOverride, normalizeBearing, smoothstep } from './bearing-model-parts';

function box(name: string, size: [number, number, number], at: [number, number, number] = [0, 0, 0]): Mesh {
  const m = new Mesh(new BoxGeometry(...size), new MeshBasicMaterial());
  m.name = name;
  m.position.set(...at);
  return m;
}

/** A bearing-like model whose axis is Z (as many CAD exports are), 40 wide, 12 thick, with a named ring pair, a cage and 4 balls. */
function sampleModel(axis: 'z' | 'y' = 'z'): Group {
  const g = new Group();
  const dims = (d: number, t: number): [number, number, number] => (axis === 'z' ? [d, d, t] : [d, t, d]);
  const at = (x: number, z: number): [number, number, number] => (axis === 'z' ? [x, z, 0] : [x, 0, z]);
  g.add(box('Outer_Ring', dims(40, 12)), box('Inner_Ring', dims(20, 12)), box('Cage', dims(30, 4)));
  g.add(box('Ball_01', dims(6, 6), at(15, 0)), box('Ball_02', dims(6, 6), at(-15, 0)), box('Ball_03', dims(6, 6), at(0, 15)), box('Ball_04', dims(6, 6), at(0, -15)));
  return g;
}

describe('classifyNode', () => {
  it.each([
    ['Outer_Ring', 'outer'],
    ['outer ring.001', 'outer'],
    ['Seal_Left', 'seals'],
    ['seal_back', 'seals'],
    ['InnerRing', 'inner'],
    ['Bore', 'inner'],
    ['Cage', 'cage'],
    ['Jaula', 'cage'],
    ['Ball_07', 'balls'],
    ['RollingElement_3', 'balls'],
    ['Esfera4', 'balls'],
  ])('%s is %s', (name, kind) => expect(classifyNode(name)).toBe(kind));

  it('prefers the cage and the balls over a ring keyword', () => {
    expect(classifyNode('cage_inner')).toBe('cage');
    expect(classifyNode('ball_outer')).toBe('balls');
  });

  it('ignores unknown names', () => {
    expect(classifyNode('Mesh_12')).toBeNull();
    expect(classifyNode('')).toBeNull();
  });
});

describe('findParts', () => {
  it('collects the top-most node of each part', () => {
    const model = sampleModel();
    const parts = findParts(model);
    expect(parts.outer.map((n) => n.name)).toEqual(['Outer_Ring']);
    expect(parts.inner.map((n) => n.name)).toEqual(['Inner_Ring']);
    expect(parts.cage.map((n) => n.name)).toEqual(['Cage']);
    expect(parts.balls).toHaveLength(4);
    expect(parts.seals).toEqual([]);
    expect(canExplode(parts)).toBe(true);
  });

  it('does not descend into a classified node and finds parts under unnamed groups', () => {
    const outer = new Group();
    outer.name = 'outer_ring';
    outer.add(box('inner_detail', [1, 1, 1]));
    const wrapper = new Group();
    wrapper.add(outer);
    const parts = findParts(new Group().add(wrapper));
    expect(parts.outer).toEqual([outer]);
    expect(parts.inner).toEqual([]);
  });

  it('cannot explode without both rings', () => {
    const g = new Group();
    g.add(box('Cage', [1, 1, 1]), box('Ball_1', [1, 1, 1]));
    expect(canExplode(findParts(g))).toBe(false);
  });
});

describe('normalizeBearing', () => {
  it.each(['z', 'y'] as const)('puts a model with axis %s on +Y, centred, outer radius 1', (axis) => {
    const { root, sourceAxis } = normalizeBearing(sampleModel(axis));
    expect(sourceAxis).toBe(axis === 'z' ? 2 : 1);
    const size = new Box3().setFromObject(root).getSize(new Vector3());
    expect(size.x).toBeCloseTo(2, 5); // diameter 2 = radius 1
    expect(size.z).toBeCloseTo(2, 5);
    expect(size.y).toBeCloseTo(12 / 20, 5); // 12 thick over a 40 diameter
    const centre = new Box3().setFromObject(root).getCenter(new Vector3());
    expect(centre.length()).toBeLessThan(1e-6);
  });

  it('centres a model that was far from the origin', () => {
    const model = sampleModel('y');
    model.position.set(500, -80, 12);
    const { root } = normalizeBearing(model);
    expect(new Box3().setFromObject(root).getCenter(new Vector3()).length()).toBeLessThan(1e-6);
  });
});

describe('needsMaterialOverride', () => {
  it('overrides plain or untextured materials', () => {
    expect(needsMaterialOverride(new MeshBasicMaterial())).toBe(true);
    expect(needsMaterialOverride(new MeshStandardMaterial({ metalness: 1 }))).toBe(true);
  });
  it('keeps textured PBR materials', () => {
    expect(needsMaterialOverride(new MeshStandardMaterial({ normalMap: new Texture() }))).toBe(false);
    expect(needsMaterialOverride([new MeshBasicMaterial(), new MeshStandardMaterial({ map: new Texture() })])).toBe(false);
  });
});

describe('ExplodeRig seals', () => {
  function withSeals() {
    const g = sampleModel('y');
    g.add(box('seal_front', [36, 1, 36], [0, 6, 0]), box('seal_back', [36, 1, 36], [0, -6, 0]));
    const { root } = normalizeBearing(g);
    const parts = findParts(root);
    return { rig: new ExplodeRig(root, parts), parts, root };
  }
  const opacityOf = (n: Object3D) => ((n as Mesh).material as MeshBasicMaterial).opacity;

  it('hides the seals at rest and brings them in, sliding apart, as the explode runs', () => {
    const { rig, parts, root } = withSeals();
    const [front, back] = parts.seals;
    expect(front.parent?.visible).toBe(false);
    expect(opacityOf(front)).toBe(0);
    rig.apply(1);
    root.updateMatrixWorld(true);
    expect(front.parent?.visible).toBe(true);
    expect(opacityOf(front)).toBe(1);
    const cy = (n: Object3D) => new Box3().setFromObject(n).getCenter(new Vector3()).y;
    expect(Math.sign(cy(front))).not.toBe(Math.sign(cy(back)));
    expect(Math.abs(cy(front))).toBeGreaterThan(EXPLODE.sealTravel * 0.9);
  });

  it('does not share the seal material with other parts', () => {
    const { parts } = withSeals();
    expect((parts.seals[0] as Mesh).material).not.toBe((parts.outer[0] as Mesh).material);
  });
});

describe('smoothstep', () => {
  it('is 0 before, 1 after and smooth between', () => {
    expect(smoothstep(0.1, 0.4, 0)).toBe(0);
    expect(smoothstep(0.1, 0.4, 1)).toBe(1);
    expect(smoothstep(0.1, 0.4, 0.25)).toBeCloseTo(0.5, 6);
  });
});

describe('meshesOf', () => {
  it('lists every mesh below the nodes', () => {
    const g = new Group();
    g.add(box('a', [1, 1, 1]), new Object3D().add(box('b', [1, 1, 1])));
    expect(meshesOf([g])).toHaveLength(2);
  });
});

describe('ExplodeRig', () => {
  function rig(): { rig: ExplodeRig; parts: ReturnType<typeof findParts>; root: Group } {
    const { root } = normalizeBearing(sampleModel('z'));
    const parts = findParts(root);
    return { rig: new ExplodeRig(root, parts), parts, root };
  }
  const centreY = (n: Object3D) => new Box3().setFromObject(n).getCenter(new Vector3()).y;
  const radius = (n: Object3D) => {
    const c = new Box3().setFromObject(n).getCenter(new Vector3());
    return Math.hypot(c.x, c.z);
  };

  it('keeps everything assembled at progress 0', () => {
    const { rig: r, parts } = rig();
    const before = parts.balls.map(radius);
    r.apply(0);
    expect(parts.balls.map(radius)).toEqual(before);
    expect(centreY(parts.outer[0])).toBeCloseTo(0, 6);
  });

  it('separates the rings along the axis and keeps the balls seated in the cage at progress 1', () => {
    const { rig: r, parts, root } = rig();
    const before = radius(parts.balls[0]);
    const cageWidth = new Box3().setFromObject(parts.cage[0]).getSize(new Vector3()).x;
    r.apply(1);
    root.updateMatrixWorld(true);
    expect(centreY(parts.outer[0])).toBeCloseTo(EXPLODE.ringSpread, 6);
    expect(centreY(parts.inner[0])).toBeCloseTo(-EXPLODE.ringSpread * EXPLODE.innerFactor, 6);
    expect(radius(parts.balls[0])).toBeCloseTo(before * (1 + EXPLODE.ballSpread), 5);
    const box = new Box3().setFromObject(parts.cage[0]).getSize(new Vector3());
    expect(box.x).toBeCloseTo(cageWidth * (1 + EXPLODE.ballSpread), 5);
  });

  it('is disabled (a no-op) when the model has no separable rings', () => {
    const g = new Group();
    g.add(box('Mesh_1', [4, 1, 4]));
    const { root } = normalizeBearing(g);
    const r = new ExplodeRig(root, findParts(root));
    expect(r.enabled).toBe(false);
    expect(() => r.apply(1)).not.toThrow();
  });
});
