/* A room on its own, with no sockets: what it lets through from a client, and
   what its timers do when things go wrong or the game ends. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyAction, createGame, type Action, type GameState } from "@exploding-catan/engine";
import { createTable, nextBotAction } from "@exploding-catan/bots";
import type { ServerMsg } from "@exploding-catan/protocol";
import { Room, type Client } from "../src/room";

const config = { mode: "normal" as const, board: "auto" as const, winPoints: 10, turnSeconds: 0 };
type Inbox = Client & { got: ServerMsg[] };
function client(uid: string): Inbox {
  const got: ServerMsg[] = [];
  return { uid, name: uid, connected: true, got, send: (m) => { got.push(m); } };
}
const states = (c: Inbox) => c.got.filter((m) => m.t === "state");
const ZERO = { wood: 0, brick: 0, sheep: 0, wheat: 0, ore: 0 };

/** Ann in the first seat, Ben in the second, mid-game in Ann's main phase. */
function table(): { room: Room; ann: Inbox; ben: Inbox } {
  const ann = client("Ann"), ben = client("Ben");
  const room = Room.create("TEST", ann, 2, config, 3000, 1000);
  room.join(ben);
  room.start(1);
  const s = room.state!;
  s.phase = "main"; s.select = null; s.cur = 0; s.turnCounter = 5; s.setupIdx = 99;
  s.players[0].res = { ...ZERO, wood: 4 };
  return { room, ann, ben };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("an action from a client", () => {
  const n = (over: object) => ({ ...ZERO, ...over });
  const malformed: [string, unknown][] = [
    ["not an object", null], ["a string", "roll"], ["no type", {}],
    ["an unknown type", { type: "win" }], ["an inherited name", { type: "constructor" }],
    ["counts as text", { type: "bankTrade", give: n({ wood: "1" }), get: n({ ore: "1" }) }],
    ["text that adds up: 4 wood for 10 ore", { type: "bankTrade", give: { wood: "1", brick: "", sheep: "", wheat: "", ore: "0" }, get: { wood: "", brick: "", sheep: "", wheat: "", ore: "10" } }],
    ["a negative count", { type: "bankTrade", give: n({ wood: 1 }), get: n({ ore: 2, wheat: -1 }) }],
    ["a missing bundle", { type: "bankTrade", give: n({ wood: 1 }) }],
    ["missing resources", { type: "buyCards", spend: { wood: 1 } }],
    ["a fraction", { type: "buyCards", spend: n({ wood: 0.5 }) }],
    ["an unsafe number", { type: "offerTrade", offer: n({ wood: 2 ** 60 }), want: ZERO }],
    ["a bundle that is a list", { type: "discard", bundle: [0, 0, 0, 0, 0] }],
    ["a null bundle", { type: "favorDemand", want: null }],
    ["an answer that is not yes or no", { type: "answerTrade", accept: "no" }],
    ["no vertex", { type: "placeSettlement" }], ["a vertex off the board", { type: "placeCity", vid: 9999 }],
    ["an edge off the board", { type: "placeRoad", eid: -1 }], ["a hex off the board", { type: "pickHex", hid: 99 }],
    ["a hex by property name", { type: "pickHex", hid: "length" }],
    ["a seat that is not there", { type: "pickSeat", target: 2 }], ["a victim that is not there", { type: "pickVictim", target: 6 }],
    ["a partner that is not there", { type: "acceptTrade", with: "0" }],
    ["no card", { type: "playCard" }], ["a line by text", { type: "nope", jid: "1" }], ["no line", { type: "defuse" }],
    ["no card to move", { type: "reorderHand", to: 0 }], ["nowhere to move it", { type: "reorderHand", from: 0 }],
    ["a portrait that does not exist", { type: "setAvatar", avatar: "<img>" }],
  ];
  it.each(malformed)("is turned away at the door: %s", (_what, action) => {
    const { room } = table();
    const before = structuredClone(room.state);
    // The room's own word for it, not whatever the engine happened to trip over.
    expect(() => room.act("Ann", action as Action)).toThrow(/malformed action/);
    expect(room.state).toEqual(before);
  });
  it("is rebuilt from the fields its type has: nothing else rides along into the state", () => {
    const { room } = table();
    room.act("Ann", { type: "offerTrade", seat: 1, offer: n({ wood: 1, gold: 9 }), want: n({ ore: 1 }), extra: true } as unknown as Action);
    expect(room.state!.trade).toMatchObject({ from: 0 });
    expect(room.state!.trade!.offer).toEqual(n({ wood: 1 }));
  });
  it("an honest bank trade and a card moved to the end of the hand still go through", () => {
    const { room } = table();
    room.act("Ann", { type: "bankTrade", seat: 0, give: n({ wood: 1 }), get: n({ ore: 1 }) });
    expect(room.state!.players[0].res).toEqual(n({ ore: 1 }));
    room.state!.players[0].cards = [1, 2].map((id) => ({ id, key: "skip" as const, flavor: null, boughtTurn: -1 }));
    room.act("Ann", { type: "reorderHand", seat: 0, from: 0, to: null });
    expect(room.state!.players[0].cards.map((c) => c.id)).toEqual([2, 1]);
  });
  it("lets through every action of whole games, unchanged", async () => {
    const { readAction } = await import("../src/actions");
    const seen = new Set<string>();
    for (const [seed, players, mode] of [[11, 4, "normal"], [2, 4, "fast"], [3, 5, "fastplus"], [8, 3, "fastplus"]] as const) {
      let s: GameState = createGame({ players: Array.from({ length: players }, (_, i) => ({ name: "P" + i })), mode }, seed);
      const bots = createTable(s.players.map((p) => p.id), seed);
      let now = 1_000_000;
      for (let i = 0; i < 6000 && s.phase !== "over"; i++) {
        now += 400;
        const a = nextBotAction(bots, s, now) ?? { type: "tick" as const };
        if (a.type !== "tick") { expect(readAction(JSON.parse(JSON.stringify(a)), a.seat, s)).toEqual(a); seen.add(a.type); }
        const r = applyAction(s, a, now);
        if (r.ok) s = r.state;
      }
    }
    // What the bots never do, a person does: exactly as the web app sends it.
    const s = table().room.state!;
    const byHand: Action[] = [
      { type: "cancelSelect", seat: 0 }, { type: "cancelTrade", seat: 0 }, { type: "nopeTurn", seat: 0 }, { type: "nope", seat: 0, jid: 1 },
      { type: "defuse", seat: 0, jid: 1 }, { type: "pickVictim", seat: 0, target: 1 }, { type: "pickSeat", seat: 0, target: 1 }, { type: "acceptTrade", seat: 0, with: 1 },
      { type: "favorDemand", seat: 0, want: n({ ore: 3 }) }, { type: "bankTrade", seat: 0, give: n({ wood: 1 }), get: n({ ore: 1 }) }, { type: "discard", seat: 0, bundle: n({ wood: 4 }) },
      { type: "reorderHand", seat: 0, from: 1, to: null }, { type: "reorderHand", seat: 0, from: 1, to: 0 }, { type: "setAvatar", seat: 0, avatar: "7" },
      { type: "placeCity", seat: 0, vid: s.vOwner.length - 1 }, { type: "placeRoad", seat: 0, eid: s.eOwner.length - 1 }, { type: "pickHex", seat: 0, hid: s.terrain.length - 1 },
    ];
    for (const a of byHand) { if (a.type === "tick") continue; expect(readAction(JSON.parse(JSON.stringify(a)), 0, s)).toEqual(a); seen.add(a.type); }
    expect(seen.size).toBe(23);
  });
});

describe("a room's timers", () => {
  it("log an exception and carry on, rather than take the process down", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const ann = client("Ann");
    const room = Room.create("TEST", ann, 2, { ...config, turnSeconds: 30 }, 1000, 1000);
    room.setBot(1, true);
    room.start(1);
    const good = room.state!;
    good.phase = "main"; good.select = null; good.cur = 0; good.turnTimerUntil = Date.now() + 20_000; good.turnTickAt = Date.now();
    (room as unknown as { armTicks(): void }).armTicks();
    // A hole in the state, where every rule trips over it.
    room.state = { ...good, players: undefined as never };
    expect(() => vi.advanceTimersByTime(5000)).not.toThrow();
    const said = log.mock.calls.map((c) => String(c[0]));
    expect(said.some((l) => /TEST.*bot/.test(l))).toBe(true);
    expect(said.some((l) => /TEST.*clock/.test(l))).toBe(true);
    expect(said.length).toBeLessThan(5); // the same failure four times a second is said once
    // Put right, the same timers pick the game up again.
    room.state = good;
    const before = good.turnTickAt;
    vi.advanceTimersByTime(1500);
    expect(room.state!.turnTickAt).toBeGreaterThan(before);
    room.stopTimers();
  });
  it("somebody who drops just before the game ends does not keep their chair for ever", () => {
    const { room } = table();
    room.disconnect("Ben");
    // Ann's next build wins it, inside Ben's grace.
    room.state!.winPoints = 3;
    room.state!.players[0].cards = [1, 2, 3].map((id) => ({ id, key: "vp" as const, flavor: null, boughtTurn: -1 }));
    room.state!.vOwner[0] = 0;
    room.state!.eOwner[0] = null;
    room.state!.players[0].res = { ...ZERO, wood: 1, brick: 1 };
    const eid = [0, 1, 2, 3, 4, 5].find((e) => applyAction(room.state!, { type: "placeRoad", seat: 0, eid: e }, Date.now()).ok)!;
    room.act("Ann", { type: "placeRoad", seat: 0, eid });
    expect(room.state!.phase).toBe("over");
    room.restart();
    expect(room.seats[1].uid).toBe("Ben"); // still within the grace
    vi.advanceTimersByTime(1100);
    expect(room.seats[1]).toEqual({ uid: null, name: null, bot: false });
    room.stopTimers();
  });
  it("closing the room for good does stop the grace clocks", () => {
    const { room } = table();
    room.disconnect("Ben");
    room.stopTimers();
    vi.advanceTimersByTime(5000);
    expect(room.seats[1].away).toBeFalsy();
  });
});

