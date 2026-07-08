/**
 * Dev runner — starts the Vite dev server for the renderer, then launches
 * Electron pointed at it (VITE_DEV_SERVER_URL). Ctrl-C tears both down.
 */

import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const vite = await createServer({ configFile: new URL('../vite.config.mjs', import.meta.url).pathname });
await vite.listen();
const url = vite.resolvedUrls.local[0];
console.log(`[dev] vite renderer at ${url}`);

const electronBin = require('electron'); // resolves to the binary path
const env = { ...process.env, VITE_DEV_SERVER_URL: url };
// If launched from inside another Electron host (VSCode terminal etc.) this
// var would turn the child into plain Node — the app needs real Electron.
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(electronBin, ['.'], { stdio: 'inherit', env });

child.on('exit', async (code) => {
  await vite.close();
  process.exit(code ?? 0);
});
process.on('SIGINT', () => child.kill('SIGINT'));
process.on('SIGTERM', () => child.kill('SIGTERM'));
