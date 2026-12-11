// A made-up solve for tests and documentation screenshots. Nobody typed it: the scramble is the solution
// run backwards, and the times and words come from a seeded generator.
import * as Cube from '../../src/cube.js';
import { WORDS } from '../../src/words.js';
import { inverse } from '../../src/replay.js';

const PARTS = [
  ['cross', "F L' D R"],
  ['f2l', "U R U' R' U' L' U L y U R U' R'"],
  ['oll', "R U R' U R U U R'"],                    // sune
  ['pll', "R U R' F' R U R' U' R' F R R U' R'"],  // a J perm
];

function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function sampleTrace(seed = 11) {
  const rnd = rng(seed);
  const moves = [], times = [], words = [];
  let t = 0;
  PARTS.forEach(([, alg], tier) => {
    Cube.split(alg).forEach((move, i) => {
      const repeat = i > 0 && moves[moves.length - 1] === move;
      const pool = WORDS[move][Math.min(tier, 2)];
      // A longer look at the start of each stage, then a steady rhythm; a repeated turn is one quick key.
      t += repeat ? 150 : Math.round((i ? 420 : 1000) + rnd() * rnd() * 1100);
      moves.push(move);
      times.push(t);
      words.push(repeat ? '' : pool[Math.floor(rnd() * pool.length)]);
    });
  });
  return { scramble: [...moves].reverse().map(inverse), moves, times, words };
}

export const SAMPLE_STAGE_ENDS = PARTS.map(([, alg]) => Cube.split(alg).length).map((n, i, all) => all.slice(0, i + 1).reduce((a, b) => a + b, 0));
