// vite.config.ts
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(__dirname, './src') } },
  // Dev server: this machine only by default (no cors:true, Vite's host check on). A phone on the LAN needs
  // `npm run dev -- --host`; a Cloudflare quick tunnel needs VITE_USE_TUNNEL=true, which alone opens the
  // network binding, allows *.trycloudflare.com hosts and sets the tunnel HMR socket.
  server: {
    port: 3000,
    ...(process.env.VITE_USE_TUNNEL === 'true' && {
      host: '0.0.0.0',
      allowedHosts: ['.trycloudflare.com'],
      hmr: {
        clientPort: 443,
        protocol: 'wss'
      }
    })
  },
  define: { global: 'globalThis' },
  build: {
    modulePreload: {
      // Preload every lazily imported chunk itself too (Vite skips the preload when a chunk has no other
      // dependency). A failed <link rel=modulepreload> names its file in every browser, Safari included, so
      // the projects pages can fetch it again past a cached 404 (ProjectsRouteBoundary.tsx). Same request
      // as the import that follows: nothing extra is downloaded.
      resolveDependencies: (filename, deps, { hostType }) =>
        hostType !== 'js' || deps.includes(filename) ? deps : [filename, ...deps],
    },
  },
  // ES-module workers: the GeoTIFF converter worker (src/features/projects/raster) uses geotiff.js,
  // which lazy-loads its decoders with dynamic import() — IIFE workers cannot code-split.
  worker: { format: 'es' }
})
