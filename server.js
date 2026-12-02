// Blockland shared-world server (Node.js + ws)
// Rooms of max 20 players. A new room is created automatically when all are full.
const http = require('http');
const { WebSocketServer } = require('ws');

const MAX = 20, SPEED = +process.env.SPEED || 1;   // SPEED only for testing
const ZC = [0, -7], ZR = 9;
const dayLen = r => Math.max(35, 80 - r * 4), nightLen = r => 40 + r * 4;

// same terrain function as the client
function H(x, z) {
  const d = Math.hypot(x, z);
  const hill = Math.sin(x*.03)*6 + Math.cos(z*.035)*6 + Math.sin((x+z)*.07)*3 + Math.sin(x*.13)*Math.cos(z*.11)*1.2 + Math.max(0, Math.sin(x*.012+1)*Math.cos(z*.014))*14;
  const m = Math.min(1, Math.max(0, (d-12)/30));
  return hill*m + 1.5 + (d > 170 ? -(d-170)*.4 : 0);
}
function gen(n, minH, minD, range) {
  const a = [];
  while (a.length < n) {
    const x = (Math.random()-.5)*range, z = (Math.random()-.5)*range;
    if (H(x, z) < minH || Math.hypot(x, z) < minD) continue;
    a.push([+x.toFixed(1), +z.toFixed(1)]);
  }
  return a;
}
const num = (v, lim) => { v = +v; return Number.isFinite(v) ? Math.max(-lim, Math.min(lim, v)) : 0; };

class Room {
  constructor(id) {
    this.id = id; this.players = new Map();
    this.items = { c: gen(40, .8, 8, 300), a: gen(30, 1, 6, 320), w: gen(24, 1, 12, 320) };
    this.reset();
  }
  reset() {
    this.phase = 'day'; this.round = 1; this.pt = 0; this.fuel = 100; this.fs = 'on'; this.nextOut = 1e9; this.fsT = 0;
    this.flash = 0; this.mons = []; this.mid = 1; this.taken = { c: new Set(), a: new Set(), w: new Set() };
    for (const p of this.players.values()) p.dead = false;
  }
  send(o, except) { const s = JSON.stringify(o); for (const p of this.players.values()) if (p !== except && p.ws.readyState === 1) p.ws.send(s); }
  ev(x, b, c) { this.send({ t: 'ev', x, b, c }); }
  fireOn() { return this.fuel > 0 && this.fs !== 'out'; }
  alive() { return [...this.players.values()].filter(p => p.joined && !p.dead); }
  relight() { this.fs = 'on'; this.nextOut = this.round >= 4 && this.pt < nightLen(this.round) - 15 ? this.pt + 8 + Math.random()*10 : 1e9; }
  startNight(al) {
    this.phase = 'night'; this.pt = 0; this.fs = 'on'; this.fsT = 0; this.flash = 2;
    this.nextOut = nightLen(this.round) * (.25 + Math.random()*.4);
    const n = 1 + Math.ceil(this.round / 2);
    for (let i = 0; i < n; i++) {
      const o = al.length ? al[Math.floor(Math.random()*al.length)] : { x: 0, z: 0 };
      const a = Math.random()*6.28, r = 40 + Math.random()*15;
      let x = o.x + Math.cos(a)*r, z = o.z + Math.sin(a)*r; const k = Math.hypot(x, z);
      if (k > 180) { x *= 180/k; z *= 180/k; }
      this.mons.push({ id: this.mid++, x, z, spd: 4.5 + this.round*.95 + Math.random()*.8 });
    }
  }
  dawn() {
    this.round++; this.phase = 'day'; this.pt = 0; this.fuel = 100; this.fs = 'on'; this.nextOut = 1e9; this.mons = [];
    this.taken = { c: new Set(), a: new Set(), w: new Set() };
    for (const p of this.players.values()) p.dead = false;
  }
  tick(dt) {
    const al = this.alive(); this.pt += dt; this.flash = Math.max(0, this.flash - dt);
    if (this.phase === 'day') { if (this.pt >= dayLen(this.round)) this.startNight(al); return; }
    if (this.pt >= nightLen(this.round)) {
      if (this.round >= 10) { this.ev('🏆 The whole world survived all 10 nights! Starting over…', 1, '#fc3'); this.reset(); }
      else this.dawn();
      return;
    }
    if (this.fuel > 0) {
      if (this.fs === 'on' && this.pt >= this.nextOut) { this.fs = 'warn'; this.fsT = 1.6; }
      else if (this.fs === 'warn') { this.fsT -= dt; if (this.fsT <= 0) { this.fs = 'out'; this.fsT = 25; } }
      else if (this.fs === 'out') { this.fsT -= dt; if (this.fsT <= 0) this.relight(); }
      if (this.fireOn() && al.some(p => Math.hypot(p.x-ZC[0], p.z-ZC[1]) < ZR)) this.fuel = Math.max(0, this.fuel - dt*(2 + this.round*.5));
    }
    for (const m of this.mons) {
      let t = null, bd = 1e9;
      for (const p of al) { const d = Math.hypot(p.x-m.x, p.z-m.z); if (d < bd) { bd = d; t = p; } }
      if (t) { const d = bd || 1, s = m.spd * (this.flash > 0 ? .3 : 1) * dt; m.x += (t.x-m.x)/d*s; m.z += (t.z-m.z)/d*s; }
      if (this.fireOn()) {
        const ex = m.x-ZC[0], ez = m.z-ZC[1], ed = Math.hypot(ex, ez) || 1;
        if (ed < ZR + 2.6) { m.x = ZC[0] + ex/ed*(ZR+2.6); m.z = ZC[1] + ez/ed*(ZR+2.6); }
      }
    }
    if (!al.length && [...this.players.values()].some(p => p.joined)) {
      this.ev('💀 Everyone fell! The world resets…', 1, '#f55'); this.reset();
    }
  }
  broadcast() {
    const all = [...this.players.values()], joined = all.filter(p => p.joined);
    const vis = joined.filter(p => !p.dead).map(p => ({ id: p.id, n: p.n, c: p.c, x: p.x, y: p.y, z: p.z, r: p.r, m: p.m }));
    const W = { ph: this.phase, rd: this.round, pt: +this.pt.toFixed(2), fu: +this.fuel.toFixed(1), fs: this.fs, fl: +this.flash.toFixed(2), on: joined.length, al: vis.length };
    const M = this.mons.map(m => [m.id, +m.x.toFixed(2), +m.z.toFixed(2)]);
    for (const p of all) if (p.ws.readyState === 1) p.ws.send(JSON.stringify({ t: 'w', p: vis.filter(q => q.id !== p.id), w: W, m: M }));
  }
  onMsg(p, m) {
    if (m.t === 'j') {
      p.n = String(m.n || 'Player').replace(/[<>]/g, '').slice(0, 16) || 'Player';
      p.c = Math.max(0, Math.min(3, m.c | 0));
      if (!p.joined) { p.joined = true; this.ev('➕ ' + p.n + ' joined'); }
    } else if (m.t === 's') {
      if (p.dead) return;
      p.x = num(m.x, 250); p.y = num(m.y, 100); p.z = num(m.z, 250); p.r = num(m.r, 20); p.m = m.m ? 1 : 0; p.c = Math.max(0, Math.min(3, m.c | 0));
    } else if (m.t === 'hit') {
      const mo = this.mons.find(q => q.id === m.id);
      if (mo) { const dx = p.x-mo.x, dz = p.z-mo.z, d = Math.hypot(dx, dz) || 1; if (d < 8) { mo.x -= dx/d*5; mo.z -= dz/d*5; } }
    } else if (m.t === 'die') {
      if (!p.dead && this.phase === 'night') { p.dead = true; this.ev('💀 ' + p.n + ' was killed by ' + String(m.by || 'a monster').replace(/[<>]/g, '').slice(0, 24)); }
    } else if (m.t === 'get') {
      const k = m.k, i = m.i | 0;
      if (this.items[k] && i >= 0 && i < this.items[k].length && !this.taken[k].has(i)) { this.taken[k].add(i); this.send({ t: 'g', k, i }, p); }
    } else if (m.t === 'chat') {
      const now = Date.now();
      if (!p.joined || now - (p.lc || 0) < 800) return;
      p.lc = now;
      const x = String(m.x || '').replace(/[<>]/g, '').trim().slice(0, 120);
      if (x) this.send({ t: 'chat', n: p.n, x, d: p.dead ? 1 : 0 });
    } else if (m.t === 'wood') {
      if (Math.hypot(p.x-ZC[0], p.z-ZC[1]) < 7 && this.phase === 'night') {
        if (this.fs === 'out') this.relight(); else if (this.fuel < 100) this.fuel = Math.min(100, this.fuel + 30);
      }
    }
  }
}

