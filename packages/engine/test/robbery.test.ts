/* Noping a robbery: the robber goes back and the same card returns to the same
   hand, whichever way the robbery came about and whatever has happened since. */
import { describe, expect, it } from "vitest";
import {
  RES, answersFor, applyAction, canPlaceRoad, geometry, viewFor, type CardKey, type GameState, type JournalEntry, type Res,
} from "../src";
import { T0, bundle, card, dealTo, must, noKittens, refused, setRes, tickThrough, toMain } from "./helpers";

const nxt = (s: GameState, k = 1) => (s.cur + k) % s.players.length;
const last = (s: GameState) => s.journal[s.journal.length - 1];
const robbery = (s: GameState): JournalEntry => [...s.journal].reverse().find((e) => e.payload?.robber)!;
const jids = (s: GameState, key: "nope" | "defuse", seat: number, now = T0) => answersFor(s, key, seat, now).flatMap((a) => ("jid" in a ? [a.jid] : []));

/** Every card of every resource is in a hand or in the bank. */
function conserved(s: GameState): void {
  for (const r of RES) expect(s.players.reduce((t, p) => t + p.res[r], 0) + s.bank[r], r).toBe(19);
}
function deal(s: GameState, ...cards: [number, CardKey][]): GameState {
  for (const [seat, key] of cards) s = dealTo(s, seat, key);
  return s;
}

/** `me` to play with bare hands all round, and two empty hexes: the victim (and
    a witness, when asked) on one, `me` on the other. */
function scene(witness = false) {
  let s = noKittens(toMain(3));
  const geo = geometry(s.board);
  const me = s.cur, victim = nxt(s, 2), third = nxt(s, 3);
  const bare = geo.hexes.filter((h) => h.id !== s.robber && s.terrain[h.id] !== "desert" && h.verts.every((v) => s.vOwner[v] === null));
  const hex = bare[0].id, mine = bare.find((h) => h.id !== hex && !h.verts.some((v) => geo.hexes[hex].verts.includes(v)))!.id;
  s = structuredClone(s);
  const plant = (pid: number, hid: number, corner: number) => { const v = geo.hexes[hid].verts[corner]; s.vOwner[v] = pid; s.vType[v] = "settlement"; };
  plant(victim, hex, 0);
  if (witness) plant(third, hex, 3);
  plant(me, mine, 0);
  // Nothing on the record yet: whatever comes next is where this turn began.
  s.journal = [];
  for (const p of s.players) s = setRes(s, p.id, {});
  s = setRes(s, victim, { ore: 1, wheat: 1, sheep: 1 });
  return { s, geo, me, victim, third, hex, mine, from: s.robber };
}
const knightTo = (s: GameState, seat: number, hid: number): GameState =>
  must(must(s, { type: "playCard", seat, cardId: card(s, seat, "knight").id }), { type: "pickHex", seat, hid });
/** Roll sevens until one lands with nobody to cut, then move the robber. */
function sevenTo(s: GameState, seat: number, hid: number): GameState {
  s = structuredClone(s); s.phase = "roll"; s.rolled = null;
  for (let k = 0; k < 600; k++) {
    const r = applyAction({ ...s, rng: k }, { type: "roll", seat }, T0);
    if (r.ok && r.state.rolled![0] + r.state.rolled![1] === 7) return must(r.state, { type: "pickHex", seat, hid });
  }
  throw new Error("no seven");
}

