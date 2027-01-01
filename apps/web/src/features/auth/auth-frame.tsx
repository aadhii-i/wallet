'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Plus_Jakarta_Sans, Syne } from 'next/font/google';
import { Pause, Play } from 'lucide-react';
import { memo, useEffect, useState, type ReactNode } from 'react';
import { Logo } from '@/components/wallet/logo';
import { SceneBoundary } from '@/features/landing/scene-boundary';
import { useLandingMotion } from '@/features/landing/motion-policy';
import styles from './auth-frame.module.css';

const Hunt = dynamic(() => import('./mosquito-hunt'), { ssr: false });
const display = Syne({ subsets: ['latin'], variable: '--auth-display' });
const body = Plus_Jakarta_Sans({ subsets: ['latin'] });

const Habitat = memo(function Habitat() {
  const { animate } = useLandingMotion();
  const [paused, setPaused] = useState(false);
  const [visible, setVisible] = useState(true);
  const [ready, setReady] = useState(false);
  const [supported, setSupported] = useState(false);
  useEffect(() => {
    if (!animate) {
      setReady(false);
      return;
    }
    const context = document.createElement('canvas').getContext('webgl2');
    if (!context) return;
    context.getExtension('WEBGL_lose_context')?.loseContext();
    setSupported(true);
    const changed = () => setVisible(!document.hidden);
    changed();
    document.addEventListener('visibilitychange', changed);
    return () => document.removeEventListener('visibilitychange', changed);
  }, [animate]);

  return (
    <>
      <div className={styles.habitat} aria-hidden="true">
        {(!ready || !animate) && <img className={styles.still} src="/images/chamelo-portrait.webp" alt="" />}
        {supported && animate && (
          <SceneBoundary onFailure={() => setReady(false)}>
            <Hunt running={visible && !paused} onReady={setReady} />
          </SceneBoundary>
        )}
      </div>
      {animate && ready && (
        <button className={styles.toggle} type="button" onClick={() => setPaused(value => !value)}
          aria-label={paused ? 'Play animation' : 'Pause animation'}>
          {paused ? <Play size={17} /> : <Pause size={17} />}
        </button>
      )}
    </>
  );
});

export function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <div className={`${body.className} ${display.variable} ${styles.page}`}>
      <Link className={styles.brand} href="/welcome" aria-label="Chamelo welcome">
        <Logo size={38} />
      </Link>
      <main className={styles.content}>{children}</main>
      <Habitat />
    </div>
  );
}
