// Live 1v1 race. Rooms work as in Country Race: direct browser-to-browser links (WebRTC through PeerJS), the host's
// page holds the match and sends it to the guest after every change, the guest only sends what it did. PeerJS's public
// broker is used only to find the host by the room code. The rules are in race-core.js, the timer in logic.js.
(function () {
  const L = window.Logic, R = window.Race;
  const $ = (id) => document.getElementById(id);
  const HOLD_MS = 300, PING_MS = 2000, DROP_MS = 8000, DIAL_MS = 6000;
  const PREFIX = "cube-race-";
  // Relay, as in Country Race: when two phones' networks won't link directly (two mobile networks), Cloudflare's TURN
  // relay carries the link. Country Race's Worker hands out short-lived credentials; asked only when hosting or joining,
  // for at most 3 s, else direct links only. A test sets its own address in sessionStorage (sbr-ice; empty means no
  // relay), so test runs never spend it.
  const ICE_URL = (() => { try { const t = sessionStorage.getItem("sbr-ice"); if (t != null) return t; } catch {} return "https://country-race-turn.scriblesean.workers.dev/ice"; })();
  const STUN = { urls: "stun:stun.l.google.com:19302" };
  let relay = null, asking = null, failedAt = 0;   // relay: { servers, at, ttl }; a failed ask waits a minute
  const okIce = (u) => typeof u === "string" && /^(stun|turns?):/.test(u) && u.length < 300;
  function cleanServers(v) {
    if (!v || !Array.isArray(v.iceServers)) return [];
    return v.iceServers.flatMap((x) => {
      if (!x || typeof x !== "object") return [];
      const urls = (Array.isArray(x.urls) ? x.urls : [x.urls]).filter(okIce);
      if (!urls.length) return [];
      const turn = urls.some((u) => u.startsWith("turn"));
      if (turn && (typeof x.username !== "string" || typeof x.credential !== "string")) return [];
      return [turn ? { urls, username: x.username, credential: x.credential } : { urls }];
    });
  }
  function prepareRelay() {
    if (!ICE_URL || (relay && Date.now() - relay.at < relay.ttl * 500) || Date.now() - failedAt < 60000) return Promise.resolve();
    return (asking ||= askRelay().finally(() => { asking = null; }));
  }
  async function askRelay() {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 3000);
    try {
      const r = await fetch(ICE_URL, { signal: ctl.signal, credentials: "omit", cache: "no-store" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const body = await r.json(), servers = cleanServers(body);
      if (!servers.some((x) => x.urls.some((u) => u.startsWith("turn")))) throw new Error("no relay in the reply");
      relay = { servers, at: Date.now(), ttl: typeof body.ttl === "number" && Number.isFinite(body.ttl) && body.ttl > 60 ? body.ttl : 7200 };
    } catch { failedAt = Date.now(); } finally { clearTimeout(t); }
  }
  // PeerJS reads this on every new link, so a page open for hours gets fresh credentials
  const ICE = Object.defineProperty({}, "iceServers", { enumerable: true, get() {
    prepareRelay();
    return [STUN, ...(relay && Date.now() - relay.at < relay.ttl * 1000 ? relay.servers : [])];
  } });
  const mem = new Map(), DELETED = Symbol();
  const store = {
    get(k, d) {
      if (mem.has(k)) {
        const v = mem.get(k);
        if (v === DELETED) return d;
        try { return JSON.parse(v); } catch { return d; }
      }
      try { const v = localStorage.getItem(k); return v !== null ? JSON.parse(v) : d; } catch { return d; }
    },
    set(k, v) {
      const s = JSON.stringify(v);
      mem.set(k, s);
      try { localStorage.setItem(k, s); } catch {}
    },
    del(k) {
      mem.set(k, DELETED);
      try { localStorage.removeItem(k); } catch {}
    },
  };
  const hostKey = (c) => "sbr:host:" + c;
  // A race-only id and a secret that only ever goes to the host, which
  // ties the guest's seat to it on first join: knowing someone's id is not enough to take their seat.
  let me = store.get("sbr:id", "");
  if (!R.okUid(me)) { me = L.newId(); store.set("sbr:id", me); }
  // One secret per room, so a host who learns it in one room can't use it to take this player's seat in another
  function secretFor(c) {
    let k = store.get("sbr:key:" + c, "");
    if (!/^[a-z0-9]{24}$/.test(k)) { k = Array.from(crypto.getRandomValues(new Uint8Array(24)), (x) => "abcdefghijklmnopqrstuvwxyz0123456789"[x % 36]).join(""); store.set("sbr:key:" + c, k); }
    return k;
  }
  const seatKey = (c) => "sbr:seat:" + c;   // host only: the secret the guest joined with
  const normCode = (c) => L.normRoom(c).slice(0, 8);
  const PEER_LIVE = new Set(["ready", "inspecting", "solving"]);
  const cleanLive = (v) => (typeof v === "string" && PEER_LIVE.has(v) ? v : "");

  // ---------- state ----------
  let code = "", isHost = false, m = null;   // m: the match, as the host last had it
  let peer = null, conn = null, heard = 0, dialAt = 0, beat = 0, hb = 0;
  let opLive = "", opHeard = 0, peerLeft = false; // the opponent's timer state, last heard time, and deliberate leave flag
  let pending = null;                        // guest: my solve not yet confirmed by the host
  let welcomed = false;                      // guest: host has answered hello on this connection
  let myLive = "ready";

  // PeerJS reads data.__peerData without a null check; guard DataConnection message handling against null/corrupt frames.
  function guardConn(c) {
    if (!c || typeof c._handleDataMessage !== "function" || c._guarded) return;
    const orig = c._handleDataMessage.bind(c);
    c._guarded = true;
    c._handleDataMessage = function (ev) {
      try { return orig(ev); } catch { return; }
    };
  }

  // ---------- connection status ----------
  function status(t) { $("conn").textContent = t || ""; $("conn").hidden = !t; }

  // ---------- host ----------
  function hostSave() { store.set(hostKey(code), m); }
  function hostApply(next) {
    if (next === m) return;
    m = next; hostSave(); sendState(); render();
  }
  function sendState() { send({ t: "state", m, live: myLive }); }
  function openHost() {
    if (!m) m = R.clean(store.get(hostKey(code), null)) || R.create(me, myName());
    if (m.players[0] !== me) m = R.create(me, myName());   // a room saved on this device under another id
    m = R.rename(m, me, myName()); hostSave();
    const p = peer = new window.Peer(PREFIX + code, { debug: 0, config: ICE });
    peer.on("open", () => status(""));
    peer.on("connection", (c) => {
      guardConn(c);
      c.on("data", (d) => onGuest(c, d));
      c.on("close", () => { if (c === conn) dropped(); });
      c.on("error", () => { if (c === conn) dropped(); });
    });
    peer.on("disconnected", () => setTimeout(() => { if (peer && peer.disconnected && !peer.destroyed) try { peer.reconnect(); } catch {} }, 1000));
    peer.on("error", (e) => {
      if (e.type === "unavailable-id") { status("Reconnecting…"); reopenedAt = Date.now(); try { p.destroy(); } catch {} }   // the old page's link is still closing; the heartbeat opens it again
      else if (e.type !== "peer-unavailable") status("Can't reach the connection service. Retrying…");
    });
  }
  function onGuest(c, d) {
    if (!d || typeof d !== "object") return;
    if (c !== conn) {
      if (d.t !== "hello") return;
      const seat = store.get(seatKey(code), null);
      const ok = typeof d.key === "string" && /^[a-z0-9]{24}$/.test(d.key) && (!seat || (seat.uid === d.uid && seat.key === d.key));
      const next = ok ? R.join(m, d.uid, d.name) : null;
      if (!next) { try { c.send({ t: "full" }); } catch {} setTimeout(() => c.close(), 500); return; }
      const prev = conn;
      conn = c; heard = opHeard = Date.now(); opLive = ""; peerLeft = false;
      if (prev) try { prev.close(); } catch {}
      if (!seat) store.set(seatKey(code), { uid: d.uid, key: d.key });
      m = next; hostSave(); status(""); sendState(); render();
      return;
    }
    heard = opHeard = Date.now();
    const op = m.players[1];
    if (d.t === "leave") {
      peerLeft = true;
      const old = conn; conn = null; opLive = "away";
      try { old && old.close(); } catch {}
      status(opName() + " left the race. They can rejoin with the same link.");
      render();
      return;
    }
    if (d.t === "solve") { if (d.game === m.game) hostApply(R.solve(m, op, d.round, d.ms, d.pen)); }
    else if (d.t === "ready") hostApply(R.ready(m, op, d.round));
    else if (d.t === "rematch") { if (d.game === m.game) hostApply(R.rematch(m, op)); }
    else if (d.t === "name") hostApply(R.rename(m, op, d.name));
    else if (d.t === "live") { opLive = cleanLive(d.live); render(); }
    else if (d.t === "hello") sendState();
  }

  // ---------- guest ----------
  function openGuest() {
    peer = new window.Peer(PREFIX + "guest-" + L.newId() + L.newId(), { debug: 0, config: ICE });
    status("Connecting…");
    peer.on("open", () => { dialAt = 0; dial(); });
    peer.on("disconnected", () => setTimeout(() => { if (peer && peer.disconnected && !peer.destroyed) try { peer.reconnect(); } catch {} }, 1000));
    peer.on("error", (e) => {
      if (e.type === "peer-unavailable") status(m ? "Lost the host. Waiting for them to come back…" : "Waiting for the host. Check the code, or ask them to open the race.");
      else status("Can't reach the connection service. Retrying…");
    });
  }
  function dial() {
    if (peerLeft || !peer || !peer.open || (conn && conn.open) || Date.now() - dialAt < DIAL_MS) return;
    dialAt = Date.now();
    const c = peer.connect(PREFIX + code, { reliable: true });
    if (!c) return;
    guardConn(c);
    c.on("open", () => {
      const prev = conn;
      conn = c; heard = opHeard = Date.now(); peerLeft = false; welcomed = false; status("");
      if (prev && prev !== c) try { prev.close(); } catch {}
      c.send({ t: "hello", uid: me, key: secretFor(code), name: myName() });
      if (pending) c.send(pending);
      if (asked) c.send(asked);
      c.send({ t: "live", live: myLive });
    });
    c.on("data", (d) => { if (c === conn) onHost(d); });
    c.on("close", () => { if (c === conn) dropped(); });
    c.on("error", () => { if (c === conn) dropped(); });
  }
  function onHost(d) {
    heard = opHeard = Date.now();
    if (!d || typeof d !== "object") return;
    if (d.t === "full") { conn = null; stop(); status("This race already has two players."); render(); return; }
    if (d.t === "leave") {
      peerLeft = true;
      const old = conn; conn = null; opLive = "away";
      try { old && old.close(); } catch {}
      status(opName() + " left the race.");
      render();
      return;
    }
    if (d.t !== "state") return;
    const next = R.clean(d.m);
    if (!next || next.players[1] !== me) return;
    welcomed = true;
    if (isOlder(next, m)) return;
    m = next; opLive = cleanLive(d.live);
    if (pending && (m.game !== pending.game || m.round !== pending.round || (m.solves[pending.round] || {})[me])) { pending = null; store.del("sbr:pending:" + code); }
    if (asked && (asked.t === "ready" ? m.round !== asked.round || m.ready[me] : m.game !== asked.game || m.rematch[me])) asked = null;
    render();
  }

  function progressOf(x) {
    return [x.game, x.round, Object.keys(x.solves[x.round] || {}).length, Object.keys(x.ready || {}).length, Object.keys(x.rematch || {}).length];
  }
  function isOlder(next, cur) {
    if (!cur) return false;
    const a = progressOf(next), b = progressOf(cur);
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
    return false;
  }

  // ---------- both ----------
  function send(msg) { if (conn && conn.open) try { conn.send(msg); } catch {} }
  function dropped() {
    try { conn && conn.close(); } catch {}
    conn = null; opLive = "away";
    status(isHost ? opName() + " disconnected. They can rejoin with the same link." : "Lost the host. Reconnecting…");
    render();
    if (!isHost) { dialAt = 0; setTimeout(dial, 1500); }
  }
  function reopen() { try { peer && peer.destroy(); } catch {} peer = null; isHost ? openHost() : openGuest(); }
  // Every 2 s: ping, notice a silent drop, redial. A phone stops the page while it is put away and may cut its links
  // without telling it, so a gap in the beat means "back from away": check everything at once.
  function heartbeat() {
    const now = Date.now();
    if (now - beat > 3500 && !document.hidden) resume();
    beat = now;
    if (conn && conn.open) {
      if (isHost) { if (m) sendState(); else send({ t: "ping" }); }
      else if (!welcomed) send({ t: "hello", uid: me, key: secretFor(code), name: myName() });
      else { send({ t: "ping" }); if (pending) send(pending); if (asked) send(asked); }
    }
    if (conn && now - heard > DROP_MS) dropped();
    if (!isHost && !conn) dial();
    if (peer && peer.disconnected && !peer.destroyed) try { peer.reconnect(); } catch {}
    if (peer && peer.destroyed && now - reopenedAt > 5000) { reopenedAt = now; reopen(); }
  }
  let reopenedAt = 0;
  function resume() {
    if (!peer) return;
    if (peer.destroyed) { reopen(); return; }
    if (conn && Date.now() - heard > DROP_MS) dropped();
    if (!isHost && !conn) { dialAt = 0; dial(); }
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) resume(); });
  window.addEventListener("online", resume);
  function start(c, host) {
    stop();
    shown = { r: 0, g: 0 };
    code = c; isHost = host; m = null; conn = null; asked = null; opLive = ""; peerLeft = false; welcomed = false;
    pending = host ? null : store.get("sbr:pending:" + c, null);
    if (location.hash.slice(1) !== code) history.replaceState(null, "", "#" + code);
    if (!window.Peer) { status("Couldn't load the race. Check the connection and reload."); return; }
    if (!host) status("Connecting…");
    prepareRelay().then(() => { if (code !== c || isHost !== host || peer) return; host ? openHost() : openGuest(); render(); });
    beat = Date.now(); clearInterval(hb); hb = setInterval(heartbeat, PING_MS);
    render();
  }
  function stop() {
    clearInterval(hb); resetTimer();
    const c = conn, p = peer;
    peer = conn = null;
    try { c && c.close(); p && p.destroy(); } catch {}
  }

  // ---------- my actions ----------
  const myName = () => R.cleanName($("name").value) || "";
  const opUid = () => (m ? R.opponent(m, me) : null);
  const opName = () => (m && opUid() && m.names[opUid()]) || "Opponent";
  const mySolve = (r) => (m && (m.solves[r] || {})[me]) || (pending && m && pending.game === m.game && pending.round === r ? { ms: pending.ms, pen: pending.pen } : null);
  // The guest's Next or Rematch is kept until the host's match shows it, and sent again after a reconnect
  let asked = null;
  function act(msg, apply) {
    if (isHost) hostApply(apply(m));
    else { asked = msg; send(msg); render(); }
  }
  function record(res) {
    if (!m) return;
    const r = m.round, msg = { t: "solve", game: m.game, round: r, ms: res.ms, pen: res.pen };
    if (isHost) hostApply(R.solve(m, me, r, res.ms, res.pen));
    else { pending = msg; store.set("sbr:pending:" + code, msg); send(msg); render(); }
  }
  // and where a browser clicks anyway, the result's and summary's buttons ignore taps in their first moment on screen
  let resultAt = 0, overAt = 0;
  const settled = () => Date.now() - resultAt > 500;
  const overSettled = () => Date.now() - overAt > 500;
  function parseJoinCode(raw) {
    const s = String(raw || "").trim();
    if (!s) return "";
    if (s.includes("#")) {
      const after = s.slice(s.lastIndexOf("#") + 1).trim();
      const m = after.match(/^([A-Za-z0-9-]+)/);
      const c = m ? normCode(m[1]) : "";
      return c.length >= 4 && c.length <= 8 ? c : "";
    }
    const q = s.match(/[?&]race=([A-Za-z0-9-]+)(?:[^A-Za-z0-9-]|$)/i);
    if (q) {
      const c = normCode(q[1]);
      return c.length >= 4 && c.length <= 8 ? c : "";
    }
    if (/[./:]/.test(s)) return "";
    const m = s.match(/^([A-Za-z0-9-]+)$/);
    const c = m ? normCode(m[1]) : "";
    return c.length >= 4 && c.length <= 8 ? c : "";
  }
  function syncStartPrimary() {
    const hasCode = !!parseJoinCode($("code").value);
    $("join").classList.toggle("primary", hasCode);
    $("host").classList.toggle("primary", !hasCode);
  }
  $("next").onclick = () => { if (!settled()) return; if (m) act({ t: "ready", round: m.round }, (x) => R.ready(x, me, x.round)); };
  $("rematch").onclick = () => { if (!overSettled()) return; if (m) act({ t: "rematch", game: m.game }, (x) => R.rematch(x, me)); };
  $("quit-lobby").onclick = $("quit-race").onclick = $("leave").onclick = (e) => {
    if (e.target.id === "quit-race" && !settled()) return;
    if (e.target.id === "leave" && !overSettled()) return;
    const leaving = conn;
    conn = null;
    if (leaving && leaving.open) try { leaving.send({ t: "leave" }); } catch {}
    if (isHost) { store.del(hostKey(code)); store.del(seatKey(code)); }
    stop();
    if (leaving) try { leaving.close(); } catch {}
    code = ""; m = null; history.replaceState(null, "", location.pathname); status(""); render();
  };
  $("host").onclick = () => { saveName(); status(""); const c = L.newRoom(); store.del(seatKey(c)); start(c, true); };
  $("join").onclick = () => { const c = parseJoinCode($("code").value); if (!c) { status("Enter a 4–8 letter room code."); $("code").focus(); return; } saveName(); status(""); start(c, !!store.get(hostKey(c), null)); };
  $("code").addEventListener("input", () => { status(""); syncStartPrimary(); });
  $("code").addEventListener("keydown", (e) => { if (e.key === "Enter") $("join").click(); });
  $("code").addEventListener("paste", (e) => {
    const c = parseJoinCode(e.clipboardData && e.clipboardData.getData("text"));
    if (!c) return;
    e.preventDefault();
    $("code").value = c;
    status("");
    syncStartPrimary();
  });
  $("name").addEventListener("keydown", (e) => { if (e.key === "Enter" && parseJoinCode($("code").value)) $("join").click(); });
  function saveName() { store.set("sb:name", myName()); }
  $("name").value = String(store.get("sb:name", "") || "").slice(0, 20);
  const inviteUrl = () => location.origin + location.pathname + "#" + code;
  $("copy").onclick = async () => {
    try { await navigator.clipboard.writeText(inviteUrl()); flash($("copy"), "Copied"); }
    catch { $("invite-url").focus(); $("invite-url").select(); }
  };
  if (!navigator.share) $("share").hidden = true;
  $("share").onclick = () => navigator.share({ title: "Cube race", url: inviteUrl() }).catch(() => {});
  function flash(b, t) { const was = b.textContent; b.textContent = t; setTimeout(() => (b.textContent = was), 1200); }

  // ---------- render ----------
  const NET_AT = { U: [0, 3], L: [3, 0], F: [3, 3], R: [3, 6], B: [3, 9], D: [6, 3] };
  const LIVE = { ready: "Ready", inspecting: "Inspecting", solving: "Solving", done: "Done", away: "Away", "": "Joining" };
  function view() {
    if (!code) return "start";
    if (!m) return isHost ? "lobby" : "start";
    if (!m.players[1]) return "lobby";
    return R.champion(m) ? "over" : "race";
  }
  let shown = { r: 0, g: 0 };
  function render() {
    const prevView = document.body.dataset.view;
    const v = view();
    if (v === "over" && prevView !== "over") overAt = Date.now();
    document.body.dataset.view = v;
    if (v === "start") { if (code && !isHost) $("code").value = code; syncStartPrimary(); return; }
    if (v === "lobby") { $("room-code").textContent = code; $("invite-url").value = inviteUrl(); return; }
    const op = opUid(), sc = R.score(m), r = m.round;
    $("me-name").textContent = m.names[me] || "You";
    $("op-name").textContent = opName();
    $("my-time-label").textContent = $("rounds-me").textContent = m.names[me] || "You";
    $("op-time-label").textContent = $("rounds-op").textContent = opName();
    $("me-score").textContent = sc[me] || 0;
    $("op-score").textContent = sc[op] || 0;
    $("round").textContent = "Round " + r;
    // The opponent: away if the link is down, done once their time is in, else what their timer is doing
    const opDone = !!(m.solves[r] || {})[op];
    const st = !conn ? "away" : opDone ? "done" : opLive && opLive !== "away" ? opLive : "ready";
    $("op-state").textContent = Object.hasOwn(LIVE, st) ? LIVE[st] : "Ready";
    $("op-state").dataset.state = st || "joining";
    $("pips").innerHTML = "";
    for (let i = 1; i <= r; i++) {
      const o = R.outcome(m, i), el = document.createElement("i");
      el.className = !o.done ? "now" : o.winner === "tie" ? "tie" : o.winner === me ? "win" : "loss";
      $("pips").appendChild(el);
    }
    if (v === "over") { renderOver(); return; }
    if (shown.r !== r || shown.g !== m.game) {   // a new scramble: never while a solve is under way (the round only moves when I press Next)
      shown = { r, g: m.game };
      const s = R.scrambleFor(L, code, m.game, r);
      $("scramble").textContent = s;
      const n = L.net(L.apply(L.solved(), s));
      let html = "";   // only fixed class names and numbers go in here
      for (const f in NET_AT) {
        const [r0, c0] = NET_AT[f];
        for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++)
          html += `<i class="c${n[f][a][b]}" style="grid-row:${r0 + a + 1};grid-column:${c0 + b + 1}"></i>`;
      }
      $("net").innerHTML = html;
      $("net").setAttribute("aria-label", "Scrambled cube after " + s);
      if (st0().phase === "idle") $("time").textContent = "0.00";
    }
    const mine = mySolve(r), o = R.outcome(m, r);
    if (mine && $("result").hidden) resultAt = Date.now();
    $("result").hidden = !mine;
    const label = (s) => (s ? L.fmt(R.effective(s)) + (s.pen === 2 ? "+" : "") : "–");
    $("my-time").textContent = label(mine);
    $("op-time").textContent = o.done ? label((m.solves[r] || {})[op]) : opDone ? "Done" : "…";
    $("my-time").dataset.win = o.done && o.winner === me ? "1" : "";
    $("op-time").dataset.win = o.done && o.winner === op ? "1" : "";
    $("result-line").textContent = !o.done ? "Waiting for " + opName() + "…" : o.winner === "tie" ? "Tie" : o.winner === me ? "You took round " + r : opName() + " took round " + r;
    const iReady = m.ready[me] === r + 1 || !!(asked && asked.t === "ready" && asked.round === r);
    $("next").hidden = !o.done;
    $("next").disabled = iReady;
    $("next-wait").hidden = !(o.done && iReady);
    $("next-wait").textContent = "Waiting for " + opName() + " to be ready";
    if (mine && st0().phase === "idle") $("time").textContent = label(mine);
    pad.setAttribute("aria-disabled", String(!canSolve()));
  }
  function renderOver() {
    const sc = R.score(m), op = opUid(), win = R.champion(m) === me;
    $("winner").textContent = (win ? "You win " : opName() + " wins ") + (sc[R.champion(m)]) + "–" + (win ? sc[op] : sc[me]);
    const tb = $("rounds"); tb.innerHTML = "";
    for (let i = 1; i <= m.round; i++) {
      const o = R.outcome(m, i); if (!o.done) continue;
      const tr = document.createElement("tr");
      const pen = (p) => ((m.solves[i] || {})[p] || {}).pen === 2 ? "+" : "";
      const cells = [String(i), L.fmt(o.times[me]) + pen(me), L.fmt(o.times[op]) + pen(op), o.winner === "tie" ? "Tie" : o.winner === me ? "You" : opName()];
      for (const t of cells) { const td = document.createElement("td"); td.textContent = t; tr.appendChild(td); }
      tr.dataset.win = o.winner === me ? "me" : o.winner === "tie" ? "tie" : "op";
      tb.appendChild(tr);
    }
    const want = !!m.rematch[me] || !!(asked && asked.t === "rematch" && asked.game === m.game);
    $("rematch").disabled = want;
    $("rematch").textContent = want ? "Waiting…" : m.rematch[op] ? "Accept rematch" : "Rematch";
    const note = want ? "Waiting for " + opName() : m.rematch[op] ? opName() + " wants a rematch" : "";
    $("rematch-note").textContent = note;
    $("rematch-note").hidden = !note;
  }

  // ---------- timer (the machine is in logic.js) ----------
  const pad = $("pad");
  let tst = L.Timer.init(), holdTimer = 0, raf = 0;
  // Leaving a room drops any timer in progress: no inspection countdown, frame loop or wake lock carries into the next one.
  function resetTimer() {
    tst = L.Timer.init(); clearTimeout(holdTimer); cancelAnimationFrame(raf); awake(false);
    pad.className = "pad idle"; $("cancel").hidden = true; myLive = "ready";
  }
  const st0 = () => tst;
  const holdingPhase = (p) => p === "holding" || p === "inspect-holding";
  const running = () => tst.phase === "running";
  const canSolve = () => !!(m && view() === "race" && !mySolve(m.round));
  function liveOf(s) {
    if (s.phase === "running") return "solving";
    if (s.inspectStart) return "inspecting";
    return m && mySolve(m.round) ? "done" : "ready";
  }
  function dispatch(ev) {
    if (ev === "down" && tst.phase === "idle" && !canSolve()) return;
    const prev = tst.phase;
    tst = L.Timer.reduce(tst, ev, performance.now(), HOLD_MS);
    if (holdingPhase(tst.phase) && !holdingPhase(prev)) holdTimer = setTimeout(() => dispatch("hold"), HOLD_MS);
    if (!holdingPhase(tst.phase)) clearTimeout(holdTimer);
    pad.className = "pad " + (tst.phase === "inspect-holding" ? "holding" : tst.phase);
    $("cancel").hidden = !L.Timer.canCancel(tst);
    awake(L.Timer.keepAwake(tst));
    if (tst.result) record(tst.result);
    else if (ev === "escape" && prev !== "idle" && tst.phase === "idle") $("time").textContent = "0.00";
    const lv = liveOf(tst);
    if (lv !== myLive) { myLive = lv; if (isHost) send({ t: "state", m, live: myLive }); else send({ t: "live", live: myLive }); }
    cancelAnimationFrame(raf);
    if (tst.phase !== "idle") raf = requestAnimationFrame(tick);
    if (tst.phase === "idle" && prev !== "idle") render();
  }
  function tick() {
    const text = L.Timer.display(tst, performance.now());
    if (text !== null) $("time").textContent = text;
    if (tst.phase !== "idle") raf = requestAnimationFrame(tick);
  }
  let lock = null;
  function awake(on) {
    if (!navigator.wakeLock) return;
    if (on && !lock) lock = navigator.wakeLock.request("screen").catch(() => null);
    else if (!on && lock) { const l = lock; lock = null; l.then((s) => s && s.release()).catch(() => {}); }
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && L.Timer.keepAwake(tst)) { awake(false); awake(true); } });
  $("cancel").onclick = (e) => { if (!L.Timer.canCancel(tst)) return; dispatch("escape"); if (e.detail === 0) pad.focus(); };
  let finger = null;
  pad.addEventListener("pointerdown", (e) => {
    if (e.button > 0 || finger !== null) return;
    e.preventDefault();
    finger = e.pointerId;
    if (pad.setPointerCapture) try { pad.setPointerCapture(e.pointerId); } catch {}
    dispatch("down");
  });
  // On window: the stop tap hides the pad (the result takes its place) while the finger is still down
  window.addEventListener("pointerup", (e) => { if (e.pointerId !== finger) return; finger = null; e.preventDefault(); dispatch("up"); });
  // The tap that stops a solve must not click whatever takes the pad's place (the result card's buttons)
  pad.addEventListener("touchend", (e) => e.preventDefault(), { passive: false });
  window.addEventListener("pointercancel", (e) => { if (e.pointerId !== finger) return; finger = null; dispatch("cancel"); });
  window.addEventListener("blur", () => { swallow = ""; finger = null; dispatch("cancel"); });
  document.addEventListener("click", (e) => { const b = e.detail > 0 && e.target.closest && e.target.closest("button"); if (b) b.blur(); });
  const typing = (e) => e.target.closest && e.target.closest("input:not([readonly]), textarea, select");
  let swallow = "";
  document.addEventListener("keydown", (e) => {
    if ((typing(e) && !running()) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.repeat) { if (swallow) e.preventDefault(); return; }
    if (e.key === "Escape") { dispatch("escape"); return; }
    if (view() !== "race") return;
    const go = e.code === "Space" || (e.code === "Enter" && e.target === pad);
    if (!go) return;
    if (!running() && e.target.closest && e.target.closest("button, a, summary")) return;
    e.preventDefault();
    swallow = e.code;
    dispatch("down");
  });
  document.addEventListener("keyup", (e) => { if (e.code !== swallow) return; swallow = ""; e.preventDefault(); dispatch("up"); });

  // ---------- open: a link with a code joins it (or resumes hosting it on the device that made it) ----------
  function fromHash() {
    let c = "";
    try { c = normCode(decodeURIComponent(location.hash.slice(1))); } catch { c = normCode(location.hash.slice(1)); }
    if (!c || c === code) return;
    if (code) stop();
    if (store.get(hostKey(c), null)) { start(c, true); return; }
    if (myName()) { start(c, false); return; }
    code = ""; $("code").value = c; render(); $("name").focus();   // a friend's first visit: name first, then Join
  }
  // Read-only connection state, for debugging
  window.raceState = () => ({ code, isHost, linked: !!(conn && conn.open), peer: peer && { open: peer.open, disconnected: peer.disconnected, destroyed: peer.destroyed }, round: m && m.round, view: view() });
  // Read-only: the finished match as the share card needs it (names and each decided round's times). It stays in the page.
  window.raceResult = () => {
    if (!m || !R.champion(m)) return null;
    const op = opUid(), rounds = [];
    for (let i = 1; i <= m.round; i++) {
      const o = R.outcome(m, i); if (!o.done) continue;
      const s = m.solves[i] || {};
      rounds.push({ times: [o.times[me], o.times[op]], plus: [(s[me] || {}).pen === 2, (s[op] || {}).pen === 2] });
    }
    return { names: [m.names[me] || "", m.names[op] || ""], rounds };
  };
  window.addEventListener("hashchange", () => { if (!running()) fromHash(); });
  render();
  fromHash();
})();
