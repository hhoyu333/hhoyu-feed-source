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
    // 调回合理阈值（之前 2100 只是掩盖了下面这些重型依赖没有被显式分包的问题）。
    chunkSizeWarningLimit: 500,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!/\/node_modules\//.test(id)) return undefined

          // 核心 React 运行时——几乎每个页面都要用，单独一个长期缓存的 vendor chunk。
          if (/\/node_modules\/(react|react-dom|react-hook-form|@hookform)\//.test(id)) {
            return 'vendor'
          }
          // react-router 变化频率低，单独拆开避免和业务代码一起失效缓存。
          if (/\/node_modules\/react-router(-dom)?\//.test(id)) {
            return 'router'
          }
          // @tanstack/react-query 数据层，体积不小且更新节奏和业务代码不同步。
          if (/\/node_modules\/@tanstack\/react-query\//.test(id)) {
            return 'react-query'
          }
          // DICOM/CBCT 影像三件套——只有 /dicom 系列懒加载路由会用到，体积非常大，
          // 必须显式独立分包，否则容易被 Rollup 并进体积过大的公共 chunk。
          if (/\/node_modules\/@cornerstonejs\//.test(id)) {
            return 'imaging-cornerstone'
          }
          if (/\/node_modules\/@kitware\/vtk\.js\//.test(id)) {
            return 'imaging-vtk'
          }
          if (/\/node_modules\/dicom-parser\//.test(id)) {
            return 'imaging-dicom-parser'
          }
          // 富文本编辑器，只在发帖/文章编辑相关组件里用到。
          if (/\/node_modules\/@tiptap\//.test(id)) {
            return 'editor'
          }
          if (/\/node_modules\/browser-image-compression\//.test(id)) {
            return 'compression'
          }
          if (/\/node_modules\/jszip\//.test(id)) {
            return 'jszip'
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
