import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { cpSync, existsSync } from 'node:fs';

// O leitor de PDF busca fontes, alfabetos e decodificadores de imagem em arquivos separados.
for (const dir of ['standard_fonts', 'cmaps', 'wasm']) {
  const from = `node_modules/pdfjs-dist/${dir}`;
  if (existsSync(from)) cpSync(from, `public/pdfjs/${dir}`, { recursive: true });
}

// Tauri espera uma porta fixa e não deve limpar a tela do terminal.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  worker: { format: 'es' },
  server: { port: 1420, strictPort: true },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: { target: 'es2022', sourcemap: false, chunkSizeWarningLimit: 1500 },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
