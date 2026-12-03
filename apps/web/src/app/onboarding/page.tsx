'use client';

import { useVaultGate } from '@/lib/gate';
import { WalletLanding } from '@/features/landing/wallet-landing';

export default function Welcome() {
  const { ready } = useVaultGate('no-vault');
  return ready ? <WalletLanding /> : null;
}
