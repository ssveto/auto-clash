/**
 * The flat road layers (ground/streets/road/markings) must carry an increasing depth bias so they
 * do not z-fight at distance. `applyDepthLayers` is the host half of that fix; the converter spaces
 * them vertically.
 */
import assert from "node:assert/strict";
import test from "node:test";

import * as THREE from "three";

import { applyDepthLayers } from "../src/content/track_loader";

function meshWithName(name: string): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
  mesh.name = name;
  return mesh;
}

test("flat layers get an increasing depth bias", () => {
  const root = new THREE.Group();
  const ground = meshWithName("ground");
  const streets = meshWithName("streets");
  const road = meshWithName("road");
  const markings = meshWithName("markings");
  const other = meshWithName("building_walls");
  root.add(ground, streets, road, markings, other);

  applyDepthLayers(root);

  const bias = (mesh: THREE.Mesh): number => {
    const material = mesh.material as THREE.MeshBasicMaterial;
    assert.equal(material.polygonOffset, true, `${mesh.name} not offset`);
    return material.polygonOffsetUnits as number;
  };
  // Pushed furthest back (ground) to pulled forward (markings), road as the reference.
  assert.ok(bias(ground) > bias(streets), "ground behind streets");
  assert.ok(bias(streets) > bias(road), "streets behind road");
  assert.ok(bias(markings) < bias(road), "markings in front of road");
  assert.equal((other.material as THREE.MeshBasicMaterial).polygonOffset, false, "unknown untouched");
});
