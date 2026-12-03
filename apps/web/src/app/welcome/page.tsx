import type { Metadata } from 'next';
import { WalletLanding } from '@/features/landing/wallet-landing';

export const metadata: Metadata = {
  title: 'Chamelo — A wallet that adapts',
  description:
    'Individual and shared multi-chain wallets. Your keys, your control.',
};

/** Public introduction, reachable without disturbing an existing locked vault. */
export default function WelcomePreview() {
  return <WalletLanding preview />;
}
