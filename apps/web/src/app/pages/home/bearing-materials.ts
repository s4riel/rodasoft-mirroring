import {
  CanvasTexture,
  Color,
  DoubleSide,
  LinearFilter,
  Material,
  Object3D,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  PlaneGeometry,
  RepeatWrapping,
  Texture,
  SRGBColorSpace,
} from 'three';
import { BearingParts, meshesOf, needsMaterialOverride } from './bearing-model-parts';

/**
 * Materials for a loaded `.glb` bearing. A model that already ships textured PBR materials keeps them (`needsMaterialOverride`
 * is false); otherwise each part gets one of these: brushed steel for the rings, polished steel for the balls, brass for the cage.
 */
export interface BearingMaterialSet {
  /** Everything created here, to dispose later. */
  disposables: { dispose(): void }[];
}

/** Fine horizontal streaks: a grayscale texture used as roughness variation (read from the green channel). Browser only. */
function brushedRoughnessMap(): Texture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, size, size);
    for (let y = 0; y < size; y++) {
      const v = 110 + Math.floor(Math.random() * 36);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(0, y, size, 1);
    }
  }
  const tex = new CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.repeat.set(3, 3);
  return tex;
}

function replaceMaterial(nodes: readonly Object3D[], make: () => Material, force: boolean): void {
  for (const mesh of meshesOf(nodes)) {
    if (!force && !needsMaterialOverride(mesh.material)) continue;
    mesh.material = make();
  }
}

/**
 * Applies brushed steel / polished steel / brass to the parts whose own material is not already a textured PBR one.
 * Meshes outside the named parts (seals, shields, anything unnamed) are treated as part of the rings.
 */
export function applyBearingMaterials(parts: BearingParts, all: Mesh[]): BearingMaterialSet {
  const disposables: { dispose(): void }[] = [];
  const track = <T extends Material>(m: T): T => {
    disposables.push(m);
    return m;
  };
  const roughness = brushedRoughnessMap();
  disposables.push(roughness);

  const brushed = track(
    new MeshPhysicalMaterial({
      color: new Color(0xc2c7ce),
      metalness: 1,
      roughness: 0.34,
      roughnessMap: roughness,
      anisotropy: 0.65,
      anisotropyRotation: 0,
      envMapIntensity: 1.15,
      clearcoat: 0.12,
      clearcoatRoughness: 0.4,
      side: DoubleSide, // CAD / lathe exports often have inconsistent face winding on the rings
    }),
  );
  const polished = track(new MeshPhysicalMaterial({ color: new Color(0xe2e6ea), metalness: 1, roughness: 0.1, envMapIntensity: 1.3, clearcoat: 0.3, clearcoatRoughness: 0.08 }));
  const brass = track(new MeshPhysicalMaterial({ color: new Color(0xc8963e), metalness: 1, roughness: 0.32, envMapIntensity: 1.1, anisotropy: 0.4 }));

  replaceMaterial(parts.outer, () => brushed, false);
  replaceMaterial(parts.inner, () => brushed, false);
  replaceMaterial(parts.balls, () => polished, false);
  replaceMaterial(parts.cage, () => brass, false);

  // meshes that belong to no named part still need a metal look when they are plain
  const named = new Set<Mesh>([...parts.outer, ...parts.inner, ...parts.balls, ...parts.cage].flatMap((n) => meshesOf([n])));
  for (const mesh of all) {
    if (!named.has(mesh) && needsMaterialOverride(mesh.material)) mesh.material = brushed;
  }
  return { disposables };
}

/** A soft elliptical contact shadow, a flat plane facing the camera that sits under the bearing, above the CSS pedestal. */
export function contactShadow(): { mesh: Mesh; disposables: { dispose(): void }[] } {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(0,0,0,0.7)');
    g.addColorStop(0.5, 'rgba(0,0,0,0.25)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = LinearFilter;
  const geometry = new PlaneGeometry(2.8, 2.8);
  const material = new MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, toneMapped: false });
  const mesh = new Mesh(geometry, material);
  mesh.scale.y = 0.3; // squashed into an ellipse
  mesh.position.set(0, -1.12, -0.3);
  mesh.renderOrder = -1;
  return { mesh, disposables: [texture, geometry, material] };
}
