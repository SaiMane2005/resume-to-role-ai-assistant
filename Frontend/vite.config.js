import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

function readOrigin(value, name) {
  if (URL.canParse(value)) {
    const url = new URL(value)
    if (['http:', 'https:'].includes(url.protocol) && url.origin === value) return url.origin
  }
  throw new Error(`${name} must be an HTTP or HTTPS origin without credentials or a path.`)
}

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, fileURLToPath(new URL('.', import.meta.url)), ['VITE_API_ORIGIN', 'DEV_API_PROXY_TARGET'])
  const publicOrigin = env.VITE_API_ORIGIN?.trim()
  if (publicOrigin) readOrigin(publicOrigin, 'VITE_API_ORIGIN')

  return {
    plugins: [react()],
    server: command === 'serve' ? {
      proxy: {
        '/api': {
          target: readOrigin(env.DEV_API_PROXY_TARGET?.trim() || 'http://127.0.0.1:3000', 'DEV_API_PROXY_TARGET'),
        },
      },
    } : undefined,
  }
})
