// The browser used by headless tests: a separate Chrome for Testing headless shell, never the Chrome app
// someone uses. Running Google Chrome.app headless makes macOS treat it as open, blocking normal windows.
// Order: CR_CHROME, then the newest ~/Developer/tools/chrome-for-testing/<version>/chrome-headless-shell-*/chrome-headless-shell.
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const APP = /Google Chrome\.app|Chromium\.app|Google Chrome Canary\.app/;

export function chromePath(env = process.env) {
  const pick = env.CR_CHROME || newest();
  if (!pick) throw new Error("No test browser: set CR_CHROME, or unpack Chrome for Testing's headless shell under ~/Developer/tools/chrome-for-testing/<version>/");
  if (APP.test(pick)) throw new Error(`Refusing to drive ${pick}: it is someone's browser app. Use a Chrome for Testing headless shell.`);
  if (!existsSync(pick)) throw new Error(`Test browser not found: ${pick}`);
  return pick;
}

function newest() {
  const root = join(homedir(), 'Developer/tools/chrome-for-testing');
  if (!existsSync(root)) return null;
  const versions = readdirSync(root).filter((v) => /^\d+(\.\d+)*$/.test(v))
    .sort((a, b) => b.split('.').map(Number).reduce((d, n, i) => d || n - (Number(a.split('.')[i]) || 0), 0));
  for (const v of versions) {
    for (const d of readdirSync(join(root, v))) {
      const p = join(root, v, d, 'chrome-headless-shell');
      if (d.startsWith('chrome-headless-shell-') && existsSync(p)) return p;
    }
  }
  return null;
}

/** Kills the given child processes (and their process groups if detached) on any exit. */
export function killProc(p) {
  if (!p || !p.pid) return;
  try { process.kill(-p.pid, 'SIGKILL'); } catch {}
  try { p.kill('SIGKILL'); } catch {}
}

export function killOnExit(procs) {
  const killAll = () => { for (const p of procs) killProc(p); };
  process.on('exit', killAll);
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => { killAll(); process.exit(130); });
  process.on('uncaughtException', (e) => { killAll(); console.error(e); process.exit(1); });
  return killAll;
}
