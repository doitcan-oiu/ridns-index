import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { portalProxy } from './deploy/portal-proxy'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ['NEW_API_ORIGIN', 'VITE_'])
  const target = new URL(env.NEW_API_ORIGIN || 'https://api.ridns.com')
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password ||
      target.pathname !== '/' || target.search || target.hash) {
    throw new Error('NEW_API_ORIGIN must be an HTTP(S) origin without credentials, a path, query or fragment.')
  }
  const demo = env.VITE_DEMO === 'true'
  const local = { host: '127.0.0.1', cors: false, proxy: portalProxy(target, demo) }
  return {
    plugins: [react(), tailwind()],
    define: {
      'import.meta.env.VITE_SDK_ORIGIN': JSON.stringify(target.origin),
      'import.meta.env.VITE_DEMO': JSON.stringify(String(demo)),
    },
    server: {
      ...local,
      // Extend Vite's defaults to cover private service code and local SQLite data.
      fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/server/**', '**/*.sqlite*', '**/*.db', '**/*.db-*'] },
    },
    preview: local,
    build: { chunkSizeWarningLimit: 650 },
  }
})
