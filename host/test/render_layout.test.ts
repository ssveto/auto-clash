/**
 * Split-screen layout maths (`render/renderer.ts`): the cell fractions the HUD anchors its panels
 * to and the scissored viewport rectangles the renderer draws into. Pure functions, but nothing was
 * covering them — and a wrong cell or rect silently misplaces a player's whole viewport.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { gridRects, screenCells, type ViewRect } from "../src/render/renderer.js";

function overlaps(a: ViewRect, b: ViewRect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

test("screenCells tiles the full screen for 1..4 views and never returns fewer than asked", () => {
  for (const count of [1, 2, 3, 4]) {
    const cells = screenCells(count);
    assert.equal(cells.length, count, `${count} views`);
    // Fractional area of the cells sums to the whole screen.
    const area = cells.reduce((sum, cell) => sum + (cell.right - cell.left) * (cell.top - cell.bottom), 0);
    assert.ok(Math.abs(area - 1) < 1e-9, `${count} views cover the screen (area ${area})`);
    for (const cell of cells) {
      assert.ok(cell.left >= 0 && cell.top <= 1 && cell.right <= 1 && cell.bottom >= 0);
      assert.ok(cell.right > cell.left && cell.top > cell.bottom, "cell has a positive size");
    }
  }
  // More views than cells falls back to the 4-up grid (the grid holds 4 cars).
  assert.equal(screenCells(7).length, 4);
});

test("gridRects fills the canvas exactly at scale 1 and centres a trimmed view", () => {
  const width = 1280;
  const height = 577;
  const rects = gridRects(4, width, height, 1);
  assert.equal(rects.length, 4);

  // Scale 1: the four rects tile the canvas with no gap and no overlap.
  const area = rects.reduce((sum, rect) => sum + rect.width * rect.height, 0);
  assert.ok(Math.abs(area - width * height) < 1e-6, `area ${area}`);
  for (let i = 0; i < rects.length; i += 1) {
    const rect = rects[i];
    assert.ok(rect.x >= -1e-9 && rect.y >= -1e-9);
    assert.ok(rect.x + rect.width <= width + 1e-9, "stays inside the canvas (x)");
    assert.ok(rect.y + rect.height <= height + 1e-9, "stays inside the canvas (y)");
    for (let j = i + 1; j < rects.length; j += 1) {
      assert.ok(!overlaps(rect, rects[j]), `rects ${i} and ${j} overlap`);
    }
  }

  // Scaled down: each rect keeps its cell's size fraction and is centred inside that cell.
  const half = gridRects(4, width, height, 0.5);
  for (let i = 0; i < half.length; i += 1) {
    assert.ok(Math.abs(half[i].width - rects[i].width * 0.5) < 1e-9);
    assert.ok(Math.abs(half[i].height - rects[i].height * 0.5) < 1e-9);
    assert.ok(Math.abs(half[i].x - (rects[i].x + rects[i].width * 0.25)) < 1e-9, `centred x (${i})`);
    assert.ok(Math.abs(half[i].y - (rects[i].y + rects[i].height * 0.25)) < 1e-9, `centred y (${i})`);
  }
});

test("gridRects gives one view the whole canvas", () => {
  const rects = gridRects(1, 800, 600, 1);
  assert.equal(rects.length, 1);
  assert.deepEqual(rects[0], { x: 0, y: 0, width: 800, height: 600 });
});

test("gridRects stacks two views vertically (each half the height, full width)", () => {
  const rects = gridRects(2, 1000, 400, 1);
  assert.deepEqual(rects[0], { x: 0, y: 200, width: 1000, height: 200 });
  assert.deepEqual(rects[1], { x: 0, y: 0, width: 1000, height: 200 });
});
