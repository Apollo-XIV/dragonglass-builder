import { type ReactNode, useLayoutEffect, useRef, useState } from "react";

/**
 * One line of text that falls back to a shorter wording when it won't fit its
 * width. The full text is always measured from a hidden copy, so widening the
 * space brings it back.
 */
export function FitText({ full, short }: { full: string; short: string }): ReactNode {
  const box = useRef<HTMLSpanElement>(null);
  const measure = useRef<HTMLSpanElement>(null);
  const [fits, setFits] = useState(true);

  useLayoutEffect(() => {
    const el = box.current;
    const copy = measure.current;
    if (!el || !copy) return;
    const update = (): void => setFits(copy.offsetWidth <= el.clientWidth);
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [full]);

  return (
    <span ref={box} className="dg-fit-text">
      <span ref={measure} className="dg-fit-text-measure" aria-hidden="true">
        {full}
      </span>
      {fits ? full : short}
    </span>
  );
}
