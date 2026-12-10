// Pure rules for a live 1v1 race: who won each round, the score, first to 3, and moving on.
// The host's page owns the match and applies every change here; the guest's page only shows what the host sends.
(function (root) {
  const WIN = 3; // best of five: first to 3 round wins (ties don't count, so a match can run past five rounds)
  const MAX_MS = 36e5;
  const okUid = (u) => typeof u === "string" && /^[a-z0-9]{8}$/.test(u);
  const okRound = (r) => Number.isInteger(r) && r >= 1 && r <= 999;
  const okMs = (ms) => Number.isInteger(ms) && ms > 0 && ms < MAX_MS;
  const okPen = (p) => p === 0 || p === 2 || p === "dnf";
  const cleanName = (n) => (typeof n === "string" ? n : "").replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim().slice(0, 20);
  const effective = (s) => (!s ? null : s.pen === "dnf" ? Infinity : s.ms + (s.pen === 2 ? 2000 : 0));

  function create(hostUid, hostName) {
    return { game: 1, round: 1, players: [hostUid, null], names: { [hostUid]: cleanName(hostName) }, solves: {}, ready: {}, rematch: {} };
  }
  const opponent = (m, uid) => m.players.find((p) => p && p !== uid) || null;

  // A guest arrives (or comes back after a reload). Returns the match, or null if the room already has someone else.
  function join(m, uid, name) {
    if (!okUid(uid) || uid === m.players[0]) return null;
    if (m.players[1] && m.players[1] !== uid) return null;
    return { ...m, players: [m.players[0], uid], names: { ...m.names, [uid]: cleanName(name) } };
  }
  function rename(m, uid, name) {
    if (!m.players.includes(uid)) return m;
    return { ...m, names: { ...m.names, [uid]: cleanName(name) } };
  }

  // { done, winner: uid | "tie" | null, times: { uid: ms | Infinity | null } }. Equal times to the hundredth tie,
  // as a timer shows them; two DNFs tie.
  function outcome(m, r) {
    const s = m.solves[r] || {};
    const [a, b] = m.players;
    const ta = effective(s[a]), tb = effective(s[b]);
    const times = { [a]: ta };
    if (b) times[b] = tb;
    if (!b || ta == null || tb == null) return { done: false, winner: null, times };
    const ca = ta === Infinity ? Infinity : Math.floor(ta / 10), cb = tb === Infinity ? Infinity : Math.floor(tb / 10);
    return { done: true, winner: ca === cb ? "tie" : ca < cb ? a : b, times };
  }
  function score(m) {
    const out = {};
    for (const p of m.players) if (p) out[p] = 0;
    for (let r = 1; r <= m.round; r++) { const o = outcome(m, r); if (o.done && o.winner !== "tie") out[o.winner]++; }
    return out;
  }
  function champion(m) {
    const s = score(m);
    return Object.keys(s).find((p) => s[p] >= WIN) || null;
  }

  // My solve of this round. A round's time can't be changed once sent: the other player may already have seen it.
  function solve(m, uid, r, ms, pen) {
    if (!m.players.includes(uid) || !m.players[1] || r !== m.round || champion(m) || !okMs(ms) || !okPen(pen)) return m;
    if (m.solves[r] && m.solves[r][uid]) return m;
    return { ...m, solves: { ...m.solves, [r]: { ...(m.solves[r] || {}), [uid]: { ms, pen } } } };
  }
  // "Next scramble" after a round is decided. When both have pressed it the next round starts for both.
  function ready(m, uid, r) {
    if (!m.players.includes(uid) || r !== m.round || !outcome(m, r).done || champion(m)) return m;
    const rd = { ...m.ready, [uid]: r + 1 };
    if (m.players.every((p) => rd[p] === r + 1)) return { ...m, round: r + 1, ready: {} };
    return { ...m, ready: rd };
  }
  // After the match: both press Rematch and a fresh match starts on new scrambles.
  function rematch(m, uid) {
    if (!m.players.includes(uid) || !champion(m)) return m;
    const rm = { ...m.rematch, [uid]: true };
    if (m.players.every((p) => rm[p])) return { ...m, game: m.game + 1, round: 1, solves: {}, ready: {}, rematch: {} };
    return { ...m, rematch: rm };
  }

  // The scramble everyone gets for a round. game changes on a rematch, so a rematch never repeats a scramble.
  function scrambleFor(L, code, game, round) { return L.scramble(code + "G" + game, round - 1); }

  // A match as the guest receives it from the host: anything malformed is refused (null), never half applied.
  function clean(v) {
    if (!v || typeof v !== "object") return null;
    const { game, round, players, names, solves, ready: rd, rematch: rm } = v;
    if (!Number.isInteger(game) || game < 1 || game > 9999 || !okRound(round)) return null;
    if (!Array.isArray(players) || players.length !== 2 || !okUid(players[0]) || !(players[1] === null || (okUid(players[1]) && players[1] !== players[0]))) return null;
    const ps = players.filter(Boolean);
    const out = { game, round, players: [players[0], players[1]], names: {}, solves: {}, ready: {}, rematch: {} };
    for (const p of ps) out.names[p] = cleanName(names && names[p]);
    if (solves && typeof solves === "object") for (const k of Object.keys(solves)) {
      const r = Number(k);
      if (!okRound(r) || r > round) continue;
      for (const p of ps) { const s = solves[k] && solves[k][p]; if (s && okMs(s.ms) && okPen(s.pen)) (out.solves[r] ||= {})[p] = { ms: s.ms, pen: s.pen }; }
    }
    for (const p of ps) {
      if (rd && rd[p] === round + 1) out.ready[p] = round + 1;
      if (rm && rm[p] === true) out.rematch[p] = true;
    }
    return out;
  }

  const api = { WIN, create, join, rename, opponent, outcome, score, champion, solve, ready, rematch, scrambleFor, clean, effective, okUid, cleanName };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Race = api;
})(typeof window !== "undefined" ? window : globalThis);
