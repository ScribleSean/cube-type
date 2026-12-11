// Records one sprint as it is played: the scramble, and each turn with its time and word.
// Pure: storage is handed in. Only sprints are recorded; begin(null) records nothing.
import { encode, decode } from './replay.js';

export function createRecorder({ load = () => null, save = () => {} } = {}) {
  let current = null, pendingWord = '', last, lastPayload = null;

  function keep(payload) {
    const res = typeof payload === 'string' ? decode(payload) : { ok: false };
    last = res.ok ? res.trace : null;
    lastPayload = res.ok ? payload : null;
    return last;
  }

  return {
    get recording() { return !!current; },

    // A new cube. Pass the scramble to record it, or null (zen, drill) to record nothing.
    begin(scramble) {
      pendingWord = '';
      current = scramble ? { scramble: [...scramble], moves: [], times: [], words: [] } : null;
    },

    // The word that the next turn was typed with.
    word(text) { if (current) pendingWord = typeof text === 'string' ? text : ''; },

    // A turn, in the cube's own frame, with the seconds since the first key.
    move(token, seconds) {
      if (!current) return;
      current.moves.push(token);
      current.times.push(Math.max(0, Math.round(seconds * 1000)));
      current.words.push(pendingWord);
      pendingWord = '';
    },

    // The sprint is solved: keep its trace in memory and in storage. Returns the trace, or null when it
    // cannot be shared (nothing recorded, or past the link limits).
    finish() {
      const done = current;
      current = null;
      if (!done) return null;
      const payload = encode(done);
      if (!payload) return null;
      // Keep what the link holds (times in 10 ms steps), so watching here and from the link match.
      keep(payload);
      save(payload);
      return last;
    },

    // The last finished sprint, from memory or else from storage; whatever was stored is parsed strictly.
    last() {
      if (last === undefined) keep(load());
      return last;
    },
    lastPayload() { this.last(); return lastPayload; },
  };
}
