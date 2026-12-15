// Builds a strict, hash-based Content-Security-Policy for each exported page
// (spec §7.5 / ADR-005). No 'unsafe-inline' or 'unsafe-eval' for scripts.
//
//   node scripts/csp.mjs            → writes out/_headers (Netlify / Cloudflare Pages format)
//   import { cspForHtml } from ...  → used by scripts/serve-static.mjs
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const INLINE_SCRIPT = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;

// Hedera Mainnet and Testnet transport endpoints used by @hashgraph/sdk's browser client:
//   - WebClient submits gRPC-web over HTTPS (fetch) to these explicitly listed nodes.
//   - Mirror-node REST reads (receipts, balances) use the selected network mirror host.
// There is no WebSocket transport. Origins are listed explicitly — no wildcards.
// Keep in sync with next.config.ts.
const HEDERA_CONNECT_SRC = [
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
];

export function inlineScriptHashes(html) {
  const hashes = new Set();
  for (const m of html.matchAll(INLINE_SCRIPT)) {
    const body = m[1] ?? '';
    if (body.length === 0) continue;
    hashes.add(`'sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}'`);
  }
  return [...hashes];
}

export function cspForHtml(html, { apiOrigin, extraConnect = [] } = {}) {
  const hashes = inlineScriptHashes(html);
  if (process.env.NEXT_PUBLIC_ENABLE_SEPOLIA_CONNECT === 'true') {
    extraConnect = [...extraConnect, 'wss://relay.walletconnect.com', 'wss://relay.walletconnect.org',
      'https://verify.walletconnect.com', 'https://verify.walletconnect.org'];
  }
  return [
    "default-src 'none'",
    `script-src 'self' ${hashes.join(' ')}`.trim(),
    // Framer Motion and Next set inline style attributes.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self' https://ipfs.io/ipfs/ ${apiOrigin ?? ''} ${HEDERA_CONNECT_SRC.join(' ')} ${extraConnect.join(' ')}`.replace(/\s+/g, ' ').trim(),
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
    'upgrade-insecure-requests',
  ].join('; ');
}

export const STATIC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
};

function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const out = fileURLToPath(new URL('../out', import.meta.url));
  // An empty NEXT_PUBLIC_API_URL means the API shares the page's origin
  // (wallet-api serving the export via WEB_DIR): 'self' already covers it.
  const apiOrigin = process.env.NEXT_PUBLIC_API_URL ?? 'https://api.qdwallet.example';
  // Test builds only (e.g. a local Anvil for E2E). Production builds leave it unset.
  const extraConnect = (process.env.EXTRA_CONNECT_SRC ?? '').split(' ').filter(Boolean);
  const lines = [];
  for (const file of walk(out).filter((f) => f.endsWith('.html'))) {
    const rel = relative(out, file).split(sep).join('/');
    const route = '/' + rel.replace(/(^|\/)index\.html$/, '').replace(/\.html$/, '');
    lines.push(route, `  Content-Security-Policy: ${cspForHtml(readFileSync(file, 'utf8'), { apiOrigin, extraConnect })}`);
    for (const [k, v] of Object.entries(STATIC_HEADERS)) lines.push(`  ${k}: ${v}`);
    lines.push('');
  }
  writeFileSync(join(out, '_headers'), lines.join('\n'));
  console.log(`wrote ${join(out, '_headers')} for ${lines.filter((l) => l.startsWith('/')).length} routes`);
}
