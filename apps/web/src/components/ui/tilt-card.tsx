'use client';

import {
  motion,
  useMotionTemplate,
  useMotionValue,
  useSpring,
} from 'motion/react';
import { useEffect, type ReactNode, type PointerEvent } from 'react';
import styles from './tilt-card.module.css';

/** Decorative transform only; pointer movement never changes card content or actions. */
export function TiltCard({
  children,
  enabled = false,
  className = '',
}: {
  children: ReactNode;
  enabled?: boolean;
  className?: string;
}) {
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const glareX = useMotionValue(50);
  const glareY = useMotionValue(50);
  const glare = useMotionValue(0);
  const rotateX = useSpring(x, { stiffness: 170, damping: 24 });
  const rotateY = useSpring(y, { stiffness: 170, damping: 24 });
  const opacity = useSpring(glare, { stiffness: 170, damping: 25 });
  const background = useMotionTemplate`radial-gradient(circle at ${glareX}% ${glareY}%, rgba(214,238,223,.15), transparent 60%)`;
  const reset = () => {
    x.set(0);
    y.set(0);
    glare.set(0);
  };
  useEffect(() => {
    if (!enabled) {
      x.jump(0);
      y.jump(0);
      glare.jump(0);
    }
  }, [enabled, x, y, glare]);
  const move = (event: PointerEvent<HTMLElement>) => {
    if (!enabled || event.pointerType === 'touch') return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const px = (event.clientX - bounds.left) / bounds.width;
    const py = (event.clientY - bounds.top) / bounds.height;
    x.set((0.5 - py) * 10);
    y.set((px - 0.5) * 10);
    glareX.set(px * 100);
    glareY.set(py * 100);
    glare.set(1);
  };
  return (
    <div className={styles.perspective}>
      <motion.article
        className={`${styles.card} ${className}`}
        style={
          enabled
            ? { rotateX, rotateY, transformStyle: 'preserve-3d' }
            : undefined
        }
        onPointerMove={move}
        onPointerLeave={reset}
        onPointerCancel={reset}
      >
        {children}
        {enabled && (
          <motion.span
            className={styles.glare}
            style={{ background, opacity }}
            aria-hidden="true"
          />
        )}
      </motion.article>
    </div>
  );
}
