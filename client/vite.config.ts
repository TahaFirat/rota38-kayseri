import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'Rota38 — Kayseri Canlı Ulaşım',
        short_name: 'Rota38',
        description: 'Kayseri gerçek zamanlı tramvay, otobüs, 3D Erciyes haritası ve akıllı rota rehberi',
        theme_color: '#F5F6F8',
        background_color: '#F5F6F8',
        display: 'standalone',
        lang: 'tr',
        icons: [
          {
            src: '/icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        navigateFallback: null,
        // Never freeze index.html or JS bundles behind stale precache; always prefer fresh network!
        globPatterns: ['**/*.{svg,woff2}'],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/assets/3d/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'rota38-studio-3d-v1',
              expiration: { maxEntries: 24, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
          {
            urlPattern: ({ request }) =>
              request.mode === 'navigate' ||
              request.destination === 'script' ||
              request.destination === 'style',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'rota38-app-shell-v2',
              networkTimeoutSeconds: 4,
              expiration: { maxEntries: 40, maxAgeSeconds: 60 * 60 * 12 },
            },
          },
          {
            urlPattern: ({ url }) =>
              url.pathname.startsWith('/api/lines') || url.pathname.startsWith('/api/services'),
            handler: 'NetworkFirst',
            options: {
              cacheName: 'rota38-transit-api-v2',
              networkTimeoutSeconds: 4,
              expiration: { maxEntries: 120, maxAgeSeconds: 60 * 60 * 6 },
            },
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, '../shared'),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-maplibre': ['maplibre-gl'],
          'vendor-motion': ['framer-motion', 'lucide-react'],
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3801',
        changeOrigin: true,
      },
    },
  },
});
