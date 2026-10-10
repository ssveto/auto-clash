/**
 * Combat items: pads, pickup, edge-triggered use, projectiles, hits and shields — all pure, so it
 * runs in Node. Also covers pad placement from a track `aiPath`.
 */
import assert from "node:assert/strict";
import test from "node:test";

import {
  defaultItemsConfig,
  Items,
  pickupPadsFromPath,
  type ItemPlayerState,
} from "../src/gameplay/items";

const DT = 1 / 60;

function player(x: number, z: number, use = false, forwardX = 0, forwardZ = -1): ItemPlayerState {
  return { x, z, forwardX, forwardZ, use };
}

test("a pad is picked up, goes dark, then re-arms", () => {
  const items = new Items([{ x: 0, z: 0 }], 1, {
    ...defaultItemsConfig(),
    padRespawnSeconds: 1,
  });
  const first = items.update(DT, [player(0, 0)]);
  assert.equal(first.pickups.length, 1);
  assert.equal(items.heldItem(0), first.pickups[0].item);
  assert.equal(items.pads[0].active, false);

  // A second car cannot take the dark pad.
  assert.equal(items.update(DT, [player(0, 0)]).pickups.length, 0);

  // It re-arms after the respawn window.
  for (let i = 0; i < 70; i += 1) {
    items.update(DT, [player(100, 100)]);
  }
  assert.equal(items.pads[0].active, true);
});

test("use is edge-triggered, not held", () => {
  const items = new Items([{ x: 0, z: 0 }], 1);
  items.update(DT, [player(0, 0)]); // deterministic first pickup: shield
  assert.equal(items.heldItem(0), "shield");

  const press = items.update(DT, [player(0, 0, true)]);
  assert.equal(press.uses.length, 1);
  assert.equal(items.hasShield(0), true);

  const held = items.update(DT, [player(0, 0, true)]);
  assert.equal(held.uses.length, 0, "holding the button does not fire again");
});

test("a front shot spawns a projectile and shoves whoever it hits", () => {
  // Two pads, three cars: P0 takes the shield, P1 the shot, P2 is the victim.
  const items = new Items([{ x: 0, z: 0 }, { x: 100, z: 0 }], 3);
  items.update(DT, [player(0, 0), player(100, 0), player(200, 0)]);
  assert.equal(items.heldItem(0), "shield");
  assert.equal(items.heldItem(1), "shot");

  // P1 fires straight down -Z; P2 sits 8 m ahead (outside the spawn-step hit radius).
  const fire = items.update(DT, [player(0, 0), player(100, 0, true), player(100, -8)]);
  assert.equal(fire.uses.length, 1);
  assert.equal(items.projectiles.length, 1);

  let hit = null;
  for (let i = 0; i < 12 && hit === null; i += 1) {
    const update = items.update(DT, [player(0, 0), player(100, 0), player(100, -8)]);
    if (update.hits.length > 0) hit = update.hits[0];
  }
  assert.ok(hit, "the shot connected");
  assert.equal(hit.target, 2);
  assert.ok(Math.hypot(hit.impulseX, hit.impulseZ) > 0, "a shove impulse was produced");
  assert.equal(items.projectiles.length, 0, "the shot is consumed");
});

test("a shield absorbs a hit instead of shoving", () => {
  const items = new Items([{ x: 0, z: 0 }, { x: 100, z: 0 }], 2);
  items.update(DT, [player(0, 0), player(100, 0)]); // P0 shield, P1 shot
  items.update(DT, [player(0, 0, true), player(100, 0)]); // P0 raises the shield
  assert.equal(items.hasShield(0), true);

  // P1 fires at the shielded P0, who has moved in front (the hit lands on the firing step).
  const fire = items.update(DT, [player(100, -3), player(100, 0, true)]);
  let hits = fire.hits.length;
  let blocks = fire.shieldBlocks.length;
  for (let i = 0; i < 12; i += 1) {
    const update = items.update(DT, [player(100, -3), player(100, 0)]);
    hits += update.hits.length;
    blocks += update.shieldBlocks.length;
  }
  assert.equal(hits, 0, "the shield absorbed the shot");
  assert.equal(blocks, 1, "the block is reported for a flash effect");
  assert.equal(items.hasShield(0), false, "the shield was consumed");
});