describe("Noping a robbery in the hand-over window", () => {
  it.each(["seven", "knight"] as const)("after a %s: the robber goes back, and the same card to the same hand", (how) => {
    const t = scene();
    let s = deal(t.s, [t.victim, "nope"], [t.me, "knight"]);
    const before = structuredClone(s.players.map((p) => p.res));
    s = how === "seven" ? sevenTo(s, t.me, t.hex) : knightTo(s, t.me, t.hex);
    const e = robbery(s);
    expect(s.robber).toBe(t.hex);
    expect(s.players[t.me].res[e.stolen as Res]).toBe(1);
    s = must(s, { type: "endTurn", seat: t.me });
    const next = s.cur;
    expect(jids(s, "nope", t.victim)).toContain(e.id);
    s = must(s, { type: "nope", seat: t.victim, jid: e.id });
    expect(s.robber).toBe(t.from);
    expect(s.players.map((p) => p.res)).toEqual(before);
    expect(s.players[t.victim].cards).toEqual([]); // the Nope is spent
    expect(s.cur).toBe(next); // the turn has already moved on, and stays there
    expect(s.phase).toBe("roll");
    expect(s.select).toBeNull();
    conserved(s);
  });
  it("a Knight whose robbery is Noped is spent and does not count; Largest Army goes with it", () => {
    const t = scene();
    let s = deal(t.s, [t.me, "knight"], [t.victim, "nope"]);
    s.players[t.me].knights = 2;
    s = knightTo(s, t.me, t.hex);
    expect(s.largestArmy.owner).toBe(t.me);
    const e = robbery(s);
    s = must(s, { type: "endTurn", seat: t.me });
    expect(answersFor(s, "nope", t.victim, T0).find((a) => "jid" in a && a.jid === e.id)!.effect).toMatch(/does not count/);
    s = must(s, { type: "nope", seat: t.victim, jid: e.id });
    expect(s.players[t.me].knights).toBe(2);
    expect(s.largestArmy.owner).toBeNull();
    expect(s.players[t.me].cards).toEqual([]);
    expect(s.discard.filter((c) => c.key === "knight").length).toBe(1);
  });
  it("a card the thief has since spent still comes back, and what it paid for goes", () => {
    const t = scene();
    let s = setRes(deal(t.s, [t.me, "knight"], [t.victim, "nope"]), t.victim, { wood: 1 });
    s = setRes(s, t.me, { brick: 1 });
    s = knightTo(s, t.me, t.hex);
    const e = robbery(s);
    const eid = t.geo.edges.find((x) => canPlaceRoad(s, t.geo, x.id, t.me, null))!.id;
    s = must(s, { type: "placeRoad", seat: t.me, eid });
    expect(s.players[t.me].res).toEqual(bundle({}));
    s = must(s, { type: "endTurn", seat: t.me });
    s = must(s, { type: "nope", seat: t.victim, jid: e.id });
    expect(s.players[t.victim].res).toEqual(bundle({ wood: 1 }));
    expect(s.players[t.me].res).toEqual(bundle({ brick: 1 }));
    expect(s.eOwner[eid]).toBeNull();
    conserved(s);
  });
  it("a card the thief has since lost to somebody else comes back too", () => {
    const t = scene();
    let s = deal(t.s, [t.me, "knight"], [t.victim, "nope"], [t.third, "explode"]);
    const before = structuredClone(s.players.map((p) => p.res));
    s = knightTo(s, t.me, t.hex);
    const e = robbery(s);
    s = must(s, { type: "playCard", seat: t.third, cardId: card(s, t.third, "explode").id });
    s = must(s, { type: "pickSeat", seat: t.third, target: t.me });
    expect(s.players[t.me].res).toEqual(bundle({}));
    s = must(s, { type: "endTurn", seat: t.me });
    s = must(s, { type: "nope", seat: t.victim, jid: e.id });
    expect(s.players.map((p) => p.res)).toEqual(before);
    conserved(s);
  });
  it("leaves the finished turn's record, dice, bonus turn and used-up skips behind it", () => {
    const t = scene(true);
    let s = deal(t.s, [t.me, "knight"], [t.victim, "nope"], [t.third, "nope"]);
    const skipped = nxt(s);
    s.players[skipped].skipTokens = 1;
    s = setRes(s, t.me, { wood: 1, brick: 1 });
    const eid = t.geo.edges.find((x) => canPlaceRoad(s, t.geo, x.id, t.me, null))!.id;
    s = must(s, { type: "placeRoad", seat: t.me, eid });
    s = knightTo(s, t.me, t.hex);
    const e = robbery(s);
    s = must(s, { type: "endTurn", seat: t.me });
    expect(s.cur).toBe(t.victim); // the seat between was skipped
    s = must(s, { type: "nope", seat: t.third, jid: e.id });
    expect(s.players[skipped].skipTokens).toBe(0);
    expect(s.rolled).toBeNull();
    expect(s.turnRec.edges).toEqual([]);
    expect(s.eOwner[eid]).toBe(t.me); // built before the robbery: it stands
  });
  it("stays undone when the next turn is Noped as well", () => {
    const t = scene();
    let s = deal(t.s, [t.me, "knight"], [t.victim, "nope"], [t.third, "nope"]);
    const before = structuredClone(s.players.map((p) => p.res));
    s = knightTo(s, t.me, t.hex);
    s = must(s, { type: "endTurn", seat: t.me });
    s = must(s, { type: "nope", seat: t.victim, jid: robbery(s).id });
    s = must(s, { type: "nopeTurn", seat: t.third });
    expect(s.robber).toBe(t.from);
    expect(s.players.map((p) => p.res)).toEqual(before);
    conserved(s);
  });
  it("a Nope on that Nope puts the robbery back: robber, card and Knight", () => {
    const t = scene();
    let s = deal(t.s, [t.me, "knight"], [t.me, "nope"], [t.victim, "nope"]);
    s = knightTo(s, t.me, t.hex);
    const hands = structuredClone(s.players.map((p) => p.res));
    s = must(s, { type: "endTurn", seat: t.me });
    const next = s.cur;
    s = must(s, { type: "nope", seat: t.victim, jid: robbery(s).id });
    s = must(s, { type: "nope", seat: t.me, jid: last(s).id });
    expect(s.robber).toBe(t.hex);
    expect(s.players.map((p) => p.res)).toEqual(hands);
    expect(s.players[t.me].knights).toBe(1);
    expect(s.cur).toBe(next);
    expect(s.discard.filter((c) => c.key === "nope").length).toBe(2);
    conserved(s);
  });
});

