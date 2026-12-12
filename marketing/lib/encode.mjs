// Everything that needs ffmpeg: finding it, turning frames into an MP4, and joining two stills.
import { spawn, spawnSync } from 'node:child_process';

export function hasFfmpeg() {
  const r = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' });
  return !r.error && r.status === 0;
}

function run(args) {
  return new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg failed (${code}): ${err.trim().split('\n').slice(-3).join(' | ')}`))));
  });
}

const stackFilter = (n, stack) => (n > 1 ? `${Array.from({ length: n }, (_, i) => `[${i}:v]`).join('')}${stack === 'v' ? 'vstack' : 'hstack'}=inputs=${n}[base]` : '[0:v]null[base]');

/**
 * frameInputs: one printf-style frame pattern per page. stack: 'h' or 'v' when there are two.
 * captions: [{ file, start, end }], each a transparent PNG the size of the video.
 */
export async function encodeVideo({ frameInputs, stack, fps, captions, output }) {
  const args = [];
  for (const pattern of frameInputs) args.push('-framerate', String(fps), '-i', pattern);
  for (const c of captions) args.push('-i', c.file);
  const steps = [stackFilter(frameInputs.length, stack)];
  let last = 'base';
  captions.forEach((c, i) => {
    const next = `c${i}`;
    steps.push(`[${last}][${frameInputs.length + i}:v]overlay=0:0:enable='between(t,${c.start},${c.end})'[${next}]`);
    last = next;
  });
  steps.push(`[${last}]format=yuv420p[out]`);
  args.push('-filter_complex', steps.join(';'), '-map', '[out]', '-r', String(fps),
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-an',
    '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:v', '+bitexact', '-movflags', '+faststart', output);
  await run(args);
}

export async function joinStills({ inputs, stack, output }) {
  const args = [];
  for (const f of inputs) args.push('-i', f);
  args.push('-filter_complex', stackFilter(inputs.length, stack), '-map', '[base]', '-frames:v', '1', '-update', '1', output);
  await run(args);
}
