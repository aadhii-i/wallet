'use client';

import { useRouter } from 'next/navigation';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useState, type MouseEvent, type ReactNode } from 'react';

/** Public landing content only. Application screens never enter this presence tree. */
export function LandingRouteTransition({ children }: { children: ReactNode }) {
  const router = useRouter();
  const reduced = useReducedMotion() ?? true;
  const [destination, setDestination] = useState<string | null>(null);
  const leave = (event: MouseEvent<HTMLDivElement>) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    const anchor =
      event.target instanceof Element ? event.target.closest('a') : null;
    if (
      !(anchor instanceof HTMLAnchorElement) ||
      anchor.hasAttribute('download') ||
      (anchor.target && anchor.target !== '_self')
    )
      return;
    const url = new URL(anchor.href);
    if (url.origin !== location.origin || url.pathname === location.pathname)
      return;
    event.preventDefault();
    setDestination(url.pathname + url.search + url.hash);
  };
  return (
    <AnimatePresence
      initial={false}
      mode="wait"
      onExitComplete={() => {
        if (destination) router.push(destination);
      }}
    >
      {!destination && (
        <motion.div
          key="introduction"
          onClickCapture={leave}
          initial={
            reduced ? false : { opacity: 0, scale: 0.995, filter: 'blur(2px)' }
          }
          animate={{ opacity: 1, scale: 1, filter: 'none' }}
          exit={
            reduced
              ? { opacity: 1 }
              : { opacity: 0, scale: 0.995, filter: 'blur(2px)' }
          }
          transition={{ duration: reduced ? 0 : 0.16 }}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