test("a projectile expires after its lifetime", () => {
  const items = new Items([{ x: 0, z: 0 }, { x: 100, z: 0 }], 2);
  items.update(DT, [player(0, 0), player(100, 0)]); // P1 takes the shot
  items.update(DT, [player(0, 0), player(100, 0, true)]); // P1 fires into the distance
  assert.equal(items.projectiles.length, 1);
  for (let i = 0; i < 150; i += 1) {
    items.update(DT, [player(0, 0), player(100, 0)]);
  }
  assert.equal(items.projectiles.length, 0);
});

test("an oil slick is dropped behind the car and slips a follower", () => {
  const items = new Items([{ x: 0, z: 0 }, { x: 100, z: 0 }, { x: 200, z: 0 }], 3);
  items.update(DT, [player(0, 0), player(100, 0), player(200, 0)]); // shield, shot, oil
  assert.equal(items.heldItem(2), "oil");

  // P2 drops it behind (forward is -Z, so behind is +Z).
  items.update(DT, [player(0, 0), player(100, 0), player(200, 0, true)]);
  assert.equal(items.slicks.length, 1);
  assert.ok(Math.abs(items.slicks[0].z - 2.6) < 1e-6);
  assert.equal(items.slicks[0].owner, 2);

  // The owner never slips on their own slick.
  assert.equal(items.update(DT, [player(0, 0), player(100, 0), player(200, 2.6)]).slips.length, 0);

  // A follower driving over it slips, once, then waits out the cooldown.
  const slip = items.update(DT, [player(0, 0), player(200, 2.6), player(200, 0)]);
  assert.equal(slip.slips.length, 1);
  assert.equal(slip.slips[0].target, 1);
  assert.ok(slip.slips[0].gripScale < 1, "the grip is cut");
  assert.equal(items.update(DT, [player(0, 0), player(200, 2.6), player(200, 0)]).slips.length, 0);
});

test("a slick expires after its lifetime", () => {
  const items = new Items([{ x: 0, z: 0 }, { x: 100, z: 0 }, { x: 200, z: 0 }], 3);
  items.update(DT, [player(0, 0), player(100, 0), player(200, 0)]);
  items.update(DT, [player(0, 0), player(100, 0), player(200, 0, true)]); // P2 drops oil
  assert.equal(items.slicks.length, 1);
  for (let i = 0; i < 60 * 9; i += 1) {
    items.update(DT, [player(0, 0), player(100, 0), player(200, 0)]);
  }
  assert.equal(items.slicks.length, 0);
});

test("the nitro item is picked up and used (reported, no world effect)", () => {
  // Four pads, four cars: the deterministic order is shield, shot, oil, nitro.
  const pads = [0, 100, 200, 300].map((x) => ({ x, z: 0 }));
  const items = new Items(pads, 4);
  items.update(DT, [player(0, 0), player(100, 0), player(200, 0), player(300, 0)]);
  assert.equal(items.heldItem(3), "nitro");

  const use = items.update(DT, [player(0, 0), player(100, 0), player(200, 0), player(300, 0, true)]);
  assert.equal(use.uses.length, 1);
  assert.equal(use.uses[0].player, 3);
  assert.equal(use.uses[0].item, "nitro");
  assert.equal(items.heldItem(3), null, "the item is consumed on use");

  // Nitro has no in-world side effects here — the host turns the use event into a boost.
  assert.equal(items.projectiles.length, 0);
  assert.equal(items.slicks.length, 0);
  assert.equal(items.hasShield(3), false);
});

test("pickup pads spread along the path and alternate sides", () => {
  const square = {
    closed: true,
    points: [
      { x: 0, z: 0 },
      { x: 100, z: 0 },
      { x: 100, z: 100 },
      { x: 0, z: 100 },
    ],
  };
  const pads = pickupPadsFromPath(square, 4, 2.4);
  assert.equal(pads.length, 4);
  const close = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;
  assert.ok(close(pads[0].x, 50) && close(pads[0].z, 2.4), "first pad, one side, off the start line");
  assert.ok(close(pads[1].x, 102.4) && close(pads[1].z, 50), "second pad, other side");
  assert.ok(close(pads[2].x, 50) && close(pads[2].z, 97.6), "third pad, back to the first side");
});

test("pickupPadsFromPath degrades gracefully", () => {
  assert.deepEqual(pickupPadsFromPath({ closed: true, points: [] }, 4), []);
  assert.deepEqual(pickupPadsFromPath({ closed: false, points: [{ x: 0, z: 0 }] }, 4), []);
  assert.deepEqual(pickupPadsFromPath({ closed: true, points: [{ x: 0, z: 0 }, { x: 0, z: 0 }] }, 4), []);
});
