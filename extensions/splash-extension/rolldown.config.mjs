import { defineConfig } from 'rolldown'

export default defineConfig({
  input: 'src/index.ts',
  output: { format: 'esm', file: 'dist/index.js' },
  platform: 'browser',
  inject: process.env.IS_DEV
    ? {}
    : { fetch: ['@tauri-apps/plugin-http', 'fetch'] },
})
