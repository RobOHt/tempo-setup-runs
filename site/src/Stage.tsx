import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { bounds, fitView, zoomAt } from "./view.ts";
import type { Frame, View } from "./view.ts";

interface Props {
  frames: Frame[];
  label: string;
  onOpen?: (id: string) => void;
  children?: ReactNode;
}

const DRAG_START = 5;

/**
 * A canvas you can drag and zoom, like the one these pictures come from.
 * One finger still scrolls the page up and down. A pinch, ctrl and the wheel,
 * or the buttons zoom.
 */
export function Stage({ frames, label, onOpen, children }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 0 });
  const [moved, setMoved] = useState(false);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef({ active: false, far: 0 });

  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const watcher = new ResizeObserver(measure);
    watcher.observe(element);
    return () => watcher.disconnect();
  }, []);

  // Follow the window until the reader takes hold of the canvas.
  useEffect(() => {
    if (size.width && !moved) setView(fitView(bounds(frames), size));
  }, [frames, size, moved]);

  const zoom = useCallback((factor: number, at?: { x: number; y: number }) => {
    setMoved(true);
    setView((now) => zoomAt(now, factor, at ?? { x: size.width / 2, y: size.height / 2 }));
  }, [size]);

  function fit() {
    setMoved(false);
    setView(fitView(bounds(frames), size));
  }

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const area = element.getBoundingClientRect();
      zoom(Math.exp(-event.deltaY * 0.01), { x: event.clientX - area.left, y: event.clientY - area.top });
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [zoom]);

  function onPointerDown(event: ReactPointerEvent) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 1) drag.current = { active: true, far: 0 };
  }

  function onPointerMove(event: ReactPointerEvent) {
    const before = pointers.current.get(event.pointerId);
    if (!before || !box.current) return;
    const now = { x: event.clientX, y: event.clientY };
    const others = [...pointers.current].filter(([id]) => id !== event.pointerId);
    pointers.current.set(event.pointerId, now);
    drag.current.far += Math.hypot(now.x - before.x, now.y - before.y);
    if (drag.current.far < DRAG_START) return;
    if (!box.current.hasPointerCapture(event.pointerId)) box.current.setPointerCapture(event.pointerId);
    setMoved(true);
    if (others.length === 1) {
      const other = others[0][1];
      const area = box.current.getBoundingClientRect();
      const factor =
        Math.hypot(now.x - other.x, now.y - other.y) / Math.max(1, Math.hypot(before.x - other.x, before.y - other.y));
      zoom(factor, { x: (now.x + other.x) / 2 - area.left, y: (now.y + other.y) / 2 - area.top });
    } else setView((old) => ({ ...old, x: old.x + now.x - before.x, y: old.y + now.y - before.y }));
  }

  function onPointerUp(event: ReactPointerEvent) {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size === 0) drag.current.active = false;
  }

  /** Bring a frame into view when it takes keyboard focus. */
  function onFocus(frame: Frame, element: HTMLElement) {
    if (!element.matches(":focus-visible") || !size.width) return;
    setMoved(true);
    setView(fitView({ x: frame.x, y: frame.y, width: frame.width, height: frame.height }, size, 56));
    // The browser scrolls the page to where the frame was a moment ago. Bring the canvas back.
    requestAnimationFrame(() => box.current?.scrollIntoView({ block: "nearest" }));
  }

  return (
    <div
      ref={box}
      className="stage"
      role="group"
      aria-label={label}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      style={{
        backgroundSize: `${28 * dotScale(view.k)}px ${28 * dotScale(view.k)}px`,
        backgroundPosition: `${view.x}px ${view.y}px`,
      }}
    >
      <div
        className="world"
        style={{
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`,
          visibility: view.k ? "visible" : "hidden",
          ["--k" as string]: view.k || 1,
        }}
      >
        {frames.map((frame) => {
          const picture = (
            <>
              {frame.title && (
                <span className="frame-label">
                  <b>{frame.title}</b> {frame.note}
                </span>
              )}
              <img src={frame.src} width={frame.width} height={frame.height} alt={frame.alt} draggable={false} />
            </>
          );
          const style = { left: frame.x, top: frame.y, width: frame.width, height: frame.height };
          return onOpen ? (
            <a
              key={frame.id}
              className="frame"
              href={frame.href}
              style={style}
              draggable={false}
              onFocus={(event) => onFocus(frame, event.currentTarget)}
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey) return;
                event.preventDefault();
                if (drag.current.far < DRAG_START) onOpen(frame.id);
              }}
            >
              {picture}
            </a>
          ) : (
            <div key={frame.id} className="frame" style={style}>
              {picture}
            </div>
          );
        })}
      </div>
      {children}
      <div className="stage-tools" onPointerDown={(event) => event.stopPropagation()}>
        <button type="button" onClick={() => zoom(1 / 1.4)} aria-label="Zoom out">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10" /></svg>
        </button>
        <button type="button" onClick={() => zoom(1.4)} aria-label="Zoom in">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10M8 3v10" /></svg>
        </button>
        <button type="button" className="fit" onClick={fit} disabled={!moved}>
          Fit
        </button>
      </div>
    </div>
  );
}

/** Keeps the dots between half and full spacing while zooming, so they never clump. */
function dotScale(k: number): number {
  if (!k) return 1;
  let scale = k;
  while (scale < 0.75) scale *= 2;
  while (scale >= 1.5) scale /= 2;
  return scale;
}
