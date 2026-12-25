/* ══════════════════════════════════════════════════════════════════════
   NET — the one WebSocket to the server
   ══════════════════════════════════════════════════════════════════════
   Online, this screen decides nothing. It sends what the player did and
   draws the state the server sends back. The server's clock travels with
   every message, so the windows that depend on time are judged by it.
   ══════════════════════════════════════════════════════════════════════ */
import type { Action, GameEvent, GameState } from "@exploding-catan/engine";
import { PROTOCOL_VERSION, type ClientMsg, type GameRecord, type RoomConfig, type RoomInfo, type ServerMsg } from "@exploding-catan/protocol";

const TOKEN_KEY = "exploding-catan:token";
const NAME_KEY = "exploding-catan:name";
const SERVER_KEY = "exploding-catan:server";
const AVATAR_KEY = "exploding-catan:avatar";
const ROOM_WAIT_MS = 6000;

export interface NetHandlers {
  room(room: RoomInfo | null): void;
  state(state: GameState, events: GameEvent[], seat: number | null): void;
  chat(seat: number | null, name: string, text: string, at: number): void;
  /** A word from the table: who sat down, who left, why there is no chair. */
  notice(text: string, kind: "info" | "big"): void;
  /** The record book's lines for the people at this table. */
  records(list: GameRecord[]): void;
  emote(seat: number, emoji: string): void;
  clock(p: { turnTimerUntil: number; turnTickAt: number; implodeUntil: number; implodeFrom: number }): void;
  refused(error: string): void;
  error(message: string): void;
  connection(up: boolean): void;
}

export class Net {
  ws: WebSocket | null = null;
  room: RoomInfo | null = null;
  seat: number | null = null;
  name = "";
  url = "";
  private offset = 0;
  private handlers: NetHandlers;
  private retry: number | null = null;
  /** We were at a table when the connection dropped. Kept through retries that fail, until the server answers. */
  private droppedFromRoom = false;
  /** The portrait this person wants, sent to the server once per seat taken. */
  private wantAvatar: string | null = null;
  private avatarSentFor: string | null = null;

  constructor(handlers: NetHandlers) { this.handlers = handlers; this.wantAvatar = Net.savedAvatar(); }

  static savedAvatar(): string | null { try { return localStorage.getItem(AVATAR_KEY); } catch { return null; } }
  /** Remember the portrait; it follows this person to whatever seat they take. */
  preferAvatar(avatar: string): void {
    this.wantAvatar = avatar;
    this.avatarSentFor = null;
    try { localStorage.setItem(AVATAR_KEY, avatar); } catch { /* fine */ }
    if (this.room && this.seat !== null) this.setAvatar(avatar);
  }

  get connected(): boolean { return !!this.ws && this.ws.readyState === WebSocket.OPEN; }
  get online(): boolean { return this.connected && !!this.room; }
  /** The server's clock, as best this screen can tell. */
  now(): number { return Date.now() + this.offset; }