describe("sitting down mid-game", () => {
  it("sends the player the table as their new seat sees it", () => {
    const { room } = table();
    const cal = client("Cal");
    room.join(cal);
    expect(room.seatOf("Cal")).toBeNull(); // both chairs are held: Cal watches
    room.stand("Ben");
    room.state!.players[1].cards = [{ id: 7, key: "defuse", flavor: null, boughtTurn: -1 }];
    cal.got.length = 0;
    room.sit("Cal", 1);
    const got = states(cal);
    expect(got.length).toBe(1);
    expect(got[0]).toMatchObject({ seat: 1, state: { players: [{}, { name: "Cal", cards: [{ key: "defuse" }] }] } });
    room.stopTimers();
  });
});

describe("a new game at the same table", () => {
  const rooms = (c: Inbox) => c.got.filter((m) => m.t === "room").map((m) => m.room);
  /** Ann (host) and Ben with a bot between them, a clock running, mid-game. */
  function playing() {
    const ann = client("Ann"), ben = client("Ben");
    const room = Room.create("TEST", ann, 3, { ...config, turnSeconds: 30 }, 1000, 1000);
    room.setBot(1, true);
    room.join(ben);
    const results: unknown[] = [];
    room.onResult = (r) => results.push(r);
    room.start(1);
    const s = room.state!;
    s.phase = "main"; s.select = null; s.cur = 0; s.turnCounter = 5; s.setupIdx = 99;
    s.turnTimerUntil = Date.now() + 30_000; s.turnTickAt = Date.now();
    (room as unknown as { armTicks(): void }).armTicks();
    ann.got.length = 0; ben.got.length = 0;
    return { room, ann, ben, results };
  }
  it("a game in progress is only given up when that is what was asked for", () => {
    const { room } = playing();
    expect(() => room.restart()).toThrow(/not over/);
    expect(room.state).not.toBeNull();
    room.stopTimers();
  });
  it("goes back to the lobby: same code, same seats, the bot still in, everybody told who ended it, and no line in the record book", () => {
    const { room, ann, ben, results } = playing();
    const uids = room.seats.map((s) => s.uid);
    room.restart("Ann");
    expect(room.state).toBeNull();
    expect(room.code).toBe("TEST");
    expect(room.seats.map((s) => s.uid)).toEqual(uids);
    expect(room.seats[1].bot).toBe(true);
    for (const c of [ann, ben]) expect(rooms(c).at(-1)).toMatchObject({ started: false, over: false, endedBy: "Ann" });
    expect(rooms(ben).at(-1)).toMatchObject({ seat: 2, host: false });
    expect(results).toEqual([]);
  });
  it("stops the old game's bots and clocks, and refuses its moves", () => {
    const { room, ann, ben } = playing();
    room.restart("Ann");
    ann.got.length = 0; ben.got.length = 0;
    vi.advanceTimersByTime(60_000);
    expect(ann.got).toEqual([]);
    expect(ben.got).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
    expect(() => room.act("Ann", { type: "endTurn", seat: 0 })).toThrow(/no game/);
  });
  it("shows every guest a rule as it changes, and the next game is played by it", () => {
    const { room, ben } = playing();
    room.restart("Ann");
    ben.got.length = 0;
    room.setConfig({ mode: "fast" });
    room.setConfig({ winPoints: 8 });
    expect(rooms(ben).map((r) => [r.config.mode, r.config.winPoints, r.config.turnSeconds])).toEqual([["fast", 10, 30], ["fast", 8, 30]]);
    room.start(2);
    expect(room.state).toMatchObject({ mode: "fast", winPoints: 8, turnSeconds: 30, turnCounter: 0 });
    expect(rooms(ben).at(-1)!.endedBy).toBeUndefined();
    room.stopTimers();
  });
  it("a chair whose person had gone goes back to the table; one that only just dropped keeps its grace", () => {
    const { room, ben } = playing();
    room.disconnect("Ben");
    vi.advanceTimersByTime(1100);
    expect(room.seats[2].away).toBe(true);
    room.restart("Ann");
    expect(room.seats[2]).toEqual({ uid: null, name: null, bot: false });
    // Back with the same code, the chair is still there to take.
    room.join({ ...ben, connected: true }, false);
    expect(room.seatOf("Ben")).toBe(2);
    room.setBot(1, true);
    room.start(3);
    room.disconnect("Ben");
    room.restart("Ann");
    expect(room.seats[2].uid).toBe("Ben");
    room.stopTimers();
  });
  it("ending a game that has just been won keeps its line in the book and blames nobody", () => {
    const { room, ann, results } = playing();
    room.state!.winPoints = 3;
    room.state!.players[0].cards = [1, 2, 3].map((id) => ({ id, key: "vp" as const, flavor: null, boughtTurn: -1 }));
    room.state!.vOwner[0] = 0;
    room.state!.players[0].res = { ...ZERO, wood: 1, brick: 1 };
    const eid = room.state!.eOwner.findIndex((_, e) => applyAction(room.state!, { type: "placeRoad", seat: 0, eid: e }, Date.now()).ok);
    room.act("Ann", { type: "placeRoad", seat: 0, eid });
    expect(results.length).toBe(1);
    room.restart("Ann");
    expect(results.length).toBe(1);
    expect(rooms(ann).at(-1)!.endedBy).toBeUndefined();
    room.stopTimers();
  });
});
