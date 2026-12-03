'use client';

import { useEffect, type RefObject } from 'react';

/** One Lenis instance, driven only by GSAP's ticker; all work is scoped to this page. */
export function useLandingScroll(
  root: RefObject<HTMLDivElement | null>,
  enabled: boolean,
) {
  useEffect(() => {
    const element = root.current;
    if (!enabled || !element) return;
    let disposed = false;
    let release: (() => void) | undefined;
    void Promise.all([
      import('gsap'),
      import('gsap/ScrollTrigger'),
      import('lenis'),
    ])
      .then(([{ gsap }, { ScrollTrigger }, { default: Lenis }]) => {
        if (disposed) return;
        gsap.registerPlugin(ScrollTrigger);
        const lenis = new Lenis({
          autoRaf: false,
          anchors: true,
          smoothWheel: true,
          lerp: 0.1,
        });
        const tick = (time: number) => {
          if (!document.hidden) lenis.raf(time * 1000);
        };
        lenis.on('scroll', ScrollTrigger.update);
        gsap.ticker.add(tick);
        const story = element.querySelector<HTMLElement>(
          '[data-signing-story]',
        );
        const context = gsap.context(() => {}, element);
        let stopped = false;
        const cleanupCore = () => {
          if (stopped) return;
          stopped = true;
          delete element.dataset.scrollMotion;
          gsap.ticker.remove(tick);
          lenis.off('scroll', ScrollTrigger.update);
          lenis.destroy();
          context.revert();
          if (story) delete story.dataset.activeStep;
        };
        // Register rollback before creating animations, including partial setup failures.
        release = cleanupCore;
        context.add(() => {
          gsap.from('[data-hero-word]', {
            opacity: 0,
            y: 22,
            rotationX: -12,
            duration: 0.75,
            stagger: 0.06,
            ease: 'power2.out',
          });
          gsap.to('[data-hero-copy]', {
            y: -35,
            ease: 'none',
            scrollTrigger: {
              trigger: '[data-hero]',
              start: 'top top',
              end: 'bottom top',
              scrub: 0.8,
            },
          });
          gsap.to('[data-hero-glow]', {
            y: 85,
            scale: 1.15,
            ease: 'none',
            scrollTrigger: {
              trigger: '[data-hero]',
              start: 'top top',
              end: 'bottom top',
              scrub: 0.8,
            },
          });
          gsap.to('[data-security-scene]', {
            y: -12,
            scale: 1.02,
            ease: 'none',
            scrollTrigger: {
              trigger: '[data-security-scene]',
              start: 'top bottom',
              end: 'bottom top',
              scrub: 0.8,
            },
          });
          gsap.to('[data-phone-parallax]', {
            y: 35,
            ease: 'none',
            scrollTrigger: {
              trigger: '[data-hero]',
              start: 'top top',
              end: 'bottom top',
              scrub: 0.8,
            },
          });
          gsap.fromTo(
            '[data-laptop-tilt]',
            { rotationX: 8, rotationY: -12, z: -18 },
            {
              rotationX: 0,
              rotationY: 0,
              z: 0,
              ease: 'none',
              scrollTrigger: {
                trigger: '[data-hero]',
                start: 'top top',
                end: 'center top',
                scrub: 0.8,
              },
            },
          );
          element
            .querySelectorAll<HTMLElement>('[data-reveal]')
            .forEach((section) => {
              const marked =
                section.querySelectorAll<HTMLElement>('[data-reveal-item]');
              const children = marked.length
                ? marked
                : Array.from(section.children);
              gsap.from(children.length ? children : section, {
                opacity: 0,
                y: 28,
                rotationX: 5,
                transformPerspective: 1000,
                z: -25,
                scale: 0.98,
                duration: 0.7,
                stagger: 0.09,
                ease: 'power2.out',
                scrollTrigger: {
                  trigger: section,
                  start: 'top 90%',
                  once: true,
                },
              });
            });
          gsap.fromTo(
            '[data-dashboard-depth]',
            { rotationX: 14, rotationY: -7, z: -60 },
            {
              rotationX: 0,
              rotationY: 0,
              z: 0,
              ease: 'none',
              scrollTrigger: {
                trigger: '[data-dashboard-demo]',
                start: 'top bottom',
                end: 'center center',
                scrub: 0.8,
              },
            },
          );
          gsap.to(element, {
            '--scroll-glow': 'rgba(127, 101, 160, .17)',
            ease: 'none',
            scrollTrigger: {
              trigger: element,
              start: 'top top',
              end: 'bottom bottom',
              scrub: 1,
            },
          });
          if (story) {
            const lines = story.querySelectorAll<SVGPathElement>(
              '[data-signing-line]',
            );
            gsap.set(lines, { strokeDasharray: 100, strokeDashoffset: 100 });
            gsap
              .timeline({
                scrollTrigger: {
                  trigger: story,
                  start: 'top 12%',
                  end: '+=1000',
                  pin: true,
                  scrub: 0.7,
                  anticipatePin: 1,
                  invalidateOnRefresh: true,
                  onUpdate: (self) => {
                    story.dataset.activeStep = String(
                      Math.min(2, Math.floor(self.progress * 3)),
                    );
                  },
                },
              })
              .to(lines, {
                strokeDashoffset: 0,
                duration: 1,
                stagger: 0.6,
                ease: 'none',
              });
          }
        });
        const refresh = () => {
          if (!disposed && !stopped) {
            lenis.resize();
            ScrollTrigger.refresh();
          }
        };
        const visibility = () => {
          if (document.hidden) lenis.stop();
          else {
            lenis.start();
            refresh();
          }
        };
        const details = () => refresh();
        document.addEventListener('visibilitychange', visibility);
        element.addEventListener('toggle', details, true);
        void document.fonts.ready.then(refresh);
        const delayedRefresh = gsap.delayedCall(0.85, refresh);
        const resizedRefresh = gsap.delayedCall(0.12, refresh).pause();
        const observer = new ResizeObserver(() => resizedRefresh.restart(true));
        observer.observe(element);
        element.dataset.scrollMotion = 'active';
        release = () => {
          document.removeEventListener('visibilitychange', visibility);
          element.removeEventListener('toggle', details, true);
          delayedRefresh.kill();
          resizedRefresh.kill();
          observer.disconnect();
          cleanupCore();
        };
        refresh();
      })
      .catch(() => {
        release?.();
        // Static HTML stays readable if optional animation chunks cannot be loaded.
        element.dataset.scrollMotion = 'unavailable';
      });
    return () => {
      disposed = true;
      release?.();
    };
  }, [enabled, root]);
}
