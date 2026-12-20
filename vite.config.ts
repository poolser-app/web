import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import vercelConfig from './vercel.json' with { type: 'json' };

// Keep the local preview on the same security policy as the hosted app.
const releaseHeaders = vercelConfig.headers.find(({ source }) => source === '/(.*)');
if (!releaseHeaders) throw new Error('Missing release security headers');

const securityHeaders = Object.fromEntries(releaseHeaders.headers.map(({ key, value }) => [key, value]));

export default defineConfig({ plugins: [react()], preview: { headers: securityHeaders } });
