import type { NextConfig } from 'next';

/**
 * Static export (ADR-005): no server rendering of wallet pages. Security headers
 * (CSP, HSTS, …) are applied by the CDN in production — see
 * infrastructure/web/headers.json — and by `next dev` locally via `headers()`
 * (ignored by `output: 'export'`, which is why the CDN config is authoritative).
 */
const apiOrigin = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8080';

const isDev = process.env.NODE_ENV !== 'production';

// Hedera Mainnet and Testnet transport endpoints used by @hashgraph/sdk's browser client:
//   - WebClient submits gRPC-web over HTTPS (fetch) to these explicitly listed nodes.
//   - Mirror-node REST reads (receipts, balances) use the selected network mirror host.
// There is no WebSocket transport. Origins are listed explicitly — no wildcards.
// Keep in sync with scripts/csp.mjs.
const hederaConnectSrc = [
  'https://testnet-node00-00-grpc.hedera.com',
  'https://testnet-node01-00-grpc.hedera.com',
  'https://testnet-node02-00-grpc.hedera.com',
  'https://testnet-node03-00-grpc.hedera.com',
  'https://testnet-node04-00-grpc.hedera.com',
  'https://testnet-node05-00-grpc.hedera.com',
  'https://testnet-node06-00-grpc.hedera.com',
  'https://testnet.mirrornode.hedera.com',
  // Mainnet SDK transports, pinned to the installed SDK's browser node list.
  'https://node00.swirldslabs.com',
  'https://node01-00-grpc.swirlds.com',
  'https://node03.swirldslabs.com',
  'https://node04.swirldslabs.com',
  'https://node05.swirldslabs.com',
  'https://node06.swirldslabs.com',
  'https://node07.swirldslabs.com',
  'https://node09.swirldslabs.com',
  'https://node10.swirldslabs.com',
  'https://node11.swirldslabs.com',
  'https://node12.swirldslabs.com',
  'https://node14.swirldslabs.com',
  'https://node15.swirldslabs.com',
  'https://node16.swirldslabs.com',
  'https://node17.swirldslabs.com',
  'https://node18.swirldslabs.com',
  'https://node19.swirldslabs.com',
  'https://node20.swirldslabs.com',
  'https://node21.swirldslabs.com',
  'https://node22.swirldslabs.com',
  'https://node24.swirldslabs.com',
  'https://node25.swirldslabs.com',
  'https://node26.swirldslabs.com',
  'https://node27.swirldslabs.com',
  'https://node28.swirldslabs.com',
  'https://node29.swirldslabs.com',
  'https://node30.swirldslabs.com',
  'https://node31.swirldslabs.com',
  'https://node32.swirldslabs.com',
  'https://node33.swirldslabs.com',
  'https://node34.swirldslabs.com',
  'https://mainnet-public.mirrornode.hedera.com',
].join(' ');

const csp = [
  "default-src 'self'",
  // Next.js injects inline bootstrap scripts; production CSP pins their hashes at deploy time.
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  // RPC traffic goes through the API proxy; custom RPCs are an explicit user setting.
  `connect-src 'self' https://ipfs.io/ipfs/ ${apiOrigin} ${hederaConnectSrc} http://127.0.0.1:8545 http://localhost:8545${isDev ? ' ws://localhost:3000 wss://relay.walletconnect.com wss://relay.walletconnect.org https://verify.walletconnect.com https://verify.walletconnect.org' : ''}`,
  ...(isDev ? ["frame-src 'self' http://127.0.0.1:5174"] : []),
  "worker-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
].join('; ');

const config: NextConfig = {
  output: 'export',
  reactStrictMode: true,
  poweredByHeader: false,
  images: { unoptimized: true },
  transpilePackages: ['@qd/bitcoin', '@qd/blockchain', '@qd/evm', '@qd/qd-account', '@qd/qd-crypto', '@qd/rpc', '@qd/shared-types', '@qd/transaction', '@qd/ui', '@qd/wallet-core'],
  ...(isDev
    ? {
        async headers() {
          return [
            {
              source: '/:path*',
              headers: [
                { key: 'Content-Security-Policy', value: csp },
                { key: 'X-Content-Type-Options', value: 'nosniff' },
                { key: 'Referrer-Policy', value: 'no-referrer' },
                { key: 'X-Frame-Options', value: 'DENY' },
                { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=(), payment=()' },
                { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
              ],
            },
          ];
        },
      }
    : {}),
};

export default config;
