'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { Plus_Jakarta_Sans, Space_Mono, Syne } from 'next/font/google';
import {
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  CircleHelp,
  Globe2,
  KeyRound,
  Pause,
  Play,
  Menu,
  Moon,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { ChameloMark, Logo } from '@/components/wallet/logo';
import styles from './wallet-landing.module.css';
import motionStyles from './landing-motion.module.css';
import { TiltCard } from '@/components/ui/tilt-card';
import { HeroOrbits } from './hero-orbits';
import { SecurityScene } from './security-scene';
import { DashboardDemo } from './dashboard-demo';
import { ApprovalDemo, NetworkExplorer, PaymentPractice } from './wallet-explorer';
import { ThresholdStory } from './threshold-story';
import { useLandingMotion } from './motion-policy';
import { useCompactMotion } from './use-compact-motion';
import { useLandingScroll } from './use-landing-scroll';
import { LandingRouteTransition } from '@/components/landing-route-transition';
import 'lenis/dist/lenis.css';

const display = Syne({ subsets: ['latin'], variable: '--landing-display' });
const body = Plus_Jakarta_Sans({ subsets: ['latin'], variable: '--landing-body' });
const mono = Space_Mono({ subsets: ['latin'], weight: '400', variable: '--landing-mono' });

const features = [
  { icon: KeyRound, title: 'Individual wallet', text: 'Keep control of your keys and review the recipient, network, amount, and fee before signing.' },
  { icon: Users, title: 'Shared wallet', text: 'See which payments need approval and track your group’s progress before a payment is signed.' },
];

/** Welcome appearance is isolated from wallet theme settings and custody logic. */
export function WalletLanding({ preview = false }: { preview?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const availableMotion = useLandingMotion();
  const [paused, setPaused] = useState(false);
  const animate = availableMotion.animate && !paused;
  const enhanced = availableMotion.enhanced && !paused;
  useLandingScroll(root, enhanced);
  useCompactMotion(root, animate && !enhanced);
  const [light, setLight] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const enterHref = preview ? '/' : '/onboarding/create';
  return (
    <LandingRouteTransition>
      <div
        ref={root}
        data-enhanced-motion={enhanced}
        data-motion-active={animate}
        data-compact-motion={animate && !enhanced}
        className={`${display.variable} ${body.variable} ${mono.variable} ${styles.landing} ${light ? styles.light : ''}`}
      >
        <a href="#main-content" className={styles.skipLink}>
          Skip to content
        </a>
        <div className={styles.container}>
          <header className={styles.header}>
            <Link
              href={preview ? '/welcome' : '/onboarding'}
              className={styles.brand}
              aria-label="Chamelo welcome"
            >
              <Logo size={39} />
            </Link>
            <nav className={styles.desktopNav} aria-label="Main navigation">
              <a href="#features">Features</a>
              <a href="#security">Security</a>
              <a href="#chains">Chains</a>
              <a href="#learn">Learn</a>
            </nav>
            <div className={styles.headerActions}>
              <button
                type="button"
                className={styles.motionToggle}
                onClick={() => setPaused((value) => !value)}
                disabled={!availableMotion.animate}
                aria-label={
                  !availableMotion.animate
                    ? 'Animations off: motion or data-saving preference'
                    : animate
                      ? 'Pause animations'
                      : 'Play animations'
                }
                aria-pressed={animate}
                title={
                  !availableMotion.animate
                    ? 'Your motion or data-saving preference keeps animations off.'
                    : animate
                      ? 'Pause animations'
                      : 'Play animations'
                }
              >
                {animate ? <Pause size={16} /> : <Play size={16} />}
                <span>{animate ? 'Motion on' : 'Motion off'}</span>
              </button>
              <button
                className={styles.themeToggle}
                onClick={() => setLight((value) => !value)}
                aria-label={
                  light ? 'Use dark landing theme' : 'Use light landing theme'
                }
              >
                {light ? <Moon size={19} /> : <Sun size={19} />}
              </button>
              <Link href={enterHref} className={styles.headerCta}>
                {preview ? 'Open wallet' : 'Get started'}
                <ArrowUpRight size={16} />
              </Link>
              <button
                className={styles.mobileMenuButton}
                onClick={() => setMenuOpen((value) => !value)}
                aria-expanded={menuOpen}
                aria-controls="landing-mobile-nav"
                aria-label={menuOpen ? 'Close navigation' : 'Open navigation'}
              >
                {menuOpen ? <X size={22} /> : <Menu size={22} />}
              </button>
            </div>
          </header>
          {menuOpen && (
            <nav
              id="landing-mobile-nav"
              className={styles.mobileNav}
              aria-label="Mobile navigation"
            >
              {['Features', 'Security', 'Chains', 'Learn'].map((label) => (
                <a
                  key={label}
                  href={`#${label.toLowerCase()}`}
                  onClick={() => setMenuOpen(false)}
                >
                  {label}
                  <ArrowUpRight size={16} />
                </a>
              ))}
            </nav>
          )}
          <main id="main-content">
            <section
              className={styles.hero}
              aria-labelledby="hero-heading"
              data-hero
            >
              <div className={styles.heroCopy} data-hero-copy>
                <h1 id="hero-heading">
                  <span data-hero-word>Your keys.</span>{' '}
                  <span className={styles.accent} data-hero-word>Your call.</span>
                </h1>
                <p>
                  Manage assets across six blockchain ecosystems. Send from your
                  own wallet or approve payments together with your group.
                </p>
                <div className={styles.heroButtons}>
                  <Link href={enterHref} className={styles.primaryCta}>
                    {preview ? 'Open your wallet' : 'Create a new wallet'}
                    <ArrowRight size={19} />
                  </Link>
                  {!preview && (
                    <Link href="/onboarding/login" className={styles.importLink}>
                      Log in with password
                      <ArrowUpRight size={16} />
                    </Link>
                  )}
                  {!preview && (
                    <Link
                      href="/onboarding/import"
                      className={styles.importLink}
                    >
                      I have a recovery phrase
                      <ArrowUpRight size={16} />
                    </Link>
                  )}
                </div>
                <span className={styles.browserNote}>
                  <Globe2 size={15} /> In your browser. On your phone or laptop.
                </span>
              </div>
              <HeroOrbits animate={animate} />
            </section>
            <section
              className={styles.introduction}
              aria-labelledby="chamelo-heading"
              data-reveal
            >
              <ChameloMark size={108} alt="" animated={animate} />
              <h2 id="chamelo-heading" data-reveal-item>
                Meet Chamelo.<br />
                Simple on the surface.<br />
                <span>Strong underneath.</span>
              </h2>
              <p data-reveal-item>
                Chamelo is your wallet’s chameleon. He changes his look, but
                you always decide who can approve a payment.
              </p>
            </section>
            <section
              id="features"
              className={styles.features}
              aria-label="Features"
              data-reveal
            >
              <h2 className={styles.modeHeading}>Two ways to use Chamelo.</h2>
              {features.map(({ icon: Icon, title, text }) => (
                <div key={title} data-reveal-item>
                  <TiltCard enabled={animate}>
                    <div
                      className={`${motionStyles.featureFloat} ${animate ? motionStyles.floating : ''}`}
                    >
                      <Icon size={29} strokeWidth={1.6} />
                      <h3>{title}</h3>
                      <p>{text}</p>
                    </div>
                  </TiltCard>
                </div>
              ))}
            </section>
            <div className={styles.walletPreview}>
              <DashboardDemo enabled={animate} />
            </div>
            <ThresholdStory />
            <ApprovalDemo />
            <NetworkExplorer />
            <section
              id="security"
              className={styles.security}
              aria-labelledby="security-heading"
              data-reveal
            >
              <div className={motionStyles.securityVisual}>
                <SecurityScene enabled={availableMotion.scene && !paused} />
              </div>
              <div>
                <span className={styles.sectionLabel}>
                  Thoughtful by design
                </span>
                <h2 id="security-heading">Control you can understand.</h2>
                <p>
                  Your password protects the local vault. Your recovery phrase
                  restores individual keys. Shared wallets add group approvals,
                  signing shares and separate recovery requirements.
                </p>
                <details>
                  <summary>
                    Where does post-quantum research fit?
                    <ChevronDown size={17} />
                  </summary>
                  <p>
                    Chamelo is built from our QD-Wallet research project.
                    Threshold Raccoon provides an additional approval layer in
                    supported shared-wallet flows. Blockchain transactions still
                    use each network’s native signatures; they are not fully
                    protected against quantum attacks. The current
                    trusted-dealer setup is not fully distributed MPC.
                  </p>
                </details>
              </div>
            </section>
            <PaymentPractice />
            <section
              id="learn"
              className={styles.learn}
              aria-labelledby="learn-heading"
              data-reveal
            >
              <div>
                <CircleHelp size={21} />
                <h2 id="learn-heading">A good start is a safe start.</h2>
              </div>
              <div className={styles.faqs}>
                <details>
                  <summary>
                    Individual or shared wallet?
                    <ChevronDown size={17} />
                  </summary>
                  <p>
                    An individual wallet lets you approve your own transactions.
                    A shared wallet requires approvals from your group before a
                    payment can proceed. You can switch modes inside the wallet.
                  </p>
                </details>
                <details>
                  <summary>
                    What should I back up?
                    <ChevronDown size={17} />
                  </summary>
                  <p>
                    Keep your individual recovery phrase offline and private.
                    Shared signing also needs encrypted signing-share and policy
                    backups, from the recovery service or your separate backup
                    files. Keep those backups current before changing devices.
                  </p>
                </details>
                <details>
                  <summary>
                    Is there an Android app or browser extension?
                    <ChevronDown size={17} />
                  </summary>
                  <p>
                    This version runs in a browser on desktop and mobile. A
                    native Android app and a downloadable browser extension are
                    not available in this build.
                  </p>
                </details>
              </div>
            </section>
            <section className={styles.closing} aria-labelledby="closing-title" data-reveal>
              <Logo size={74} withText={false} />
              <h2 id="closing-title">Your wallet.<br /><span>Your move.</span></h2>
              <Link href={enterHref} className={styles.primaryCta}>
                {preview ? 'Open Chamelo' : 'Get started with Chamelo'}
                <ArrowRight size={19} />
              </Link>
              <a className={styles.importLink} href="#approvals">Try a shared payment</a>
            </section>
          </main>
          <footer className={styles.footer}>
            <Logo size={26} />
            <p>Adapt to more. Stay in control.</p>
            <a href="#main-content">Back to top ↑</a>
          </footer>
        </div>
      </div>
    </LandingRouteTransition>
  );
}
