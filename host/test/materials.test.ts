/**
 * Guard the served track.glb's baked building materials. GLTFLoader decodes textures through the
 * DOM (ImageBitmap), which Node lacks, so this inspects the GLB structure directly instead — the
 * browser bench is what proves three.js actually loads and renders it.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const TRACK_ID = process.env.TRACK_ID ?? "race_track";
const CONTENT = new URL(`../content/${TRACK_ID}/`, import.meta.url);
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

interface Glb {
  json: {
    nodes: Array<{ name: string; mesh?: number }>;
    meshes: Array<{ primitives: Array<{ attributes: Record<string, number>; material: number }> }>;
    materials: Array<{
      pbrMetallicRoughness?: { baseColorTexture?: { index: number } };
      emissiveTexture?: { index: number };
      emissiveFactor?: number[];
    }>;
    accessors: Array<{ componentType: number; count: number; type: string }>;
    bufferViews: Array<{ byteOffset: number; byteLength: number }>;
    images?: Array<{ bufferView: number; mimeType: string }>;
  };
  bin: Buffer;
}

function parseGlb(path: URL): Glb {
  const data = readFileSync(path);
  assert.equal(data.subarray(0, 4).toString("ascii"), "glTF", "not a GLB");
  const jsonLength = data.readUInt32LE(12);
  const json = JSON.parse(data.subarray(20, 20 + jsonLength).toString("utf8"));
  const binStart = 20 + jsonLength + 8; // skip the BIN chunk header
  return { json, bin: data.subarray(binStart) };
}

function meshByName(glb: Glb, name: string) {
  const node = glb.json.nodes.find((entry) => entry.name === name);
  assert.ok(node && node.mesh !== undefined, `no mesh node "${name}"`);
  return glb.json.meshes[node.mesh as number].primitives[0];
}

const glb = parseGlb(new URL("track.glb", CONTENT));

test(`${TRACK_ID} building_walls carry colours, UVs and a matte window texture`, () => {
  const walls = meshByName(glb, "building_walls");
  const attributes = walls.attributes;
  for (const key of ["POSITION", "NORMAL", "TEXCOORD_0", "COLOR_0"]) {
    assert.ok(attributes[key] !== undefined, `walls missing ${key}`);
  }
  const position = glb.json.accessors[attributes.POSITION];
  const uv = glb.json.accessors[attributes.TEXCOORD_0];
  const colour = glb.json.accessors[attributes.COLOR_0];
  assert.equal(uv.type, "VEC2");
  assert.equal(colour.type, "VEC4");
  assert.equal(uv.count, position.count);
  assert.equal(colour.count, position.count);

  const material = glb.json.materials[walls.material];
  assert.ok(
    material.pbrMetallicRoughness?.baseColorTexture,
    "walls need a base-colour window texture",
  );
  assert.equal(material.emissiveTexture, undefined, "walls must not glow");
});

test(`${TRACK_ID} facade texture is an embedded PNG`, () => {
  assert.ok(glb.json.images && glb.json.images.length > 0, "no embedded image");
  const image = glb.json.images[0];
  assert.equal(image.mimeType, "image/png");
  const view = glb.json.bufferViews[image.bufferView];
  const bytes = glb.bin.subarray(view.byteOffset, view.byteOffset + view.byteLength);
  assert.ok(bytes.subarray(0, 4).equals(PNG_MAGIC), "embedded texture is not a PNG");
});

test(`${TRACK_ID} building_roofs are flat-coloured and untextured`, () => {
  const roofs = meshByName(glb, "building_roofs");
  assert.ok(roofs.attributes.COLOR_0 !== undefined, "roofs need vertex colours");
  assert.ok(roofs.attributes.TEXCOORD_0 === undefined, "roofs need no UVs");
  const material = glb.json.materials[roofs.material];
  assert.equal(
    material.pbrMetallicRoughness?.baseColorTexture,
    undefined,
    "roofs must not be textured",
  );
});
