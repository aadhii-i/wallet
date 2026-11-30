import { Check, FileCheck2, Users } from 'lucide-react';
import styles from './landing-motion.module.css';

const steps = [
  {
    icon: FileCheck2,
    title: 'Review the payment',
    text: 'Check the recipient, network and fee together before anyone signs.',
  },
  {
    icon: Users,
    title: 'Approve as a group',
    text: 'Collect the required approvals. Supported flows add Threshold Raccoon approvals to native signing.',
  },
  {
    icon: Check,
    title: 'Confirm on the network',
    text: 'The native blockchain verifies the transaction. Follow its status and keep the receipt.',
  },
];

export function ThresholdStory() {
  return (
    <section
      className={styles.story}
      data-signing-story
      aria-labelledby="signing-story-heading"
    >
      <span className={styles.kicker}>Shared signing, explained</span>
      <h2 id="signing-story-heading">
        Shared control.
        <br />
        One step at a time.
      </h2>
      <p className={styles.storyIntro}>
        A payment moves forward when the group agrees.
      </p>
      <div className={styles.storyTrack}>
        <svg viewBox="0 0 900 40" preserveAspectRatio="none" aria-hidden="true">
          <path d="M150 20 H450" pathLength="100" data-signing-line />
          <path d="M450 20 H750" pathLength="100" data-signing-line />
        </svg>
        <ol>
          {steps.map(({ icon: Icon, title, text }, index) => (
            <li key={title} data-story-step={index}>
              <span className={styles.stepIcon}>
                <Icon size={24} strokeWidth={1.6} />
              </span>
              <span className={styles.stepNumber}>0{index + 1}</span>
              <h3>{title}</h3>
              <p>{text}</p>
            </li>
          ))}
        </ol>
      </div>
      <p className={styles.storyNote}>
        Shared wallets currently use supported testnets. Native blockchain
        signatures remain in use; this is not a fully quantum-safe transaction
        or fully distributed MPC.
      </p>
    </section>
  );
}
