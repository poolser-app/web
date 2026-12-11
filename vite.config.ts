import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Release response headers, applied to `vite preview` so the production bundle can be checked locally.
// Hosting must send the same set; docs/RELEASE.md explains each source. Artwork is fetched and shown as blob URLs.
const connect = [
  "'self'",
  'https://*.infura.io',
  'https://*.drpc.org',
  'https://mainnet.megaeth.com',
  'https://rpc.monad.xyz',
  'https://api.coingecko.com',
  'https://coins.llama.fi',
  'https://api.geckoterminal.com',
  'https://coin-images.coingecko.com',
  'https://token-icons.llamao.fi',
  'https://icons.llamao.fi',
];
export const securityHeaders = {
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    `connect-src ${connect.join(' ')}`,
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; '),
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

export default defineConfig({ plugins: [react()], preview: { headers: securityHeaders } });
