'use client';

import dynamic from 'next/dynamic';
import { Component, useEffect, useRef, useState, type ReactNode } from 'react';
import styles from './landing-motion.module.css';

const Scene = dynamic(() => import('./orbital-scene'), {
  ssr: false,
  loading: () => null,
});

class SceneBoundary extends Component<
  { children: ReactNode; onFailure: () => void },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch() {
    this.props.onFailure();
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** The image remains under the canvas, including while the optional chunk loads. */
export function SecurityScene({ enabled }: { enabled: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [pageVisible, setPageVisible] = useState(true);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const element = host.current;
    if (!element || !enabled) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return;
        setVisible(entry.isIntersecting);
        if (entry.isIntersecting) setLoaded(true);
      },
      { rootMargin: '0px', threshold: 0.05 },
    );
    observer.observe(element);
    const updateVisibility = () => setPageVisible(!document.hidden);
    document.addEventListener('visibilitychange', updateVisibility);
    updateVisibility();
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', updateVisibility);
    };
  }, [enabled]);
  return (
    <div
      ref={host}
      className={styles.sceneHost}
      data-scene-state={
        !enabled || failed
          ? 'fallback'
          : !ready
            ? 'loading'
            : visible && pageVisible
              ? 'active'
              : 'paused'
      }
      aria-hidden="true"
      data-security-scene
    >
      <div className={styles.sceneFallback}>
        <img src="/images/chamelo-static.webp" alt="" width="72" height="72" />
      </div>
      {enabled && loaded && !failed && (
        <SceneBoundary onFailure={() => setFailed(true)}>
          <Scene
            active={visible && pageVisible}
            onReady={() => setReady(true)}
            onFailure={() => setFailed(true)}
          />
        </SceneBoundary>
      )}
    </div>
  );
}
