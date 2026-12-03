'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  CircleHelp,
  Globe2,
  KeyRound,
  Layers3,
  Pause,
  Play,
  Menu,
  Moon,
  ShieldCheck,
  Sun,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { Logo } from '@/components/wallet/logo';
import styles from './wallet-landing.module.css';
import motionStyles from './landing-motion.module.css';
import { TiltCard } from '@/components/ui/tilt-card';
import { SecurityScene } from './security-scene';
import { DashboardDemo } from './dashboard-demo';
import { ThresholdStory } from './threshold-story';
import { useLandingMotion } from './motion-policy';
import { useCompactMotion } from './use-compact-motion';
import { useLandingScroll } from './use-landing-scroll';
import { LandingRouteTransition } from '@/components/landing-route-transition';
import 'lenis/dist/lenis.css';

const networks = [
  'Ethereum',
  'Base',
  'Arbitrum',
  'Polygon',
  'Bitcoin',
  'Hedera',
];
const features = [
  {
    icon: KeyRound,
    title: 'Your keys. Your control.',
    text: 'Create and protect your individual wallet keys on your own device.',
  },
  {
    icon: ArrowUpRight,
    title: 'A clearer way to transact.',
    text: 'See the network, recipient and fee before you approve a payment.',
  },
  {
    icon: Users,
    title: 'Yours, or yours together.',
    text: 'Choose an individual wallet or approve payments with your group.',
  },
  {
    icon: Layers3,
    title: 'More chains. One place.',
    text: 'Keep your accounts organised across six blockchain ecosystems.',
  },
];
const previewActions = [
  { icon: ArrowUpRight, label: 'Send' },
  { icon: ArrowDownLeft, label: 'Receive' },
  { icon: Users, label: 'Shared' },
];

/** Decorative illustration: never reads balances, accounts, or signing state. */
function WalletPreview() {
  return (
    <figure
      className={styles.visual}
      aria-label="Illustration of Chamelo on a laptop and phone"
    >
      <div className={styles.visualGlow} data-hero-glow />
      <div className={styles.laptop} aria-hidden="true" data-laptop-tilt>
        {/* The mascot shares the laptop's transform, keeping its feet on the bezel. */}
        <img
          className={styles.mascot}
          src="/images/chamelo-chameleon.png"
          alt=""
          width="2172"
          height="724"
          fetchPriority="high"
        />
        <div className={styles.laptopScreen}>
          <aside className={styles.previewSidebar}>
            <Logo size={25} />
            <span className={styles.previewSelected}>
              <Wallet size={14} /> Overview
            </span>
            <span>
              <Layers3 size={14} /> Assets
            </span>
            <span>
              <ArrowUpRight size={14} /> Send
            </span>
            <span>
              <ArrowDownLeft size={14} /> Receive
            </span>
            <span>
              <Users size={14} /> Shared wallets
            </span>
            <span>
              <ShieldCheck size={14} /> Security
            </span>
          </aside>
          <div className={styles.previewMain}>
            <div className={styles.previewTop}>
              <span>
                <Wallet size={13} /> My wallet <ChevronDown size={12} />
              </span>
              <span className={styles.testnet}>Testnet</span>
            </div>
            <div className={styles.previewBalance}>
              <span>Balance on Ethereum Sepolia</span>
              <strong>0.00 ETH</strong>
              <small>Your next chapter starts here.</small>
            </div>
            <div className={styles.previewActions}>
              {previewActions.map(({ icon: Icon, label }) => (
                <span key={label}>
                  <Icon size={21} />
                  {label}
                </span>
              ))}
            </div>
            <div className={styles.previewAssets}>
              <div>
                Your accounts <span>View all →</span>
              </div>
              {['Ethereum', 'Bitcoin', 'Hedera'].map((name, index) => (
                <div key={name}>
                  <i className={styles[`coin${index}`]}>
                    {['Ξ', '₿', 'ℏ'][index]}
                  </i>
                  <b>{name}</b>
                  <span>Ready to explore</span>
                </div>
              ))}
            </div>
          </div>
        </div>
        <div className={styles.laptopBase} />
      </div>
      <div className={styles.phone} aria-hidden="true" data-phone-parallax>
        <div className={styles.phoneNotch} />
        <span className={styles.phoneTime}>9:41</span>
        <Logo size={45} withText={false} />
        <strong>Chamelo</strong>
        <div className={styles.phoneRibbon} />
        <p>
          A wallet that
          <br />
          moves with you.
        </p>
        <span className={styles.phoneCta}>
          Create wallet <ArrowRight size={12} />
        </span>
        <small>Import a wallet</small>
        <div className={styles.phoneBar} />
      </div>
      <figcaption>Illustrative preview · No live balances</figcaption>
    </figure>
  );
}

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
        className={`${styles.landing} ${light ? styles.light : ''}`}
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
                <span className={styles.eyebrow}>
                  <ShieldCheck size={15} /> Your wallet. Your way.
                </span>
                <h1 id="hero-heading">
                  {['A', 'multi-chain', 'wallet.'].map((word) => (
                    <span key={word} data-hero-word>
                      {word}{' '}
                    </span>
                  ))}
                  <br />
                  {['Built', 'to'].map((word) => (
                    <span key={word} data-hero-word>
                      {word}{' '}
                    </span>
                  ))}
                  <span className={styles.accent} data-hero-word>
                    adapt.
                  </span>
                </h1>
                <p>
                  One place for your digital assets. A space to share control.
                  Meet Chamelo — a wallet for you, and the people you trust.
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
              <WalletPreview />
            </section>
            <section
              className={styles.values}
              aria-label="Wallet highlights"
              data-reveal
            >
              <div>
                <ShieldCheck />
                <p>
                  <strong>Self-custodial</strong>
                  <span>Your individual keys stay with you.</span>
                </p>
              </div>
              <div>
                <Layers3 />
                <p>
                  <strong>Multi-chain</strong>
                  <span>Six ecosystems. One familiar wallet.</span>
                </p>
              </div>
              <div>
                <Users />
                <p>
                  <strong>Better together</strong>
                  <span>Shared wallets with group approvals.</span>
                </p>
              </div>
            </section>
            <section
              id="features"
              className={styles.features}
              aria-label="Features"
              data-reveal
            >
              {features.map(({ icon: Icon, title, text }) => (
                <div key={title} data-reveal-item>
                  <TiltCard enabled={animate}>
                    <div
                      className={`${motionStyles.featureFloat} ${animate ? motionStyles.floating : ''}`}
                    >
                      <Icon size={29} strokeWidth={1.6} />
                      <h2>{title}</h2>
                      <p>{text}</p>
                    </div>
                  </TiltCard>
                </div>
              ))}
            </section>
            <DashboardDemo enabled={animate} />
            <ThresholdStory />
            <section
              id="chains"
              className={styles.chains}
              aria-labelledby="chains-heading"
              data-reveal
            >
              <div>
                <span className={styles.sectionLabel}>
                  A little less switching
                </span>
                <h2 id="chains-heading">
                  Different chains.
                  <br /> The same home.
                </h2>
              </div>
              <div className={styles.networks}>
                {networks.map((name) => (
                  <span key={name}>
                    <Check size={14} />
                    {name}
                  </span>
                ))}
                <p>
                  Network availability depends on wallet mode. Shared wallets
                  currently use supported testnets.
                </p>
              </div>
            </section>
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
