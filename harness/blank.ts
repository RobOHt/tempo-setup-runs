import { readFileSync } from "node:fs";
import { PNG } from "pngjs";

/**
 * How much of a picture is one flat colour, from 0 to 1. A storyboard that
 * failed to paint is a single colour from edge to edge, whatever its size.
 */
export function flatness(png: { width: number; height: number; data: Uint8Array }): number {
  const counts = new Map<number, number>();
  const total = png.width * png.height;
  if (total === 0) return 1;
  let most = 0;
  for (let index = 0; index < total * 4; index += 4) {
    const { data } = png;
    // Fully transparent pixels are the same nothing, whatever colour they hold.
    const key = data[index + 3] === 0 ? 0 : ((data[index] << 24) | (data[index + 1] << 16) | (data[index + 2] << 8) | data[index + 3]) >>> 0;
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    if (count > most) most = count;
  }
  return most / total;
}

/** Nothing was painted. The limit leaves room for a stray antialiased edge. */
export const BLANK = 0.9995;

export const flatnessOf = (path: string): number => flatness(PNG.sync.read(readFileSync(path)));
