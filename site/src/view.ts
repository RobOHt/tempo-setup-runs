// The arithmetic behind the canvas, kept apart from React so it can be tested.

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Frame extends Box {
  id: string;
  title?: string;
  note?: string;
  src: string;
  alt: string;
  href?: string;
}

export interface View {
  x: number;
  y: number;
  k: number;
}

export const MIN_ZOOM = 0.03;
export const MAX_ZOOM = 4;

/** The smallest box around every frame, with room above for its label. */
export function bounds(frames: Box[]): Box {
  if (frames.length === 0) return { x: 0, y: 0, width: 1, height: 1 };
  const left = Math.min(...frames.map((frame) => frame.x));
  const top = Math.min(...frames.map((frame) => frame.y));
  const right = Math.max(...frames.map((frame) => frame.x + frame.width));
  const bottom = Math.max(...frames.map((frame) => frame.y + frame.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Centres a box in the window, as large as it fits, never above actual size. */
export function fitView(box: Box, size: { width: number; height: number }, margin = 36): View {
  const pad = Math.min(margin, size.width * 0.08, size.height * 0.08);
  const k = Math.min(1, (size.width - pad * 2) / box.width, (size.height - pad * 2) / box.height);
  return {
    k,
    x: (size.width - box.width * k) / 2 - box.x * k,
    y: (size.height - box.height * k) / 2 - box.y * k,
  };
}

/** Zooms by a factor while the point under the cursor stays where it is. */
export function zoomAt(view: View, factor: number, at: { x: number; y: number }): View {
  const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.k * factor));
  const ratio = k / view.k;
  return { k, x: at.x - (at.x - view.x) * ratio, y: at.y - (at.y - view.y) * ratio };
}

/**
 * Lays pictures out in columns, each one going under the shortest column so
 * far. The number of columns is the one whose shape is closest to the window's.
 */
export function arrange<T extends { width: number; height: number }>(
  pictures: T[],
  aspect: number,
  { column = 1000, gap = 150 } = {},
): (T & Box)[] {
  let best: { placed: (T & Box)[]; miss: number } | null = null;
  for (let columns = 1; columns <= Math.min(6, pictures.length); columns += 1) {
    const heights = new Array<number>(columns).fill(0);
    const placed = pictures.map((picture) => {
      const slot = heights.indexOf(Math.min(...heights));
      const height = (picture.height * column) / picture.width;
      const frame = { ...picture, x: slot * (column + gap), y: heights[slot], width: column, height };
      heights[slot] += height + gap;
      return frame;
    });
    const box = bounds(placed);
    const miss = Math.abs(Math.log(box.width / box.height / aspect));
    if (!best || miss < best.miss) best = { placed, miss };
  }
  return best?.placed ?? [];
}
