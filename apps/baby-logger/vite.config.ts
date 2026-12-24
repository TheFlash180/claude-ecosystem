import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const base = process.env.VITE_BASE ?? '/';

export default defineConfig({
  base,
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'badge-96.png'],
      manifest: {
        name: 'Baby Logger',
        short_name: 'Baby Logger',
        description: 'Track feeds, sleep, nappies, and growth',
        theme_color: '#121018',
        background_color: '#121018',
        display: 'standalone',
        start_url: base,
        scope: base,
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        importScripts: [`${base}push-sw.js`],
        navigateFallback: `${base}index.html`,
        // No caching of Supabase replies here, unlike the other apps: a slow
        // request used to be answered with an old one that looked current.
        // The app keeps its own copy, with its age (src/lib/snapshot.ts).
      },
    }),
  ],
});