  /** The server built into this page at build time (VITE_SERVER_URL), or when the server itself served the page. */
  static configuredUrl(): string {
    const env = (import.meta.env?.VITE_SERVER_URL as string | undefined) ?? "";
    if (env) return env;
    if (location.hostname.endsWith("github.io") || location.protocol === "file:" || /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return "";
    return (location.protocol === "https:" ? "wss://" : "ws://") + location.host;
  }
  /** Where the server is: configured, remembered, or this same host when the server served the page. */
  static defaultUrl(): string {
    const env = (import.meta.env?.VITE_SERVER_URL as string | undefined) ?? "";
    if (env) return env;
    try { const saved = localStorage.getItem(SERVER_KEY); if (saved) return saved; } catch { /* no storage */ }
    if (location.hostname.endsWith("github.io") || location.protocol === "file:") return "";
    return (location.protocol === "https:" ? "wss://" : "ws://") + location.host;
  }
  static savedName(): string { try { return localStorage.getItem(NAME_KEY) ?? ""; } catch { return ""; } }

  connect(url: string, name: string): Promise<void> {
    const hadRoom = this.droppedFromRoom || !!this.room; // a reconnect after a drop: were we at a table?
    this.disconnect();
    this.droppedFromRoom = hadRoom;
    this.url = url;
    this.name = name;
    try { localStorage.setItem(SERVER_KEY, url); localStorage.setItem(NAME_KEY, name); } catch { /* fine */ }
    return new Promise((res, rej) => {
      let ws: WebSocket;
      try { ws = new WebSocket(url); } catch (e) { rej(e); return; }
      this.ws = ws;
      let settled = false;
      let token: string | undefined;
      try { token = localStorage.getItem(TOKEN_KEY) ?? undefined; } catch { /* none */ }
      ws.onopen = () => { this.send({ t: "hello", v: PROTOCOL_VERSION, name, ...(token ? { token } : {}) }); };
      // A socket we have moved on from still has its last words. They settle its own promise and touch nothing else.
      const stale = () => this.ws !== ws;
      ws.onmessage = (ev) => {
        if (stale()) return;
        const m = JSON.parse(String(ev.data)) as ServerMsg;
        if (m.t === "welcome") {
          // A fresh token while we were at a table means the server does not know us any more
          // (it restarted, and the free host keeps rooms in memory): the table is gone. Say so, once.
          const lost = hadRoom && m.token !== token;
          this.droppedFromRoom = false;
          try { localStorage.setItem(TOKEN_KEY, m.token); } catch { /* fine */ }
          this.name = m.name;
          this.handlers.connection(true);
          if (!settled) { settled = true; res(); }
          if (lost) { this.room = null; this.seat = null; this.handlers.error("The server restarted and lost this table. Host a new one."); this.handlers.room(null); }
          return;
        }
        this.handle(m);
      };
      ws.onerror = () => { if (!settled) { settled = true; rej(new Error(stale() ? "this connection was replaced" : "could not reach the server")); } };
      ws.onclose = (ev) => {
        if (stale()) {
          if (!settled) { settled = true; rej(new Error("this connection was replaced")); }
          if (!this.ws) this.handlers.connection(false); // hung up on purpose, and nothing took its place
          return;
        }
        this.ws = null;
        this.handlers.connection(false);
        if (!settled) { settled = true; rej(new Error(ev.reason || "the server closed the connection")); return; }
        // Dropped: come back and pick the seat up again, unless another tab has it.
        if (ev.code !== 4000) this.retry = window.setTimeout(() => { this.connect(url, this.name).catch(() => { /* tries again on close */ }); }, 1500);
      };
    });
  }
  disconnect(): void {
    this.droppedFromRoom = false;
    if (this.retry) { clearTimeout(this.retry); this.retry = null; }
    if (this.ws) { try { this.ws.close(); } catch { /* gone */ } }
    this.ws = null;
    this.room = null;
    this.seat = null;
  }
  private handle(m: ServerMsg): void {
    switch (m.t) {
      case "room": {
        if (this.roomTimer) { clearTimeout(this.roomTimer); this.roomTimer = null; }
        this.offset = m.now - Date.now(); this.room = m.room; this.seat = m.room.seat;
        // Sitting down: wear the chosen portrait, once (the server says no to one it does not know).
        const key = m.room.seat === null ? null : `${m.room.code}:${m.room.seat}`;
        if (key && this.wantAvatar && this.avatarSentFor !== key && m.room.seats[m.room.seat!]?.avatar !== this.wantAvatar) { this.avatarSentFor = key; this.setAvatar(this.wantAvatar); }
        this.handlers.room(m.room);
        break;
      }
      case "left": this.room = null; this.seat = null; this.handlers.room(null); break;
      case "state": this.offset = m.now - Date.now(); this.seat = m.seat; this.handlers.state(m.state, m.events, m.seat); break;
      case "clock": this.offset = m.now - Date.now(); this.handlers.clock(m); break;
      case "refused": if (this.roomTimer) { clearTimeout(this.roomTimer); this.roomTimer = null; } this.handlers.refused(m.error); break;
      case "error": this.handlers.error(m.message); break;
      case "chat": this.handlers.chat(m.seat, m.name, m.text, m.at); break;
      case "notice": this.handlers.notice(m.text, m.kind); break;
      case "records": this.handlers.records(m.list); break;
      case "emote": this.handlers.emote(m.seat, m.emoji); break;
      case "pong": this.offset = m.now - Date.now(); break;
    }
  }
  send(m: ClientMsg): void {
    if (!this.connected) { this.handlers.error("not connected"); return; }
    this.ws!.send(JSON.stringify(m));
  }
  create(seats: number, config: RoomConfig): void { this.send({ t: "create", seats, config }); this.expectRoom(); }
  join(code: string): void { this.send({ t: "join", code: code.toUpperCase().trim() }); this.expectRoom(); }
  /* A table asked for should arrive within moments. When it does not (the
     request met a server mid-restart, say), say so instead of leaving an
     empty table with no word. */
  private roomTimer: number | null = null;
  private expectRoom(): void {
    if (this.roomTimer) clearTimeout(this.roomTimer);
    this.roomTimer = window.setTimeout(() => { this.roomTimer = null; if (!this.room) this.handlers.refused("The server did not answer. Try again."); }, ROOM_WAIT_MS);
  }
  sit(seat: number): void { this.send({ t: "sit", seat }); }
  stand(): void { this.send({ t: "stand" }); }
  bot(seat: number, on: boolean): void { this.send({ t: "bot", seat, on }); }
  config(config: Partial<RoomConfig>): void { this.send({ t: "config", config }); }
  start(): void { this.send({ t: "start" }); }
  /** Back to the lobby at this table. `end` gives up a game that is still being played. */
  restart(end = false): void { this.send({ t: "restart", ...(end ? { end } : {}) }); }
  leave(): void { this.send({ t: "leave" }); this.room = null; this.seat = null; }
  action(action: Action): void { this.send({ t: "action", action }); }
  chat(text: string): void { this.send({ t: "chat", text }); }
  setAvatar(avatar: string): void { this.send({ t: "setAvatar", avatar }); }
  emote(emoji: string): void { this.send({ t: "emote", emoji }); }
  requestRecords(): void { this.send({ t: "records" }); }
}