const rooms = new Map();
function assign() {
  for (const r of [...rooms.values()].sort((a, b) => a.id - b.id)) if (r.players.size < MAX) return r;
  let id = 1; while (rooms.has(id)) id++;
  const r = new Room(id); rooms.set(id, r); console.log('Created world', id); return r;
}

const server = http.createServer((q, r) => { r.writeHead(200); r.end('Blockland server running. Worlds: ' + rooms.size); });
const wss = new WebSocketServer({ server, maxPayload: 1024 });
let pid = 1;
wss.on('connection', (ws) => {
  const room = assign();
  const p = { id: pid++, ws, n: 'Player', c: 0, x: 0, y: 1.5, z: 0, r: 0, m: 0, dead: false, joined: false };
  room.players.set(p.id, p);
  ws.send(JSON.stringify({ t: 'hi', id: p.id, room: room.id, max: MAX, items: room.items, taken: { c: [...room.taken.c], a: [...room.taken.a], w: [...room.taken.w] } }));
  ws.on('message', d => { let m; try { m = JSON.parse(d); } catch { return; } if (m && typeof m === 'object') room.onMsg(p, m); });
  ws.on('close', () => {
    room.players.delete(p.id);
    if (p.joined) room.ev('➖ ' + p.n + ' left');
    if (room.players.size === 0) { rooms.delete(room.id); console.log('Closed empty world', room.id); }
  });
  ws.on('error', () => {});
});

let tk = 0;
setInterval(() => {
  tk++;
  for (const r of rooms.values()) { r.tick(.05 * SPEED); if (tk % 2 === 0) r.broadcast(); }
}, 50);

server.listen(process.env.PORT || 3000, () => console.log('Blockland server on port', process.env.PORT || 3000));
