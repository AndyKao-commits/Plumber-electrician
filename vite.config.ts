import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertCanonicalReleaseBuild } from './src/lib/workspaceReleaseConfig.ts'

const rootDir = path.dirname(fileURLToPath(import.meta.url))

/** Allow Cursor app secrets (SUPABASE_*) and local Vite (.env.local VITE_*) alike. */
const supabaseUrl =
  process.env.SUPABASE_URL ||
  process.env.VITE_SUPABASE_URL || ''
const supabaseAnonKey =
  process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || ''

export default defineConfig({
  define: {
    'import.meta.env.VITE_DEPLOYMENT_ENV': JSON.stringify(process.env.VERCEL_ENV || process.env.VITE_DEPLOYMENT_ENV || ''),
    'import.meta.env.VITE_PREVIEW_READ_ONLY': JSON.stringify(
      process.env.VERCEL_ENV === 'preview' && process.env.VITE_PREVIEW_READ_ONLY === 'true' ? 'true' : 'false',
    ),
    'import.meta.env.SUPABASE_URL': JSON.stringify(supabaseUrl),
    'import.meta.env.SUPABASE_ANON_KEY': JSON.stringify(supabaseAnonKey),
    'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(
      process.env.VITE_SUPABASE_URL || supabaseUrl,
    ),
    'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(
      process.env.VITE_SUPABASE_ANON_KEY || supabaseAnonKey,
    ),
  },
  // Separate document-generation libraries from the app entry so static assets
  // stay below Workbox's 2 MiB per-file limit. No business-data caching changes.
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [{ name: 'document-tools', test: /node_modules[\/](jspdf|html2canvas|jszip)[\/]/ }],
        },
      },
    },
  },
  plugins: [
    {
      name: 'validate-canonical-production-build',
      apply: 'build',
      configResolved(config) {
        assertCanonicalReleaseBuild({
          contract: config.env.VITE_WORKSPACE_IDENTITY_CONTRACT,
          ciEnabled: config.env.VITE_CANONICAL_WORKSPACE_CI,
          origin: config.env.VITE_CANONICAL_APP_ORIGIN,
          deployment: process.env.VERCEL_ENV || process.env.VITE_DEPLOYMENT_ENV,
          url: process.env.VITE_SUPABASE_URL || supabaseUrl,
          anonKey: process.env.VITE_SUPABASE_ANON_KEY || supabaseAnonKey,
        })
      },
    },
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg'],
      includeManifestIcons: false,
      manifest: {
        name: '工程管家',
        short_name: '工程管家',
        description: '水電工程行出勤、工地與採購管理',
        theme_color: '#172C3C',
        background_color: '#EEF3F4',
        display: 'standalone',
        start_url: '/',
        lang: 'zh-Hant',
        icons: [
          {
            src: '/app-icon-v2-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/app-icon-v2-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
          {
            src: '/favicon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        // Online-only: cache build assets, never business images or offline navigation.
        navigateFallback: null,
        importScripts: ['/push-notifications.js'],
        globPatterns: ['**/*.{js,css,svg,woff,woff2,ico}'],
        runtimeCaching: [],
      },
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(rootDir, 'src'),
    },
  },
})
