'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import {
  AnimatePresence,
  LayoutGroup,
  animate,
  motion,
  useInView,
} from 'motion/react';
import { ArrowDownLeft, ArrowUpRight, ShieldCheck } from 'lucide-react';
import styles from './landing-motion.module.css';

const examples = {
  individual: {
    balance: 0.42,
    label: 'Ethereum Sepolia',
    rows: [
      ['Received', '+0.12 ETH'],
      ['Sent', '−0.02 ETH'],
      ['Received', '+0.08 ETH'],
    ],
  },
  shared: {
    balance: 0.18,
    label: 'Shared wallet · Sepolia',
    rows: [
      ['Group payment approved', '2 of 3'],
      ['Received', '+0.10 ETH'],
      ['Payment awaiting approval', '1 of 3'],
    ],
  },
} as const;
type Mode = keyof typeof examples;

function DemoBalance({ value, enabled }: { value: number; enabled: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const visible = useInView(ref, { once: true, amount: 0.7 });
  useEffect(() => {
    if (!ref.current) return;
    if (!enabled || !visible) {
      ref.current.textContent = value.toFixed(4);
      return;
    }
    const control = animate(0, value, {
      duration: 0.9,
      ease: 'easeOut',
      onUpdate: (amount) => {
        if (ref.current) ref.current.textContent = amount.toFixed(4);
      },
    });
    return () => control.stop();
  }, [value, enabled, visible]);
  return (
    <>
      <span ref={ref} aria-hidden="true">
        {value.toFixed(4)}
      </span>
      <span aria-hidden="true"> ETH</span>
      <span className="sr-only">{value.toFixed(4)} ETH</span>
    </>
  );
}

/** Entirely synthetic, isolated from useMeta/useSession and all blockchain APIs. */
export function DashboardDemo({ enabled }: { enabled: boolean }) {
  const [mode, setMode] = useState<Mode>('individual');
  const id = useId();
  const example = examples[mode];
  const chooseWithKeyboard = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next =
      event.key === 'Home'
        ? 'individual'
        : event.key === 'End'
          ? 'shared'
          : mode === 'individual'
            ? 'shared'
            : 'individual';
    setMode(next);
    document.getElementById(`${id}-${next}`)?.focus();
  };
  return (
    <section
      className={styles.showcase}
      aria-labelledby={`${id}-heading`}
      data-dashboard-demo
      data-reveal
    >
      <div className={styles.showcaseCopy} data-reveal-item>
        <span className={styles.kicker}>Made for the way you wallet</span>
        <h2 id={`${id}-heading`}>
          Your own space.
          <br />
          Or a shared one.
        </h2>
        <p>
          Move between your individual wallet and the wallets you manage
          together. A familiar view, with the right approvals for each.
        </p>
        <span className={styles.demoNotice}>
          Interactive illustration · All figures are examples.
        </span>
      </div>
      <div className={styles.dashboardPerspective}>
        <div className={styles.dashboard} data-dashboard-depth>
          <LayoutGroup id={id}>
            <div
              role="tablist"
              aria-label="Illustrative wallet type"
              className={styles.demoTabs}
            >
              {(['individual', 'shared'] as const).map((tab) => (
                <button
                  key={tab}
                  role="tab"
                  id={`${id}-${tab}`}
                  aria-selected={mode === tab}
                  aria-controls={`${id}-panel`}
                  tabIndex={mode === tab ? 0 : -1}
                  onKeyDown={chooseWithKeyboard}
                  onClick={() => setMode(tab)}
                >
                  {mode === tab && (
                    <motion.span
                      className={styles.tabPill}
                      layoutId="demo-tab"
                      transition={
                        enabled
                          ? { type: 'spring', stiffness: 300, damping: 30 }
                          : { duration: 0 }
                      }
                    />
                  )}
                  <span>
                    {tab === 'individual'
                      ? 'Individual wallet'
                      : 'Shared wallet'}
                  </span>
                </button>
              ))}
            </div>
          </LayoutGroup>
          <div
            role="tabpanel"
            id={`${id}-panel`}
            aria-labelledby={`${id}-${mode}`}
            tabIndex={0}
          >
            <div className={styles.demoAccount}>
              {example.label}
              <span>Example</span>
            </div>
            <p className={styles.demoAmount}>
              <DemoBalance
                key={mode}
                value={example.balance}
                enabled={enabled}
              />
            </p>
            <span className={styles.demoBalanceLabel}>
              Illustrative account balance
            </span>
            <svg
              className={styles.demoChart}
              viewBox="0 0 420 105"
              role="img"
              aria-label="Illustrative activity curve, not live pricing"
            >
              <defs>
                <linearGradient id={`${id}-area`} x1="0" y1="0" x2="0" y2="1">
                  <stop stopColor="#99bda5" stopOpacity=".2" />
                  <stop offset="1" stopColor="#99bda5" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path
                d="M0 90 C35 90 25 60 70 65 S130 90 160 50 S215 75 250 38 S310 70 345 28 S390 42 420 12 L420 105 L0 105Z"
                fill={`url(#${id}-area)`}
              />
              <motion.path
                d="M0 90 C35 90 25 60 70 65 S130 90 160 50 S215 75 250 38 S310 70 345 28 S390 42 420 12"
                fill="none"
                stroke="#a5cbb4"
                strokeWidth="2"
                initial={enabled ? { pathLength: 0 } : false}
                whileInView={{ pathLength: 1 }}
                viewport={{ once: true }}
                transition={{ duration: enabled ? 1.2 : 0 }}
              />
            </svg>
            <AnimatePresence mode="wait" initial={false}>
              <motion.ul
                key={mode}
                className={styles.demoRows}
                initial={enabled ? { opacity: 0 } : false}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: enabled ? 0.12 : 0 }}
              >
                {example.rows.map(([label, amount], index) => (
                  <motion.li
                    key={label + index}
                    initial={enabled ? { opacity: 0, y: 9 } : false}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{
                      duration: enabled ? 0.3 : 0,
                      delay: enabled ? index * 0.07 : 0,
                    }}
                  >
                    <span className={styles.rowIcon}>
                      {label === 'Sent' ? (
                        <ArrowUpRight size={16} />
                      ) : label.includes('payment') ? (
                        <ShieldCheck size={16} />
                      ) : (
                        <ArrowDownLeft size={16} />
                      )}
                    </span>
                    <span>{label}</span>
                    <b>{amount}</b>
                  </motion.li>
                ))}
              </motion.ul>
            </AnimatePresence>
          </div>
        </div>
      </div>
    </section>
  );
}
