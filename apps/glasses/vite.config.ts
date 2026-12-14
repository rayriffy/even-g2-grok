import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import { dashboardWidget } from './widget/assets.ts'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, fileURLToPath(new URL('.', import.meta.url)))
  const gatewayBase = (env.VITE_GATEWAY_BASE_URL ?? env.VITE_GATEWAY_ORIGIN ?? '').trim().replace(/\/+$/, '')
  return {
    base: './',
    plugins: [tailwindcss(), dashboardWidget(gatewayBase)],
    optimizeDeps: { entries: ['index.html'] },
    server: {
      host: true, port: 5173,
      fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/reference/**', '**/g2-notes/**'] },
    },
    build: { target: 'es2022' },
  }
})
