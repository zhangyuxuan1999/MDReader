import { defineConfig, type Plugin } from 'vite';
import { siteHeaders } from './scripts/site-headers.ts';

/** dist/_headers, from the files of this very build. `post`: the render worker's files are in the bundle by then. */
const headersOfTheSite = (): Plugin => ({
  name: 'mdr:site-headers',
  apply: 'build',
  enforce: 'post',
  generateBundle(_options, bundle) {
    const files = Object.values(bundle).map((f) => ({ name: f.fileName, size: f.type === 'chunk' ? f.code.length : f.source.length }));
    this.emitFile({ type: 'asset', fileName: '_headers', source: siteHeaders(files) });
  },
});

export default defineConfig({
  base: './',
  plugins: [headersOfTheSite()],
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 1500,
  },
  server: { port: 5173, strictPort: false },
});
