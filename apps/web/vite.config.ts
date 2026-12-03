import { defineConfig } from 'vite';
import solid from 'vite-plugin-solid';

const isDesktopBuild =
  process.env.TAURI_DESKTOP === '1' || Boolean(process.env.TAURI_ENV_PLATFORM);
const basePath = isDesktopBuild ? './' : (process.env.VITE_BASE_PATH || '/');

export default defineConfig({
  base: basePath,
  plugins: [solid()],
  clearScreen: false,
  publicDir: isDesktopBuild ? false : 'public',
  build: {
    target: 'esnext',
    outDir: isDesktopBuild ? 'dist-desktop' : 'dist',
  },
  worker: {
    format: 'es',
  },
  server: {
    port: 5173,
    strictPort: Boolean(process.env.TAURI_ENV_PLATFORM),
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'credentialless',
    },
  },
});
