import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    ssr: 'src/entry-server.tsx',
    outDir: '.ssr-temp',
    emptyOutDir: true,
  },
  ssr: {
    noExternal: ['lucide-react', 'framer-motion'],
  },
})
