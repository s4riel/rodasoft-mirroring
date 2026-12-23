# Home hero: real bearing model (`/models/bearing.glb`)

The Home hero draws a 3D bearing with Three.js. Without any file it draws a **procedural** one (lathe rings, instanced balls, room lighting).
When `apps/web/public/models/bearing.glb` exists, the scene swaps it in; when `apps/web/public/models/env.hdr` exists it is used as the
lighting. Both are optional, independent, and lazy: a site without them downloads no loader code (only two tiny `HEAD` requests).

Code (`apps/web/src/app/shared/bearing-3d/`, used by the Home and the product page): `bearing-scene.ts` (`loadAssets`, `showModel`), `bearing-model-parts.ts` (node names, normalise, explode), `bearing-materials.ts`
(brushed steel / polished steel / brass, contact shadow), `bearing-model-loader.ts` (GLTF, Draco, meshopt, KTX2, HDR loaders).

## Files the client / design must provide

| File | Required | Notes |
|---|---|---|
| `apps/web/public/models/bearing.glb` | no | Optimised glTF binary, target **under about 1.5 MB**. See the naming and export steps below. |
| `apps/web/public/models/env.hdr` | no | Radiance HDR studio environment, 1k or 2k wide (about 1 to 3 MB). Poly Haven (CC0) has good studio HDRIs. Falls back to the built-in room lighting. |

The Draco and Basis decoders are **self-hosted**: `apps/web/project.json` copies them from `node_modules/three/examples/jsm/libs/` to
`/models/draco/` and `/models/basis/` at build and serve time. Nothing comes from a CDN. Meshopt needs no file (it is a small JS module).

## Node names the scene looks for

Case and separators are ignored; a node name only has to **contain** one of the keywords. A named node owns its children.

| Part | Name it | Also recognised |
|---|---|---|
| Outer ring | `outer_ring` | `outer`, `exterior`, `outside`, `seal`, `shield`, `sello` (seals move with the outer ring) |
| Inner ring | `inner_ring` | `inner`, `interior`, `bore` |
| Cage | `cage` | `retainer`, `jaula`, `separador` |
| Rolling elements | `ball_01`, `ball_02`, ... **one node per ball** | `rolling`, `bola`, `esfera` |

- Cage and ball keywords win over ring keywords (`cage_inner` is a cage).
- The **scroll explode** needs at least the two rings. Without them it is switched off and the bearing just spins.
- If all balls are merged into one node, they travel with the cage when it spreads (they cannot spread one by one).
- Anything unnamed stays where it is (and gets the brushed steel look if its material is plain).

## Orientation, size, units

Nothing to fix by hand: on load the model is **rotated so its shortest bounding-box axis is the rotation axis (+Y), centred on the
origin and scaled so the outer radius is 1** (the same as the procedural bearing, so the camera fit is unchanged). CAD millimetres,
metres or any other scale are fine. Keep the origin of each part anywhere: parts are re-parented keeping their world transform.

## Materials

A part keeps the model's own material when it is a PBR material with at least one texture (`map`, `normalMap`, `roughnessMap`,
`metalnessMap`). Otherwise the scene replaces it: brushed steel (anisotropy, streaked roughness) for the rings, polished steel for
the balls, brass for the cage. Engraving ("RODALASER", "6205-2RS", no third-party brand names) must come **from the model's own
textures / geometry** (the scene cannot guess the UV layout of an arbitrary model). Bake it as a normal map on the ring faces.

## Where to get a model (we do not download or buy anything)

- Manufacturer CAD downloads, usually STEP: SKF, NSK, Schaeffler (INA/FAG), NTN, Timken. They are free, but their terms and the
  trademark on the part usually **do not allow publishing the model or the brand name on a commercial site**. Ask the manufacturer,
  or use a generic 6205 without logos.
- Sketchfab / TurboSquid / CGTrader: buy or pick a model with a **commercial licence that allows web display and modification**.
- Model it ourselves from the STEP geometry of a generic 6205-2RS (all dimensions are standard: d 25, D 52, B 15 mm).
- Environment: Poly Haven, CC0 (no attribution needed).

Check before shipping: licence allows web use and redistribution of a derivative, no third-party trademarks visible, and the
file contains no embedded logos.

## Converting STEP / OBJ / FBX to an optimised `.glb`

1. **Blender**: import (STEP via a CAD-to-mesh step first, for example FreeCAD or CAD Exchanger, exporting OBJ/FBX).
   Name the objects as in the table above, apply transforms (Ctrl+A, All Transforms), merge duplicate vertices, check normals
   (Alt+N, Recalculate Outside), keep it **under about 150k triangles**. Smooth shading with a sensible auto-smooth angle (30 degrees).
2. Assign simple PBR materials (metal 1, roughness about 0.3) or none: the scene supplies steel and brass when they are plain.
3. **Export** File, Export, glTF 2.0 (.glb): Format glTF Binary, Include: Selected Objects, Transform: +Y Up, Geometry: Apply
   Modifiers, Normals on, UVs on (needed for the brushed streaks), Materials: Export, Compression: **off** (done in the next step),
   Animation off, Cameras and Lights off.
4. **Optimise** with glTF Transform:

   ```powershell
   npx @gltf-transform/cli optimize bearing.glb public-bearing.glb --compress draco --texture-compress webp --texture-size 2048
   ```

   Use `--compress meshopt` instead of `draco` for smoother precision on small parts (both are supported). Textures at most 2K;
   KTX2 is also supported (`--texture-compress ktx2`).
5. Check the size (**target under about 1.5 MB**), copy it to `apps/web/public/models/bearing.glb` and reload the Home.

## Cost (measured)

See the report that accompanied this change: with a model present the lazy chunk adds the GLTF, Draco, meshopt, KTX2 and RGBE
loaders plus the model file; without it nothing extra is downloaded.
