// `npm start`: the production server. server.ts and the code it imports are TypeScript whose imports
// leave out the .ts extension, which plain `node` cannot resolve, so it runs through tsx's loader.
import fs from 'node:fs';
import { register } from 'tsx/esm/api';

process.env.NODE_ENV = 'production';

if (!fs.existsSync(new URL('../dist/index.html', import.meta.url))) {
  console.error('dist/ não existe: rode "npm run build" antes de "npm start".');
  process.exit(1);
}

register();
await import('../server.ts');
