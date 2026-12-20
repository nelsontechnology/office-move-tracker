// Lays out the Worker's modules in dist/ so wrangler and the deploy script upload the same thing.
// Client files are uploaded as Text modules (.txt / .html) that the Worker serves.
import { mkdirSync, copyFileSync, rmSync } from 'node:fs';
const map = [
  ['src/worker.js', 'dist/src/worker.js'],
  ['public/money.js', 'dist/public/money.js'],
  ['public/money.js', 'dist/public/money.js.txt'],
  ['public/app.js', 'dist/public/app.js.txt'],
  ['public/index.html', 'dist/public/index.html'],
];
rmSync('dist', { recursive: true, force: true });
for (const [from, to] of map) {
  mkdirSync(to.slice(0, to.lastIndexOf('/')), { recursive: true });
  copyFileSync(from, to);
}
console.log('built dist/');
