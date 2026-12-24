import { describe, expect, it } from "vitest";
import { BLANK, flatness } from "../harness/blank.ts";

function image(width: number, height: number, paint: (x: number, y: number) => [number, number, number, number]) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.set(paint(x, y), (y * width + x) * 4);
  return { width, height, data };
}

describe("spotting a storyboard that was never painted", () => {
  it("calls one flat colour blank", () => {
    expect(flatness(image(200, 100, () => [255, 255, 255, 255]))).toBe(1);
  });
  it("calls a transparent picture blank, whatever colours it hides", () => {
    expect(flatness(image(200, 100, (x) => [x, 0, 0, 0]))).toBe(1);
  });
  it("does not call one small line of text blank", () => {
    const line = image(1000, 600, (x, y) => (y > 20 && y < 32 && x > 20 && x < 120 && x % 3 === 0 ? [20, 20, 20, 255] : [255, 255, 255, 255]));
    expect(flatness(line)).toBeLessThan(BLANK);
  });
});