describe("Noping the turn the robbery was in", () => {
  it.each(["seven", "knight"] as const)("after a %s: robber and card go back, and the Knight is lost with the turn", (how) => {
    const t = scene();
    let s = deal(t.s, [t.victim, "nope"], [t.me, "knight"]);
    const theirs = structuredClone(s.players[t.victim].res);
    s = how === "seven" ? sevenTo(s, t.me, t.hex) : knightTo(s, t.me, t.hex);
    s = must(s, { type: "nopeTurn", seat: t.victim });
    expect(s.robber).toBe(t.from);
    expect(s.players[t.victim].res).toEqual(theirs);
    expect(s.players[t.me].res).toEqual(bundle({}));
    expect(s.players[t.me].knights).toBe(0);
    conserved(s);
  });
});

describe("a Defused robbery", () => {
  /** `me` robs the victim, who Defuses it and robs `me` back. */
  function reflected(...extra: [number, CardKey][]) {
    const t = scene(true);
    let s = deal(t.s, [t.me, "knight"], [t.victim, "defuse"], ...extra.map(([k, key]) => [k === 0 ? t.me : k === 1 ? t.victim : t.third, key] as [number, CardKey]));
    s = setRes(s, t.me, { brick: 1 });
    s = knightTo(s, t.me, t.hex);
    const first = robbery(s);
    s = must(s, { type: "defuse", seat: t.victim, jid: first.id });
    return { ...t, s, first };
  }
  it("the reflected robbery can be Noped by whoever it hit: their card returns and the turn goes on", () => {
    const t = reflected([0, "nope"]);
    let s = must(t.s, { type: "pickHex", seat: t.victim, hid: t.mine });
    expect(s.players[t.victim].res.brick).toBe(1);
    s = must(s, { type: "nope", seat: t.me, jid: robbery(s).id });
    expect(s.robber).toBe(t.from);
    expect(s.players[t.me].res).toEqual(bundle({ brick: 1 }));
    expect(s.players[t.victim].res).toEqual(bundle({ ore: 1, wheat: 1, sheep: 1 }));
    expect(s.players[t.victim].cards).toEqual([]); // the Defuse stays spent
    expect(s.players[t.me].knights).toBe(1); // it was Defused, not Noped
    expect(s.cur).toBe(t.me);
    expect(s.select).toBeNull();
    expect(applyAction(s, { type: "endTurn", seat: t.me }, T0).ok).toBe(true);
    conserved(s);
  });
  it("a Nope on that Nope restores the reflected robbery", () => {
    const t = reflected([0, "nope"], [2, "nope"]);
    let s = must(t.s, { type: "pickHex", seat: t.victim, hid: t.mine });
    s = must(s, { type: "nope", seat: t.me, jid: robbery(s).id });
    s = must(s, { type: "nope", seat: t.third, jid: last(s).id });
    expect(s.robber).toBe(t.mine);
    expect(s.players[t.victim].res.brick).toBe(1);
    expect(s.players[t.me].res).toEqual(bundle({}));
    conserved(s);
  });
  it("the first robbery is already undone, so there is nothing left of it to Nope", () => {
    const t = reflected([2, "nope"]);
    let s = must(t.s, { type: "pickHex", seat: t.victim, hid: t.mine });
    s = must(s, { type: "endTurn", seat: t.me });
    expect(jids(s, "nope", t.third)).not.toContain(t.first.id);
    expect(refused(s, { type: "nope", seat: t.third, jid: t.first.id })).toMatch(/no longer be answered/);
  });
  it("Noping the Defuse puts the robbery back, and Noping that Nope gives the defuser their robber move again", () => {
    const t = reflected([2, "nope"], [1, "nope"]);
    let s = must(t.s, { type: "nope", seat: t.third, jid: last(t.s).id });
    expect(s.robber).toBe(t.hex);
    expect(s.select).toBeNull();
    expect(robbery(s).answered).toBeFalsy();
    s = must(s, { type: "nope", seat: t.victim, jid: last(s).id });
    expect(s.robber).toBe(t.from);
    expect(robbery(s).answered).toBe(true);
    expect(s.select).toMatchObject({ kind: "robber", actor: t.victim, noDefuse: true });
    s = must(s, { type: "pickHex", seat: t.victim, hid: t.mine });
    expect(s.players[t.victim].res.brick).toBe(1);
    conserved(s);
  });
});

