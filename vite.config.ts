import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath, URL } from 'node:url';

// base './' позволяет публиковать сборку и в корне домена, и в подкаталоге
// GitHub Pages (/<repo>/), не меняя конфиг.
export default defineConfig(() => ({
  base: process.env.VITE_BASE ?? './',
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png', 'robots.txt'],
      manifest: {
        name: 'Pastry OS — кондитерская',
        short_name: 'Pastry OS',
        description:
          'Склад, рецепты, заказы и финансы кондитера. Работает офлайн, данные хранятся на устройстве.',
        lang: 'ru',
        dir: 'ltr',
        start_url: './',
        scope: './',
        display: 'standalone',
        display_override: ['standalone', 'fullscreen'],
        orientation: 'portrait',
        background_color: '#f6f2ee',
        theme_color: '#f6f2ee',
        categories: ['business', 'productivity', 'food'],
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        shortcuts: [
          { name: 'Новый заказ', url: './#/orders/new', description: 'Создать заказ' },
          { name: 'Календарь', url: './#/calendar', description: 'Заказы по дням' },
          { name: 'Склад', url: './#/inventory', description: 'Остатки и закупки' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
        clientsClaim: false,
        skipWaiting: false,
      },
      devOptions: { enabled: false },
    }),
  ],
  build: {
    target: 'es2020',
    sourcemap: false,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom'],
          charts: ['recharts'],
          forms: ['react-hook-form', '@hookform/resolvers', 'zod'],
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./tests/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'tests/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8' as const,
      include: ['src/domain/**', 'src/services/**'],
      thresholds: { lines: 70, functions: 70 },
    },
  },
}));
