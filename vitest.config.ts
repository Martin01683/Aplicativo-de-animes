import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

const rootDir = import.meta.dirname;

function findLegacyNodeTestFiles(dir: string, acc: string[] = []): string[] {
  if (!fs.existsSync(dir)) return acc;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      findLegacyNodeTestFiles(full, acc);
    } else if (/\.test\.tsx?$/.test(entry.name)) {
      const content = fs.readFileSync(full, 'utf8');
      if (/from\s+['"]node:test['"]/.test(content)) {
        acc.push(path.relative(rootDir, full).replace(/\\/g, '/'));
      }
    }
  }
  return acc;
}

const legacyNodeTests = findLegacyNodeTestFiles(path.join(rootDir, 'src'));

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(rootDir, '.'),
    },
  },
  test: {
    clearMocks: true,
    restoreMocks: true,
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          environment: 'node',
          include: ['src/lib/**/*.test.ts', 'src/stores/**/*.test.ts'],
          exclude: ['node_modules/**', 'dist/**', ...legacyNodeTests],
        },
      },
      {
        extends: true,
        plugins: [react()],
        test: {
          name: 'components',
          environment: 'happy-dom',
          setupFiles: ['./src/test/setup.ts'],
          include: ['src/components/**/*.test.tsx'],
          exclude: ['node_modules/**', 'dist/**', ...legacyNodeTests],
        },
      },
    ],
  },
});
