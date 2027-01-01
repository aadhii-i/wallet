import dynamic from 'next/dynamic';
import { useEffect, useRef, useState } from 'react';
import { Bitcoin } from 'lucide-react';
import { ChameloMark } from '@/components/wallet/logo';
import { SceneBoundary } from './scene-boundary';
import styles from './hero-orbits.module.css';

const Head = dynamic(() => import('./chamelo-head'), { ssr: false });

const coins = [
  <svg key="ethereum" viewBox="0 0 32 32" fill="currentColor">
    <path d="M16 1 6 17l10 6 10-6Z M6 19l10 12 10-12-10 6Z" />
    <path opacity=".35" fill="#101226" d="M16 1v22l10-6Z M16 25v6l10-12Z" />
  </svg>,
  <Bitcoin key="bitcoin" strokeWidth={2.6} />,
  <svg key="polygon" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="3" strokeLinejoin="round">
    <path d="M14 15v-4L8 7l-6 4v8l6 4 16-10 6 4v8l-6 4-6-4v-4" transform="translate(0 -2)" />
  </svg>,
  <svg key="base" viewBox="0 0 32 32" fill="currentColor">
    <path d="M2 14.5a14 14 0 1 1 0 3h19v-3Z" />
  </svg>,
  <svg key="hedera" viewBox="0 0 32 32" stroke="currentColor" strokeWidth="3">
    <path d="M8 3v26M24 3v26M8 13h16M8 19h16" />
  </svg>,
  <svg key="arbitrum" viewBox="0 0 32 32" fill="currentColor">
    <path d="M16 1 29 8.5v15L16 31 3 23.5v-15Z" fill="none" stroke="currentColor" strokeWidth="2" />
    <path d="m5 23 7-14h4L8 25Zm5 3 8-17h4l-9 19Zm8-3 2-4 4 7-3 2Zm3-6 2-4 5 10-3 2Z" />
  </svg>,
];

export function HeroOrbits({ animate }: { animate: boolean }) {
  const scene = useRef<HTMLDivElement>(null);

  const target = useRef({ x: 0, y: 0 });
  const [visible, setVisible] = useState(false);
  const [supported, setSupported] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const stage = scene.current;
    if (!stage) return;
    const context = document.createElement('canvas').getContext('webgl2');
    if (!context) return;
    context.getExtension('WEBGL_lose_context')?.loseContext();
    setSupported(true);
    const observer = new IntersectionObserver(([entry]) => {
      setVisible(!!entry?.isIntersecting);
    });
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const stage = scene.current;
    const hero = stage?.closest<HTMLElement>('[data-hero]');
    if (!animate || !visible || !stage || !hero) return;
    const aim = (x: number, y: number) => {
      target.current.x = x;
      target.current.y = y;
    };
    const follow = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      const box = stage.getBoundingClientRect();
      const dx = (event.clientX - box.left) / box.width - 0.5;
      const dy = (event.clientY - box.top) / box.height - 0.5;
      aim(Math.tanh(dx * 2.4), Math.tanh(dy * 2.4));
    };
    const reset = () => aim(0, 0);
    hero.addEventListener('pointermove', follow);
    hero.addEventListener('pointerleave', reset);
    hero.addEventListener('pointercancel', reset);
    window.addEventListener('blur', reset);
    return () => {
      hero.removeEventListener('pointermove', follow);
      hero.removeEventListener('pointerleave', reset);
      hero.removeEventListener('pointercancel', reset);
      window.removeEventListener('blur', reset);
      reset();
    };
  }, [animate, visible]);

  return (
    <div ref={scene} className={styles.scene} aria-hidden="true" data-running={animate}>
      {!ready && <ChameloMark size={480} animated={animate} />}
      <div className={styles.head}>
        {supported && (
          <SceneBoundary onFailure={() => setReady(false)}>
            <Head target={target} active={animate && visible} onReady={setReady} />
          </SceneBoundary>
        )}
      </div>
      {[0, 2, 4].map((start) => (
        <div key={start} className={styles.plane}>
          <div className={styles.rotor}>
            {coins.slice(start, start + 2).map((symbol) => (
              <div key={symbol.key} className={styles.anchor}>
                <div className={styles.upright}>
                  <div className={styles.coin}>{symbol}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
