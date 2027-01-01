'use client';

import { useEffect, type RefObject } from 'react';

/** Follow native scrolling without pinning the story on small or touch screens. */
function trackSigningSteps(story: HTMLElement) {
  const steps = Array.from(story.querySelectorAll<HTMLElement>('[data-story-step]'));
  const paths = story.querySelectorAll<SVGPathElement>('[data-signing-line]');
  const stacked = matchMedia('(max-width: 600px)');
  let frame = 0;

  const update = () => {
    frame = 0;
    const bounds = steps.map(step => step.getBoundingClientRect());
    const first = bounds[0];
    if (!first) return;

    // In the stacked layout each row spans the distance to the next icon.
    // In a horizontal row, advance across all three as it crosses the screen.
    let active = 0;
    paths.forEach((path, index) => {
      const start = bounds[index];
      const end = bounds[index + 1];
      if (!start || !end) return;
      const position = stacked.matches
        ? (innerHeight * 0.5 - start.top) / (end.top - start.top)
        : ((innerHeight * 0.68 - first.top) / (innerHeight * 0.36)) * paths.length - index;
      const fill = Math.max(0, Math.min(1, position));
      if (fill >= 0.5) active = index + 1;
      steps[index]?.style.setProperty('--line-fill', String(fill));
      path.style.strokeDasharray = '100';
      path.style.strokeDashoffset = String(100 * (1 - fill));
    });
    story.dataset.activeStep = String(active);
  };

  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };
  const visibility = new IntersectionObserver(([entry]) => {
    if (entry?.isIntersecting) {
      window.addEventListener('scroll', schedule, { passive: true });
      schedule();
    } else {
      window.removeEventListener('scroll', schedule);
    }
  });
  const layout = new ResizeObserver(schedule);
  layout.observe(story);
  visibility.observe(story);
  window.addEventListener('resize', schedule);
  return () => {
    visibility.disconnect();
    layout.disconnect();
    window.removeEventListener('scroll', schedule);
    window.removeEventListener('resize', schedule);
    cancelAnimationFrame(frame);
    delete story.dataset.activeStep;
    steps.forEach(step => step.style.removeProperty('--line-fill'));
    paths.forEach(path => {
      path.style.removeProperty('stroke-dasharray');
      path.style.removeProperty('stroke-dashoffset');
    });
  };
}

export function useCompactMotion(
  root: RefObject<HTMLDivElement | null>,
  enabled: boolean,
) {
  useEffect(() => {
    const element = root.current;
    if (!enabled || !element) return;
    const story = element.querySelector<HTMLElement>('[data-signing-story]');
    const stopTracking = story && trackSigningSteps(story);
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
      stopTracking?.();
      observer.disconnect();
      sections.forEach((section) => delete section.dataset.compactReveal);
    };
  }, [root, enabled]);
}
