/* The connection's life: drops, retries, and sockets that outlive their welcome. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Net, type NetHandlers } from "../src/net/net";

/** A socket the test plays the server for. Closing is not instant, as in a browser. */
class FakeSocket {
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
  static all: FakeSocket[] = [];
  readyState = FakeSocket.CONNECTING;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((ev: { code: number; reason: string }) => void) | null = null;
  constructor(readonly url: string) { FakeSocket.all.push(this); }
  send(m: string): void { this.sent.push(m); }
  close(): void { if (this.readyState < FakeSocket.CLOSING) this.readyState = FakeSocket.CLOSING; }
  welcome(token: string): void { this.readyState = FakeSocket.OPEN; this.onopen?.(); this.say({ t: "welcome", v: 1, token, name: "Ann" }); }
  say(m: object): void { this.onmessage?.({ data: JSON.stringify(m) }); }
  /** The browser's word that it is gone; `failed` when it never got through. */
  gone(failed = false): void { this.readyState = FakeSocket.CLOSED; if (failed) this.onerror?.(); this.onclose?.({ code: 1006, reason: "" }); }
}
const last = () => FakeSocket.all[FakeSocket.all.length - 1];
const room = { code: "ABCD", config: {}, seats: [], started: true, over: false, host: true, seat: null };

let errors: string[], ups: boolean[], rooms: unknown[], net: Net;
beforeEach(() => {
  vi.useFakeTimers();
  const kept = new Map<string, string>();
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } });
  FakeSocket.all = []; errors = []; ups = []; rooms = [];
  const nothing = () => {};
  const handlers: NetHandlers = {
    room: (r) => { rooms.push(r); }, state: nothing, chat: nothing, notice: nothing, records: nothing, emote: nothing, clock: nothing, refused: nothing,
    error: (m) => { errors.push(m); }, connection: (up) => { ups.push(up); },
  };
  net = new Net(handlers);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

/** Connected, and at a table. */
async function seated(): Promise<FakeSocket> {
  const p = net.connect("ws://x", "Ann");
  const ws = last();
  ws.welcome("t1");
  await p;
  ws.say({ t: "room", room, now: Date.now() });
  return ws;
}

describe("a socket that was replaced", () => {
  it("closes without a word, and never takes the good one down with it", async () => {
    const old = await seated();
    const p = net.connect("ws://x", "Ann");
    const good = last();
    good.welcome("t1");
    await p;
    ups.length = 0;
    old.gone();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(FakeSocket.all.length).toBe(2);
    expect(good.readyState).toBe(FakeSocket.OPEN);
    expect(net.connected).toBe(true);
    expect(ups).toEqual([]);
  });
  it("has nothing more to say", async () => {
    const old = await seated();
    void net.connect("ws://x", "Ann").catch(() => {});
    rooms.length = 0;
    old.say({ t: "room", room, now: Date.now() });
    expect(rooms).toEqual([]);
    expect(net.room).toBeNull();
  });
  it("still settles the connect that was waiting on it, and not as a server out of reach", async () => {
    const first = net.connect("ws://x", "Ann").then(() => "up", (e: Error) => e.message);
    const old = last();
    const second = net.connect("ws://x", "Ann");
    old.gone(true);
    // "could not reach" is what the dialog keeps trying on, which would close the good socket.
    expect(await first).toMatch(/replaced/);
    last().welcome("t1");
    await second;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(FakeSocket.all.length).toBe(2);
  });
});

describe("a dropped connection", () => {
  it("is retried until the server is back", async () => {
    (await seated()).gone();
    expect(ups.at(-1)).toBe(false);
    for (let i = 0; i < 3; i++) { await vi.advanceTimersByTimeAsync(1500); last().gone(true); }
    await vi.advanceTimersByTimeAsync(1500);
    last().welcome("t1");
    expect(FakeSocket.all.length).toBe(5);
    expect(net.connected).toBe(true);
    expect(errors).toEqual([]);
  });
  it("says the table is lost, once, even when the first retry fails", async () => {
    (await seated()).gone();
    await vi.advanceTimersByTimeAsync(1500);
    last().gone(true);
    await vi.advanceTimersByTimeAsync(1500);
    last().welcome("t2"); // a token we never had: the server has forgotten us
    expect(errors).toEqual(["The server restarted and lost this table. Host a new one."]);
    expect(rooms.at(-1)).toBeNull();
    last().gone();
    await vi.advanceTimersByTimeAsync(1500);
    last().welcome("t3");
    expect(errors.length).toBe(1);
  });
  it("on purpose is not retried, the screen is told, and no table is mourned later", async () => {
    const ws = await seated();
    net.disconnect();
    ws.gone();
    expect(ups.at(-1)).toBe(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(FakeSocket.all.length).toBe(1);
    void net.connect("ws://x", "Ann");
    last().welcome("t2");
    expect(errors).toEqual([]);
  });
});
