import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import wasm from 'vite-plugin-wasm'
import fs from 'node:fs'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig(({ command }) => {
  const devKeyPath = '/tmp/vite-key.pem'
  const devCertPath = '/tmp/vite-cert.pem'
  const hasDevCertificate = command === 'serve' && fs.existsSync(devKeyPath) && fs.existsSync(devCertPath)

  return {
  plugins: [react(), wasm()],
  resolve: {
    alias: {
      fs: fileURLToPath(new URL('./src/shims/emptyNodeModule.js', import.meta.url)),
      path: fileURLToPath(new URL('./src/shims/emptyNodeModule.js', import.meta.url)),
    },
  },
  assetsInclude: ['**/*.wasm'],
  worker: {
    format: 'es',
  },
  build: {
    chunkSizeWarningLimit: 2100,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (/\/node_modules\/(react|react-dom|react-hook-form)\//.test(id)) {
            return 'vendor'
          }
          if (/\/node_modules\/browser-image-compression\//.test(id)) {
            return 'compression'
          }
        }
      }
    }
  },
  server: {
    port: 5332,
    watch: {
      ignored: [
        '**/packages/imaging-core/target/**',
        '**/desktop/dist/**',
        '**/dist/**',
      ],
    },
    https: hasDevCertificate
      ? {
          key: fs.readFileSync(devKeyPath),
          cert: fs.readFileSync(devCertPath),
        }
      : undefined,
    proxy: {
      '/api': {
        target: 'https://www.hhoyu.com',
        changeOrigin: true,
        secure: false,
      },
      '/uploads': {
        target: 'https://www.hhoyu.com',
        changeOrigin: true,
        secure: false,
      },
      '/socket.io': {
        target: 'wss://www.hhoyu.com',
        ws: true,
        changeOrigin: true,
        secure: false,
      }
    },
    allowedHosts: ['.loca.lt']
  }
  }
})
