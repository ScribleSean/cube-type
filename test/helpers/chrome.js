// The browser used by headless tests: a Chrome for Testing headless shell passed via CR_CHROME,
// never a regular desktop Chrome/Chromium app (running Chrome.app headless blocks normal windows on macOS).
import { existsSync } from 'node:fs';

const APP = /Google Chrome\.app|Chromium\.app|Google Chrome Canary\.app/;

export function chromePath(env = process.env) {
  const pick = env.CR_CHROME || '';
  if (!pick) throw new Error('Set CR_CHROME to a Chrome for Testing headless shell binary to run browser tests.');
  if (APP.test(pick)) throw new Error(`Refusing to drive ${pick}: use a Chrome for Testing headless shell via CR_CHROME.`);
  if (!existsSync(pick)) throw new Error(`Test browser not found at CR_CHROME: ${pick}`);
  return pick;
}

/** Kills a child process (and its process group if detached). */
export function killProc(p) {
  if (!p || !p.pid) return;
  try { process.kill(-p.pid, 'SIGKILL'); } catch {}
  try { p.kill('SIGKILL'); } catch {}
}

/** Kills every tracked browser process if this process ends any way: normal exit, error, or signal. */
export function killOnExit(procs) {
  const killAll = () => { for (const p of procs) killProc(p); };
  process.on('exit', killAll);
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => { killAll(); process.exit(130); });
  process.on('uncaughtException', (e) => { killAll(); console.error(e); process.exit(1); });
  return killAll;
}
