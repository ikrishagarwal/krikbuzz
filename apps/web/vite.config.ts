import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [VitePWA({ strategies: 'injectManifest', srcDir: 'src', filename: 'sw.ts', registerType: 'prompt', injectRegister: false,
    manifest: { name: 'Krikbuzz Live', short_name: 'Krikbuzz', description: 'Live cricket and your latest offline scorecard', start_url: '/', display: 'standalone', theme_color: '#153f35', background_color: '#f7f6f1',
      icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }] },
    injectManifest: { globPatterns: ['**/*.{js,css,html,png,svg,woff2}'] },
  })],
  server: { proxy: { '/api': 'http://127.0.0.1:3000', '/ws': { target: 'ws://127.0.0.1:3000', ws: true } } },
});
