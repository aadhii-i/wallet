'use client';

import { useEffect, type RefObject } from 'react';

/** Once-only CSS entrances for compact views; no Lenis, GSAP or WebGL import. */
export function useCompactMotion(
  root: RefObject<HTMLDivElement | null>,
  enabled: boolean,
) {
  useEffect(() => {
    const element = root.current;
    if (!enabled || !element) return;
    const sections = element.querySelectorAll<HTMLElement>('[data-reveal]');
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          (entry.target as HTMLElement).dataset.compactReveal = 'shown';
          observer.unobserve(entry.target);
        });
      },
      { threshold: 0.08 },
    );
    sections.forEach((section) => observer.observe(section));
    return () => {
      observer.disconnect();
      sections.forEach((section) => delete section.dataset.compactReveal);
    };
  }, [root, enabled]);
}
