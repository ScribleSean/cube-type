// Pure logic: seeded scrambles, a sticker-level 3x3 model, timing format and share links.
(function (root) {
  // ---------- seeded random ----------
  function hash(str) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761);
      h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    return h1 >>> 0;
  }
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------- scrambles ----------
  const FACES = ["U", "D", "R", "L", "F", "B"];
  const AXIS = { U: 0, D: 0, R: 1, L: 1, F: 2, B: 2 };
  const SUFFIX = ["", "'", "2"];

  // Random-move scramble: never the same face twice in a row, never three on one axis (R L R).
  function scramble(room, index, length = 20) {
    const r = rng(hash(normRoom(room) + ":" + index));
    const out = [];
    while (out.length < length) {
      const f = FACES[Math.floor(r() * 6)];
      const a = out[out.length - 1];
      const b = out[out.length - 2];
      if (a && a[0] === f) continue;
      if (a && b && AXIS[a[0]] === AXIS[f] && AXIS[b[0]] === AXIS[f]) continue;
      out.push(f + SUFFIX[Math.floor(r() * 3)]);
    }
    return out.join(" ");
  }

  function validScramble(moves) {
    const m = moves.split(" ");
    for (let i = 0; i < m.length; i++) {
      if (!/^[UDRLFB]['2]?$/.test(m[i])) return false;
      if (i > 0 && m[i][0] === m[i - 1][0]) return false;
      if (i > 1 && AXIS[m[i][0]] === AXIS[m[i - 1][0]] && AXIS[m[i][0]] === AXIS[m[i - 2][0]]) return false;
    }
    return true;
  }

  function invert(moves) {
    return moves
      .split(" ")
      .reverse()
      .map((m) => (m.endsWith("2") ? m : m.endsWith("'") ? m[0] : m + "'"))
      .join(" ");
  }

  // ---------- cube model ----------
  // x right (R), y up (U), z front (F). Each sticker has a position and an outward normal.
  const NORMALS = { U: [0, 1, 0], D: [0, -1, 0], R: [1, 0, 0], L: [-1, 0, 0], F: [0, 0, 1], B: [0, 0, -1] };
  // Clockwise seen from outside the face = quarter turn about the face normal, negative direction.
  const MOVE = { U: [1, 1, -1], D: [1, -1, 1], R: [0, 1, -1], L: [0, -1, 1], F: [2, 1, -1], B: [2, -1, 1] };

  function solved() {
    const s = [];
    for (const f of FACES) {
      const n = NORMALS[f];
      const ax = n.findIndex((v) => v !== 0);
      for (let a = -1; a <= 1; a++)
        for (let b = -1; b <= 1; b++) {
          const p = [0, 0, 0];
          p[ax] = n[ax];
          const others = [0, 1, 2].filter((i) => i !== ax);
          p[others[0]] = a;
          p[others[1]] = b;
          s.push({ p, n: n.slice(), c: f });
        }
    }
    return s;
  }

  // +90 degrees (counter-clockwise looking down the positive axis).
  function rot90(v, axis) {
    const [x, y, z] = v;
    if (axis === 0) return [x, -z, y];
    if (axis === 1) return [z, y, -x];
    return [-y, x, z];
  }
  function turn(state, face, quarters) {
    const [axis, layer, dir] = MOVE[face];
    const times = (((dir * quarters) % 4) + 4) % 4;
    return state.map((s) => {
      if (s.p[axis] !== layer) return s;
      let p = s.p, n = s.n;
      for (let i = 0; i < times; i++) {
        p = rot90(p, axis);
        n = rot90(n, axis);
      }
      return { p, n, c: s.c };
    });
  }
  function apply(state, moves) {
    for (const m of moves.split(" ").filter(Boolean)) {
      const q = m.endsWith("2") ? 2 : m.endsWith("'") ? -1 : 1;
      state = turn(state, m[0], q);
    }
    return state;
  }

  // Net layout: each face as a 3x3 grid of colour letters, in the usual unfolded orientation.
  function faceOf(n) {
    return FACES.find((f) => NORMALS[f].every((v, i) => v === n[i]));
  }
  function cell(face, [x, y, z]) {
    switch (face) {
      case "U": return [z + 1, x + 1];
      case "D": return [1 - z, x + 1];
      case "F": return [1 - y, x + 1];
      case "B": return [1 - y, 1 - x];
      case "R": return [1 - y, 1 - z];
      case "L": return [1 - y, z + 1];
    }
  }
  function net(state) {
    const out = {};
    for (const f of FACES) out[f] = [[], [], []];
    for (const s of state) {
      const f = faceOf(s.n);
      const [r, c] = cell(f, s.p);
      out[f][r][c] = s.c;
    }
    return out;
  }
  function isSolved(state) {
    const n = net(state);
    return FACES.every((f) => n[f].flat().every((c) => c === n[f][1][1]));
  }

  // ---------- times and links ----------
  const MAX_MS = 36e5; // times must be under an hour
  function fmt(ms) {
    if (ms == null) return "–";
    if (ms === Infinity) return "DNF";
    const cs = Math.floor(ms / 10); // WCA truncates to hundredths
    const m = Math.floor(cs / 6000);
    const s = ((cs % 6000) / 100).toFixed(2);
    return m ? m + ":" + s.padStart(5, "0") : s;
  }
  // WCA inspection: over 15 s up to 17 s is +2, beyond that DNF.
  function inspectionPenalty(elapsedMs) {
    return elapsedMs > 17000 ? Infinity : elapsedMs > 15000 ? 2000 : 0;
  }
  function normRoom(room) {
    return String(room).trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
  }
  function newRoom(r = Math.random) {
    const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let s = "";
    for (let i = 0; i < 5; i++) s += A[Math.floor(r() * A.length)];
    return s;
  }
  // times: { index: ms | Infinity }. Link hash: #r=ROOM&n=NAME&t=0:12345,3:dnf
  function encode(room, name, times, id) {
    const t = Object.keys(times)
      .map(Number)
      .sort((a, b) => a - b)
      .map((i) => i + ":" + (times[i] === Infinity ? "dnf" : Math.floor(times[i])))
      .join(",");
    const p = new URLSearchParams({ r: normRoom(room), n: String(name).slice(0, 20), t });
    if (id) p.set("i", id);
    return "#" + p.toString();
  }
  function decode(hashStr) {
    const p = new URLSearchParams(String(hashStr).replace(/^.*#/, ""));
    const room = normRoom(p.get("r") || "");
    if (!room) return null;
    const times = {};
    for (const part of (p.get("t") || "").split(",").filter(Boolean)) {
      const [i, v] = part.split(":");
      if (!/^\d+$/.test(i)) continue;
      const idx = Number(i);
      if (idx > 9999) continue;
      if (v === "dnf") times[idx] = Infinity;
      else if (/^\d+$/.test(v) && Number(v) > 0 && Number(v) < 36e5) times[idx] = Number(v);
    }
    const out = { room, name: (p.get("n") || "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 20) || "Friend", times };
    if (/^[A-Za-z0-9]{1,12}$/.test(p.get("i") || "")) out.id = p.get("i");
    return out;
  }
  // Stored data is untrusted (old versions, hand edits): keep only sane index -> ms | "dnf" | Infinity pairs.
  function cleanTimes(obj) {
    const out = {};
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return out;
    for (const [k, v] of Object.entries(obj)) {
      const i = Number(k);
      if (!/^\d+$/.test(k) || i > 9999) continue;
      if (v === "dnf" || v === Infinity) out[i] = Infinity;
      else if (typeof v === "number" && Number.isFinite(v) && v > 0 && v < 36e5) out[i] = v;
    }
    return out;
  }
  // finite mean first, then DNF mean, then players with nothing in common.
  const rank = (r) => (r.mean == null ? 2 : r.mean === Infinity ? 1 : 0);
  function effective(raw, pen) {
    return pen === "dnf" ? Infinity : pen === 2 ? raw + 2000 : raw;
  }
  function effectiveTimes(times, pen) {
    const out = {};
    for (const k of Object.keys(times)) out[k] = effective(times[k], pen && pen[k]);
    return out;
  }
  function cleanPen(p, times) {
    const out = {};
    if (!p || typeof p !== "object" || Array.isArray(p)) return out;
    for (const k of Object.keys(p)) if ((p[k] === 2 || p[k] === "dnf") && /^\d+$/.test(k) && k in times) out[k] = p[k];
    return out;
  }
  // ---------- personal stats ----------
  // Values are effective times: ms, or Infinity for DNF (+2 already added).
  // Returns ms, Infinity (DNF) or null (too few solves). As WCA does, singles count in whole
  // hundredths and the average is rounded to the nearest hundredth.
  function avgOf(vals) {
    const n = vals.length;
    if (n < 3) return null;
    if (vals.filter((v) => v === Infinity).length >= 2) return Infinity;
    const s = vals.map((v) => (v === Infinity ? v : Math.floor(v / 10) * 10)).sort((a, b) => a - b); // a DNF sorts last, so it is the dropped worst
    let sum = 0;
    for (let i = 1; i < n - 1; i++) sum += s[i];
    return Math.round(sum / (n - 2) / 10) * 10;
  }
  // Solve order: the indexes in the order they were solved; indexes it leaves out come first, by index.
  function solveOrder(eff, order = []) {
    const seen = new Set();
    const tail = [];
    for (let k = order.length - 1; k >= 0; k--) {
      const i = order[k];
      if (i in eff && !seen.has(i)) { seen.add(i); tail.unshift(i); }
    }
    const head = Object.keys(eff).map(Number).filter((i) => !seen.has(i)).sort((a, b) => a - b);
    return [...head, ...tail];
  }
  // Best single, current (latest solves) and best average of N, for N in sizes. null where there are not enough solves.
  function stats(eff, sizes = [5, 12], order = []) {
    const v = solveOrder(eff, order).map((i) => eff[i]);
    const finite = v.filter((x) => x !== Infinity);
    const out = { count: v.length, best: finite.length ? Math.min(...finite) : v.length ? Infinity : null, ao: {} };
    for (const n of sizes) {
      let best = null;
      for (let i = 0; i + n <= v.length; i++) {
        const a = avgOf(v.slice(i, i + n));
        if (best === null || a < best) best = a;
      }
      out.ao[n] = { current: v.length >= n ? avgOf(v.slice(-n)) : null, best: v.length >= n ? best : null };
    }
    return out;
  }
  function newId(r = Math.random) {
    const A = "abcdefghijklmnopqrstuvwxyz0123456789";
    let s = "";
    for (let i = 0; i < 8; i++) s += A[Math.floor(r() * A.length)];
    return s;
  }

  // ---------- timer state machine (pure; app.js feeds it events and the clock) ----------
  // idle -down-> holding -up(short)-> inspect -down-> inspect-holding -hold-> ready -up-> running -down-> idle
  const Timer = {
    init() { return { phase: "idle", inspectStart: 0, holdAt: 0, t0: 0, penalty: 0, result: null }; },
    reduce(s, ev, now, holdMs = 300) {
      s = { ...s, result: null };
      const holding = s.phase === "holding" || s.phase === "inspect-holding";
      if (ev === "down") {
        if (s.phase === "running") {
          const pen = s.penalty === Infinity ? "dnf" : s.penalty === 2000 ? 2 : 0;
          // Kept inside what storage and links accept (above 0, under an hour even with +2).
          return { ...Timer.init(), result: { ms: Math.min(Math.max(Math.floor(now - s.t0), 1), MAX_MS - 2001), pen } };
        }
        if (s.phase === "idle") return { ...s, phase: "holding", holdAt: now };
        if (s.phase === "inspect") return { ...s, phase: "inspect-holding", holdAt: now };
      } else if (ev === "hold") {
        if (holding) return { ...s, phase: "ready" };
      } else if (ev === "up") {
        if (s.phase === "ready" || (holding && now - s.holdAt >= holdMs))
          return { ...s, phase: "running", t0: now, penalty: s.inspectStart ? inspectionPenalty(now - s.inspectStart) : 0 };
        if (s.phase === "holding") return { ...s, phase: "inspect", inspectStart: now };
        if (s.phase === "inspect-holding") return { ...s, phase: "inspect" };
      } else if (ev === "cancel") {
        if (holding || s.phase === "ready") return { ...s, phase: s.inspectStart ? "inspect" : "idle" };
      } else if (ev === "escape") {
        if (s.phase !== "running") return Timer.init();
      }
      return s;
    },
    // Inspection can be cancelled by touch only while no finger is down; a running solve is stopped, never cancelled.
    canCancel(s) { return s.phase === "inspect"; },
    // The screen must stay on from the first tap to the stop: a phone that dims mid-solve loses the solve.
    keepAwake(s) { return s.phase !== "idle"; },
    // Text for the big display, or null to leave it as is.
    display(s, now) {
      if (s.phase === "running") return fmt(now - s.t0);
      if (s.inspectStart) {
        const el = now - s.inspectStart;
        if (el < 15000) return String(Math.ceil((15000 - el) / 1000));
        const p = inspectionPenalty(el);
        return p === Infinity ? "DNF" : p ? "+2" : "0";
      }
      return null;
    },
  };

  // Mean over the scrambles everyone ranked has done, so a player who skipped one isn't
  // favoured. A group is grown from each player in turn (most solves first), adding whoever
  // still shares a scramble; the largest group found is ranked, so one player off on other
  // scrambles is left unranked instead of unranking everyone else. A friend who has only
  // just started is ranked too, on the scrambles they have done: the row says "mean of N".
  function board(players) {
    const order = [...players].sort((a, b) => Object.keys(b.times).length - Object.keys(a.times).length);
    let shared = [], ranked = new Set();
    for (const seed of order) {
      let s = null;
      const r = new Set();
      for (const p of [seed, ...order.filter((x) => x !== seed)]) {
        const next = s ? s.filter((i) => i in p.times) : Object.keys(p.times);
        if (next.length) {
          s = next;
          r.add(p);
        }
      }
      if (s && (r.size > ranked.size || (r.size === ranked.size && s.length > shared.length))) {
        shared = s;
        ranked = r;
      }
    }
    return players
      .map((p) => {
        const vals = ranked.has(p) ? shared.map((i) => p.times[i]) : [];
        const mean = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
        return { name: p.name, mean, done: Object.keys(p.times).length, shared: vals.length };
      })
      .sort((a, b) => rank(a) - rank(b) || (Number.isFinite(a.mean) ? a.mean - b.mean : 0));
  }

  // The last cell of a board row, as pieces that each stay on one line on a narrow phone.
  function boardNote(r) {
    return r.shared ? ["mean of " + r.shared + " ·", r.done + " done"] : [r.done + " done"];
  }

  const api = { hash, rng, scramble, validScramble, invert, solved, apply, net, isSolved, fmt, inspectionPenalty, normRoom, newRoom, encode, decode, board, cleanTimes, effective, effectiveTimes, cleanPen, avgOf, solveOrder, stats, newId, boardNote, Timer };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Logic = api;
})(typeof window !== "undefined" ? window : globalThis);
