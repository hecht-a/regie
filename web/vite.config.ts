import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// `npm run build` écrit la page dans dist/, que le programme Go embarque.
// `npm run dev` sert la page avec rechargement à chaud et relaie /api vers Régie,
// lancé à côté en mode démo (regie --demo --listen 127.0.0.1:8787).
export default defineConfig({
  plugins: [react()],
  // React Flow pèse lourd, mais la page est servie par le PC d'à côté, d'un seul tenant.
  build: { chunkSizeWarningLimit: 800 },
  server: {
    proxy: { '/api': 'http://127.0.0.1:8787' },
  },
})
