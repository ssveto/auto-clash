/**
 * Node verification of the hazard visuals (no GPU needed): a single instanced mesh of combined
 * construction sites is built and synced, is grounded at the hazard's own height, faces down the
 * road, is large enough to read from the reveal distance, and hides inactive hazards.
 */
import assert from "node:assert/strict";
import test from "node:test";

import * as THREE from "three";

import type { Hazard } from "../src/gameplay/obstacles";
import { HazardView, buildSiteGeometry, HAZARD_FOOTPRINT } from "../src/render/hazard_view";

function hazard(partial: Partial<Hazard> & Pick<Hazard, "id" | "x" | "z">): Hazard {
  return { y: 0, yaw: 0, arc: 0, radius: 1.0, active: true, ...partial };
}

function instancedMeshes(scene: THREE.Scene): THREE.InstancedMesh[] {
  return scene.children.filter((child): child is THREE.InstancedMesh => {
    return (child as THREE.InstancedMesh).isInstancedMesh === true;
  });
}

test("the site geometry is big enough to see from the reveal distance", () => {
  const geometry = buildSiteGeometry();
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  assert.ok(box !== null);
  const size = new THREE.Vector3();
  box.getSize(size);
  // A ~1.9 m wide, ~1 m tall silhouette (not the earlier car-scale speck).
  assert.ok(size.x > 1.6, `site width ${size.x}`);
  assert.ok(size.y > 0.8, `site height ${size.y}`);
  assert.ok(size.z > 1.2, `site depth ${size.z}`);
  // The collision footprint covers the site.
  assert.ok(size.x <= HAZARD_FOOTPRINT.halfWidth * 2 + 0.15);
});

test("HazardView renders one combined site per hazard, grounded and turned to the road", () => {
  const scene = new THREE.Scene();
  const hazards: Hazard[] = [
    hazard({ id: 0, x: 0, z: 0, y: 1.5 }),
    hazard({ id: 1, x: 20, z: 5, y: 2, yaw: Math.PI / 2 }),
  ];
  const view = new HazardView(scene, hazards.length);
  view.sync(hazards);

  const meshes = instancedMeshes(scene);
  assert.equal(meshes.length, 1, "one draw call for the whole field");
  const sites = meshes[0];
  assert.equal(sites.count, hazards.length);

  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();

  sites.getMatrixAt(0, matrix);
  matrix.decompose(position, quaternion, scale);
  assert.equal(position.y, 1.5, "grounded at the hazard height");
  assert.equal(position.x, 0);
  assert.equal(position.z, 0);
  assert.ok(scale.x > 0.9);

  sites.getMatrixAt(1, matrix);
  matrix.decompose(position, quaternion, scale);
  assert.equal(position.x, 20);
  assert.equal(position.z, 5);
  assert.equal(position.y, 2);
  const expected = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 2, 0));
  assert.ok(quaternion.angleTo(expected) < 1e-6, "faces down the road");
});

test("HazardView hides inactive hazards", () => {
  const scene = new THREE.Scene();
  const view = new HazardView(scene, 1);
  view.sync([hazard({ id: 0, x: 0, z: 0, active: false })]);
  const [sites] = instancedMeshes(scene);
  const matrix = new THREE.Matrix4();
  sites.getMatrixAt(0, matrix);
  assert.equal(matrix.elements[0], 0);
});
