import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  base: './',
  build: {
    rollupOptions: {
      output: { manualChunks: { flow: ['@xyflow/react'] } },
    },
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      scope: './',
      manifest: {
        id: './',
        name: 'StackAtlas',
        short_name: 'StackAtlas',
        description: 'Local-first developer control plane for project context, next steps, and dependencies',
        start_url: './',
        scope: './',
        display: 'standalone',
        theme_color: '#161922',
        background_color: '#161922',
        icons: [
          { src: './icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: './icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          // The mark stays inside the safe zone, so the same image can be masked.
          { src: './icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: './mark.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
      workbox: {
        cacheId: 'stackatlas',
        // Hash routes share the precached directory index at each deployment path.
        navigateFallback: null,
        globPatterns: ['**/*.{html,js,css,svg,png,woff,woff2,webmanifest}'],
      },
    }),
  ],
})
