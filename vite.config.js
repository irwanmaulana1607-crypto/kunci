import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5180,
    strictPort: true,
    proxy: {
      '/api/admin': 'http://127.0.0.1:3001',
      '/api': 'http://127.0.0.1:3001',
    },
  },
})
