'use client';
import { Check, ChevronRight } from 'lucide-react';
import type { SharedView } from '@/lib/shared-navigation';

/** Guides the existing lifecycle without advancing a signing or membership step. */
export function SharedSetupChecklist({
  participants,
  approvals,
  keyReady,
  accounts,
  onOpen,
}: {
  participants: number;
  approvals: number;
  keyReady: boolean;
  accounts: number;
  onOpen: (view: SharedView) => void;
}) {
  const steps = [
    {
      title: 'Group created · review people',
      body: `${participants} participant${participants === 1 ? '' : 's'} · ${approvals} EVM approval${approvals === 1 ? '' : 's'} required. Invite people before activating if needed.`,
      done: participants > 0,
      view: 'people' as const,
    },
    {
      title: 'Activate group security',
      body: keyReady
        ? 'Your current group key is ready.'
        : 'Complete security setup together. Keep each participant’s encrypted share backup.',
      done: keyReady,
      view: 'setup' as const,
    },
    {
      title: 'Add spending accounts',
      body: accounts
        ? `${accounts} account${accounts === 1 ? '' : 's'} added. Each network still needs its own activation checks.`
        : 'Create an account your group will spend from.',
      done: accounts > 0,
      view: 'setup' as const,
    },
    {
      title: 'Activate a network & receive',
      body: 'Open receiving details and complete that network’s checks before adding test funds.',
      done: false,
      view: 'assets' as const,
    },
  ];
  return (
    <section
      aria-label="Shared wallet setup checklist"
      className="mb-6 rounded-3xl border border-line bg-surface p-4 sm:p-5"
    >
      <h3 className="font-semibold">Set up your shared wallet</h3>
      <p className="mt-1 text-sm text-muted">
        Follow these steps. Payments remain subject to the existing network and group signing rules.
      </p>
      <ol className="mt-4 grid gap-3 sm:grid-cols-2">
        {steps.map((step, index) => (
          <li key={step.title}>
            <button
              type="button"
              onClick={() => onOpen(step.view)}
              className="flex h-full w-full items-start gap-3 rounded-2xl border border-line p-3 text-left hover:bg-surface-hover"
            >
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm ${step.done ? 'bg-primary-soft text-primary' : 'bg-sunken text-muted'}`}
              >
                {step.done ? <Check size={16} aria-label="Complete" /> : index + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">{step.title}</span>
                <span className="mt-1 block text-xs leading-5 text-muted">{step.body}</span>
              </span>
              <ChevronRight size={15} className="mt-1 shrink-0 text-subtle" />
            </button>
          </li>
        ))}
      </ol>
      {(!keyReady || accounts === 0) && <button type="button" onClick={() => onOpen('setup')} className="mt-4 min-h-11 rounded-full bg-primary px-5 text-sm font-semibold text-on-primary">Continue setup</button>}
    </section>
  );
}
