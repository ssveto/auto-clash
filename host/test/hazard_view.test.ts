/**
 * Node verification of the hazard visuals (no GPU needed): the instanced meshes are built and
 * synced into the scene, hazards are grounded at their own height, cones come in a triangle
 * cluster per spot and the barricade is oriented by the road heading.
 */
import assert from "node:assert/strict";
import test from "node:test";

import * as THREE from "three";

import type { Hazard } from "../src/gameplay/obstacles";
import { HazardView } from "../src/render/hazard_view";

function hazard(partial: Partial<Hazard> & Pick<Hazard, "id" | "type" | "x" | "z">): Hazard {
  return { y: 0, yaw: 0, arc: 0, radius: 0.45, active: true, ...partial };
}

function instancedMeshes(scene: THREE.Scene): THREE.InstancedMesh[] {
  return scene.children.filter((child): child is THREE.InstancedMesh => {
    return (child as THREE.InstancedMesh).isInstancedMesh === true;
  });
}

test("HazardView grounds hazards and lays cones out in a triangle", () => {
  const scene = new THREE.Scene();
  const hazards: Hazard[] = [
    hazard({ id: 0, type: "cone", x: 0, z: 0, y: 1.5 }),
    hazard({ id: 1, type: "construction", x: 20, z: 5, y: 2, yaw: Math.PI / 2 }),
  ];
  const view = new HazardView(scene, 1, 1);
  view.sync(hazards);

  const [cones, barriers] = instancedMeshes(scene);
  assert.ok(cones !== undefined && barriers !== undefined);
  // Three cones per cone hazard.
  assert.equal(cones.count, 3);
  assert.equal(barriers.count, 1);

  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  let minX = Infinity;
  let maxX = -Infinity;
  for (let i = 0; i < cones.count; i += 1) {
    cones.getMatrixAt(i, matrix);
    matrix.decompose(position, quaternion, scale);
    // Grounded at the hazard's own height (base of the cone geometry sits on y = 0).
    assert.equal(position.y, 1.5);
    // Clustered within ~0.3 m of the spot centre.
    assert.ok(Math.abs(position.x) < 0.3 && Math.abs(position.z) < 0.3);
    assert.ok(scale.x > 0.9, "active cone is visible");
    minX = Math.min(minX, position.x);
    maxX = Math.max(maxX, position.x);
  }
  // A triangle spreads across the lateral axis, not a single point.
  assert.ok(maxX - minX > 0.3);

  barriers.getMatrixAt(0, matrix);
  matrix.decompose(position, quaternion, scale);
  assert.equal(position.x, 20);
  assert.equal(position.z, 5);
  assert.equal(position.y, 2);
  // Orientation follows the road heading.
  const expected = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 2, 0));
  assert.ok(quaternion.angleTo(expected) < 1e-6);
});

test("HazardView hides inactive hazards", () => {
  const scene = new THREE.Scene();
  const view = new HazardView(scene, 1, 1);
  view.sync([
    hazard({ id: 0, type: "cone", x: 0, z: 0, active: false }),
    hazard({ id: 1, type: "construction", x: 0, z: 0, active: false }),
  ]);
  const [cones, barriers] = instancedMeshes(scene);
  const matrix = new THREE.Matrix4();
  for (const mesh of [cones, barriers]) {
    for (let i = 0; i < mesh.count; i += 1) {
      mesh.getMatrixAt(i, matrix);
      assert.equal(matrix.elements[0], 0);
    }
  }
});
