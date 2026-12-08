import { defineConfig, type Plugin } from 'vite';
import solid from 'vite-plugin-solid';
import fs from 'node:fs';
import path from 'node:path';

function desktopWorkerStubPlugin(): Plugin {
  const stubPath = path.resolve(__dirname, 'src/worker/webWorkerFactory.desktop.ts');
  return {
    name: 'sw-desktop-worker-stub',
    enforce: 'pre',
    resolveId(source) {
      if (source === './webWorkerFactory' || source.endsWith('/webWorkerFactory') || source.endsWith('/webWorkerFactory.ts')) {
        return stubPath;
      }
      return null;
    },
  };
}

export default defineConfig(({ mode }) => {
  const isDesktopBuild =
    mode === 'desktop' ||
    process.env.TAURI_DESKTOP === '1' ||
    Boolean(process.env.TAURI_ENV_PLATFORM);
  const basePath = isDesktopBuild ? './' : (process.env.VITE_BASE_PATH || '/');
  const pkgVersion = (() => {
    try {
      const raw = fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8');
      return (JSON.parse(raw) as { version?: string }).version || '0.1.0';
    } catch {
      return '0.1.0';
    }
  })();
  const appVersion = process.env.SW_UI_VERSION || pkgVersion;

  return {
    base: basePath,
    define: {
      __SW_APP_VERSION__: JSON.stringify(appVersion),
    },
    plugins: [isDesktopBuild ? desktopWorkerStubPlugin() : null, solid()].filter(Boolean),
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
  };
});
