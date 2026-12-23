import { DataTexture, EquirectangularReflectionMapping, LinearFilter, Object3D, WebGLRenderer } from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

/**
 * Loads the optional real assets (`/models/bearing.glb`, `/models/env.hdr`). This file (and the three.js loaders it pulls in) is only
 * imported after the scene found one of the files with a HEAD request, so a site without a `.glb` never downloads any loader code. Decoders are self-hosted: Draco and Basis files are
 * copied from `node_modules/three` to `/models/draco/` and `/models/basis/` at build time (see `apps/web/project.json`).
 */
/** Loads and parses the bearing `.glb` (Draco, meshopt and KTX2 textures supported). Returns the glTF scene root. */
export async function loadBearingModel(renderer: WebGLRenderer, url: string): Promise<Object3D> {
  const draco = new DRACOLoader().setDecoderPath('/models/draco/');
  const ktx2 = new KTX2Loader().setTranscoderPath('/models/basis/').detectSupport(renderer);
  const loader = new GLTFLoader().setDRACOLoader(draco).setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder);
  try {
    const gltf = await loader.loadAsync(url);
    return gltf.scene;
  } finally {
    draco.dispose();
    ktx2.dispose();
  }
}

/** Loads the Radiance `.hdr` environment as an equirectangular texture (the scene turns it into a PMREM). */
export async function loadHdrEnvironment(url: string): Promise<DataTexture> {
  const texture = await new RGBELoader().loadAsync(url);
  texture.mapping = EquirectangularReflectionMapping;
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  return texture;
}
