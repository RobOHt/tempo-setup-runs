import { describe, expect, it } from "vitest";
import { arrange, bounds, fitView, MAX_ZOOM, MIN_ZOOM, zoomAt } from "../site/src/view.ts";

const size = { width: 900, height: 600 };

describe("the canvas window", () => {
  it("fits a box inside the window and centres it", () => {
    const box = { x: 200, y: -100, width: 4000, height: 1000 };
    const view = fitView(box, size);
    const left = box.x * view.k + view.x;
    const right = (box.x + box.width) * view.k + view.x;
    const top = box.y * view.k + view.y;
    const bottom = (box.y + box.height) * view.k + view.y;
    expect(left).toBeGreaterThan(0);
    expect(right).toBeLessThan(size.width);
    expect(left).toBeCloseTo(size.width - right);
    expect(top).toBeCloseTo(size.height - bottom);
  });

  it("never enlarges a small picture", () => {
    expect(fitView({ x: 0, y: 0, width: 50, height: 40 }, size).k).toBe(1);
  });

  it("keeps the point under the cursor still while zooming", () => {
    const view = { x: -340, y: 80, k: 0.4 };
    const at = { x: 512, y: 233 };
    const world = (now: typeof view) => [(at.x - now.x) / now.k, (at.y - now.y) / now.k];
    const next = zoomAt(view, 1.7, at);
    expect(next.k).toBeCloseTo(0.68);
    expect(world(next)[0]).toBeCloseTo(world(view)[0]);
    expect(world(next)[1]).toBeCloseTo(world(view)[1]);
  });

  it("stops at its limits, still around the cursor", () => {
    const at = { x: 10, y: 20 };
    expect(zoomAt({ x: 0, y: 0, k: 1 }, 1e6, at).k).toBe(MAX_ZOOM);
    expect(zoomAt({ x: 0, y: 0, k: 1 }, 1e-6, at).k).toBe(MIN_ZOOM);
  });
});

describe("arranging pictures", () => {
  const pictures = [1.4, 0.7, 1.9, 1, 1.2, 2.4, 0.9, 1.5, 1.1, 1.6, 0.8, 1.3].map((ratio) => ({ width: 1000, height: 1000 / ratio }));

  it("keeps every picture's proportions and overlaps none", () => {
    const placed = arrange(pictures, 1.35);
    expect(placed).toHaveLength(12);
    placed.forEach((frame, index) => expect(frame.width / frame.height).toBeCloseTo(pictures[index].width / pictures[index].height));
    for (const a of placed)
      for (const b of placed)
        if (a !== b)
          expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true);
  });

  it("goes wide in a wide window and tall in a tall one", () => {
    const shape = (aspect: number) => {
      const box = bounds(arrange(pictures, aspect));
      return box.width / box.height;
    };
    expect(shape(2)).toBeGreaterThan(shape(0.6));
  });

  it("copes with nothing to show", () => {
    expect(arrange([], 1.5)).toEqual([]);
    expect(bounds([])).toEqual({ x: 0, y: 0, width: 1, height: 1 });
  });
});