describe("around a Noped robbery", () => {
  it("a Nope on a turn with the robber still in hand, Noped, gives the robber move back", () => {
    const t = scene();
    let s = deal(t.s, [t.me, "knight"], [t.me, "nope"], [t.victim, "nope"]);
    s = must(s, { type: "playCard", seat: t.me, cardId: card(s, t.me, "knight").id });
    s = must(s, { type: "nopeTurn", seat: t.victim });
    s = must(s, { type: "nope", seat: t.me, jid: last(s).id });
    expect(s.cur).toBe(t.me);
    expect(s.select).toMatchObject({ kind: "robber", actor: t.me, knight: true });
  });
  it("a forced Nope spent on the robbery instead of the turn does not leave the table waiting for ever", () => {
    const t = scene(true);
    let s = deal(t.s, [t.me, "knight"], [t.victim, "defuse"], [t.third, "nope"]);
    const theirs = t.geo.hexes.find((h) => h.id !== s.robber && h.verts.some((v) => s.vOwner[v] === t.third) && h.id !== t.hex)!.id;
    s = knightTo(s, t.me, t.hex);
    s = must(s, { type: "defuse", seat: t.victim, jid: robbery(s).id });
    s = must(s, { type: "pickHex", seat: t.victim, hid: theirs });
    if (s.select?.kind === "victim") s = must(s, { type: "pickVictim", seat: t.victim, target: s.select.candidates[0] });
    const e = robbery(s);
    // `me` builds the winning road's worth of points: here, simply one road with the target already in reach.
    s = setRes(s, t.me, { wood: 1, brick: 1 });
    s.players[t.me].settlements = 1; s.players[t.me].cards = [{ id: 9001, key: "vp", flavor: null, boughtTurn: -1 }]; s.winPoints = 3;
    s.players[t.me].cities = 1; s.players[t.me].settlements = 0;
    const eid = t.geo.edges.find((x) => canPlaceRoad(s, t.geo, x.id, t.me, null))!.id;
    s = must(s, { type: "placeRoad", seat: t.me, eid });
    expect(s.forcedNope).toEqual({ pid: t.third, winner: t.me });
    s = must(s, { type: "nope", seat: t.third, jid: e.id });
    expect(s.forcedNope).toBeNull();
    s = tickThrough(s, T0, T0 + 500);
    // The rewind took back the road but not the points: with no Nope left at the table, they win.
    expect(s.phase === "over" || applyAction(s, { type: "endTurn", seat: s.cur }, T0).ok).toBe(true);
  });
  it("the stolen card and the board before it never travel to another seat", () => {
    const t = scene();
    const s = knightTo(deal(t.s, [t.me, "knight"]), t.me, t.hex);
    const e = robbery(viewFor(s, t.victim));
    expect(e.snap).toEqual({ redacted: true });
    expect("stolen" in e || "fromHex" in e).toBe(false);
  });
});
