'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * Its children only once its place on the page comes within `margin` of the screen, and from then on for good (review
 * #11, 2026-12-21). The series page asked for everything at its foot -- Related, More like this, Find similar -- on
 * open, beside the chapter list, about 15 requests where the first screen needs half. A browser without
 * IntersectionObserver gets the children at once.
 */
export function WhenNear({ children, margin = '600px', ready = true }: { children: ReactNode; margin?: string; ready?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  // `ready`: watched only once what sits above it is on the page. Before the chapter list has loaded, the series page's
  // foot is on the first screen, and every rail was asked for at once all the same.
  useEffect(() => {
    if (near || !ready) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') { setNear(true); return; }
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) setNear(true); }, { rootMargin: margin });
    io.observe(el);
    return () => io.disconnect();
  }, [near, margin, ready]);
  return near ? <>{children}</> : <div ref={ref} aria-hidden data-when-near className="h-px" />;
}
