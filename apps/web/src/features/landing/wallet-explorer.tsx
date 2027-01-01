'use client';

import { useRef, useState } from 'react';
import {
  ArrowRight, Check, CircleCheck, LockKeyhole, RotateCcw, X,
} from 'lucide-react';
import { BITCOIN_NETWORKS, EVM_NETWORKS, HEDERA_NETWORKS } from '@qd/blockchain';
import {
  EthereumLogo, BitcoinLogo, HederaLogo, BaseLogo, ArbitrumLogo, PolygonLogo,
} from '@/components/ui/chain-logos';
import styles from './wallet-explorer.module.css';

const people = ['Maya', 'Leo', 'Sam'];
type Vote = 'Approve' | 'Reject';
const threshold = 2;

/** Sample proposals never touch the wallet store or the signing worker. */
export function ApprovalDemo() {
  const panel = useRef<HTMLDivElement>(null);
  const [votes, setVotes] = useState<Record<string, Vote>>({});
  const count = (choice: Vote) => Object.values(votes).filter(v => v === choice).length;
  const approvals = count('Approve');
  const ready = approvals >= threshold;
  const rejected = people.length - count('Reject') < threshold;
  const finished = ready || rejected;
  const needed = threshold - approvals;

  function vote(person: string, choice: Vote) {
    setVotes(current => ({ ...current, [person]: choice }));
    // The pressed control is replaced by a status. Keep keyboard focus in the demo.
    requestAnimationFrame(() => {
      const next = panel.current?.querySelector<HTMLButtonElement>('[data-vote]')
        ?? panel.current?.querySelector<HTMLButtonElement>('button');
      next?.focus({ preventScroll: true });
    });
  }

  return (
    <section id="approvals" className={styles.section} aria-labelledby="approval-title" data-reveal>
      <div className={styles.copy}>
        <span className={styles.kicker}>Shared wallet demo</span>
        <h2 id="approval-title">3 members.<br /><em>2 approvals.</em></h2>
        <p>
          A team wants to pay a designer. Choose how each member votes.
          Any two approvals move this proposal to signing. Two rejections stop it.
        </p>
        <p className={styles.note}>Practice only. No wallet is connected and no funds move.</p>
      </div>
      <div ref={panel} className={styles.panel}>
        <div className={styles.panelHeader}>
          <span>Design invoice · Sepolia</span>
          <button type="button" onClick={() => setVotes({})} className={styles.reset}>
            <RotateCcw size={14} /> Reset
          </button>
        </div>
        <strong className={styles.amount}>0.05 ETH</strong>
        <div>
          {people.map((person) => (
            <div key={person} className={styles.member}>
              <span className={styles.avatar} aria-hidden="true">{person[0]}</span>
              <b>{person}</b>
              {votes[person] ? (
                <span className={styles.choice} data-approved={votes[person] === 'Approve'}>
                  {votes[person] === 'Approve' ? <Check size={16} /> : <X size={16} />}
                  {votes[person] === 'Approve' ? 'Approved' : 'Rejected'}
                </span>
              ) : finished ? (
                <span className={styles.choice}>No vote</span>
              ) : (
                <div className={styles.actions}>
                  {(['Approve', 'Reject'] as const).map(choice => (
                    <button type="button" key={choice} aria-label={`${choice} as ${person}`}
                      data-vote onClick={() => vote(person, choice)}>
                      {choice}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
        <div className={styles.meter} aria-hidden="true">
          {[1, 2].map(step => <span key={step} data-active={step <= approvals} />)}
        </div>
        <div className={styles.status} role="status">
          <span>{approvals} of {threshold} approvals</span>
          <b>{ready ? 'Ready to sign' : rejected ? 'Proposal rejected' :
            `${needed} more needed`}</b>
        </div>
      </div>
    </section>
  );
}

const networks = [
  { name: 'Ethereum', id: 'sepolia', icon: EthereumLogo },
  { name: 'Base', id: 'base-sepolia', icon: BaseLogo },
  { name: 'Arbitrum', id: 'arbitrum-sepolia', icon: ArbitrumLogo },
  { name: 'Polygon', id: 'amoy', icon: PolygonLogo },
  { name: 'Bitcoin', id: 'btc-testnet4', icon: BitcoinLogo },
  { name: 'Hedera', id: 'hedera-testnet', icon: HederaLogo },
];

const testnets = [...EVM_NETWORKS, ...BITCOIN_NETWORKS, ...HEDERA_NETWORKS];

export function NetworkExplorer() {
  const [selected, setSelected] = useState('sepolia');
  const network = testnets.find(entry => entry.id === selected);
  return (
    <section id="chains" className={styles.chains} aria-labelledby="chains-heading" data-reveal>
      <div className={styles.copy}>
        <span className={styles.kicker}>Network explorer</span>
        <h2 id="chains-heading">Different chains.<br /><em>The same home.</em></h2>
        <p>Pick a chain to see its test network and fee currency. Availability depends on wallet mode. Shared wallets currently use supported testnets.</p>
      </div>
      <div className={styles.networks} role="group" aria-label="Explore a chain">
        {networks.map(({ name, id, icon: Icon }) => (
          <button key={id} type="button" aria-pressed={id === selected}
            onClick={() => setSelected(id)}>
            <Icon size={26} />{name}
          </button>
        ))}
      </div>
      <div className={styles.networkInfo} aria-live="polite" aria-atomic="true">
        {network && <dl>
          <div><dt>Test network</dt><dd>{network.name}</dd></div>
          <div><dt>Fee currency</dt><dd>{network.nativeCurrency.symbol}</dd></div>
          <div><dt>{network.family === 'evm' ? 'Chain ID' : 'Network family'}</dt>
            <dd>{network.family === 'evm' ? network.chainId : network.family === 'bitcoin' ? 'Bitcoin' : 'Hedera'}</dd>
          </div>
          <div><dt>Explorer</dt><dd>{network.explorer?.name}</dd></div>
        </dl>}
      </div>
    </section>
  );
}

const fields = ['Recipient', 'Amount', 'Network'];
const examples = [
  { order: ['Studio', '0.02 ETH', 'Ethereum Sepolia'], field: 1, changed: '0.20 ETH',
    why: 'Moving the decimal point made the payment ten times larger.' },
  { order: ['Team wallet', '0.05 ETH', 'Base Sepolia'], field: 2, changed: 'Arbitrum Sepolia',
    why: 'Both networks use ETH, but the requested network was Base Sepolia.' },
  { order: ['Design fund', '12 POL', 'Polygon Amoy'], field: 0, changed: 'Dev fund',
    why: 'The recipient changed from Design fund to Dev fund. Check the full destination address in the wallet.' },
];

export function PaymentPractice() {
  const firstChoice = useRef<HTMLButtonElement>(null);
  const [round, setRound] = useState(0);
  const [guess, setGuess] = useState<number>();
  const example = examples[round]!;
  const solved = guess === example.field;
  const last = round === examples.length - 1;
  return (
    <section id="practice" className={`${styles.section} ${styles.practice}`} aria-labelledby="practice-title" data-reveal>
      <div className={styles.copy}>
        <span className={styles.kicker}><LockKeyhole size={16} /> Payment review</span>
        <h2 id="practice-title">Spot the<br /><em>change.</em></h2>
        <p>Compare the request with the wallet preview. One detail changed. Select the row that needs a second look.</p>
        <p className={styles.note}>Practice with three fictional payments. No signatures or personal details needed.</p>
      </div>
      <div className={styles.panel}>
        <div className={styles.panelHeader}>
          <span>Example {round+1} of {examples.length}</span>
          <span>{solved ? 'Checked' : 'Review payment'}</span>
        </div>
        <div className={styles.labels}><span>Request</span><span>Wallet preview</span></div>
        {fields.map((field, i) => (
          <button className={styles.review} key={field} type="button"
            ref={i === 0 ? firstChoice : undefined}
            aria-label={`${field}. Requested ${example.order[i]}. Preview ${example.field === i ? example.changed : example.order[i]}.`}
            aria-pressed={guess === i}
            aria-disabled={solved}
            onClick={() => { if (!solved) setGuess(i); }}>
            <small>{field}</small>
            <span>{example.order[i]}</span>
            <span>{example.field === i ? example.changed : example.order[i]}</span>
            {solved && guess === i && <CircleCheck size={18} />}
          </button>
        ))}
        <div role="status" className={styles.feedback}>
          {solved ? example.why : guess !== undefined ? `${fields[guess]} matches. Try another row.` : 'Which detail changed?'}
        </div>
        <button type="button" className={styles.next} disabled={!solved}
          onClick={() => {
            setRound((round + 1) % examples.length);
            setGuess(undefined);
            firstChoice.current?.focus({ preventScroll: true });
          }}>
          {last ? 'Practice again' : 'Next example'} {last ? <RotateCcw size={16} /> : <ArrowRight size={16} />}
        </button>
      </div>
    </section>
  );
}
