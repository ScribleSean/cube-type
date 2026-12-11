// Runs inside the race page before its scripts. The race links two browsers through PeerJS, whose
// public broker is an outside service. For a capture, this stand-in offers the small part of the
// PeerJS interface that race.js uses and hands every message to capture.mjs, which passes it to the
// other page. Nothing leaves the machine. vendor/peerjs.min.js still loads; its Peer is ignored.
export function installPeer() {
  if (window.__capPeer) return;
  const out = (msg) => window.__capSend(JSON.stringify(msg));

  class Emitter {
    constructor() { this.handlers = {}; }
    on(name, fn) { (this.handlers[name] ||= []).push(fn); return this; }
    emit(name, ...args) { for (const fn of this.handlers[name] || []) fn(...args); }
  }

  const peers = new Map(), conns = new Map();
  let nextConn = 0;

  class Conn extends Emitter {
    constructor(local, remote, id) { super(); this.local = local; this.peer = remote; this.id = id; this.open = false; conns.set(id, this); }
    send(data) { if (this.open) out({ kind: 'data', from: this.local, to: this.peer, conn: this.id, data }); }
    close() {
      if (!conns.has(this.id)) return;
      conns.delete(this.id);
      const was = this.open;
      this.open = false;
      out({ kind: 'close', from: this.local, to: this.peer, conn: this.id });
      if (was) this.emit('close');
    }
  }

  class Peer extends Emitter {
    constructor(id) {
      super();
      this.id = id; this.open = false; this.disconnected = false; this.destroyed = false;
      peers.set(id, this);
      out({ kind: 'register', from: id });
      setTimeout(() => { if (!this.destroyed) { this.open = true; this.emit('open', id); } }, 0);
    }
    connect(remote) {
      const c = new Conn(this.id, remote, this.id + ':' + (++nextConn));
      out({ kind: 'connect', from: this.id, to: remote, conn: c.id });
      return c;
    }
    reconnect() {}
    destroy() {
      if (this.destroyed) return;
      this.destroyed = true; this.open = false;
      for (const c of [...conns.values()]) if (c.local === this.id) c.close();
      peers.delete(this.id);
      out({ kind: 'unregister', from: this.id });
    }
  }

  window.__capPeer = {
    Peer,
    receive(json) {
      const msg = JSON.parse(json);
      const peer = peers.get(msg.to);
      if (!peer) return;
      if (msg.kind === 'connect') {
        const c = new Conn(msg.to, msg.from, msg.conn);
        c.open = true;
        peer.emit('connection', c);
        out({ kind: 'accept', from: msg.to, to: msg.from, conn: msg.conn });
      } else if (msg.kind === 'accept') {
        const c = conns.get(msg.conn);
        if (c) { c.open = true; c.emit('open'); }
      } else if (msg.kind === 'data') {
        const c = conns.get(msg.conn);
        if (c && c.open) c.emit('data', msg.data);
      } else if (msg.kind === 'close') {
        const c = conns.get(msg.conn);
        if (c) { conns.delete(msg.conn); c.open = false; c.emit('close'); }
      } else if (msg.kind === 'nopeer') {
        peer.emit('error', { type: 'peer-unavailable' });
      }
    },
  };
  // vendor/peerjs.min.js loads after this and assigns `window.Peer`; the empty setter drops that.
  // This holds only while the bundle assigns through the property. If a future build declares a
  // top-level `class Peer`, the page fails to load it instead. The race scenario checks for this
  // stand-in before it starts (`ready` in scenarios/race.mjs), so that shows up as a clear timeout.
  Object.defineProperty(window, 'Peer', { configurable: false, get: () => Peer, set() {} });
}
