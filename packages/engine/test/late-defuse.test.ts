/* Defusing a card in the hand-over window puts the board back, not the turn:
   the next player must not inherit what the finished turn had done. */
import { describe, expect, it } from "vitest";
import { RES, canPlaceRoad, geometry, type GameState } from "../src";
import { bundle, card, dealTo, must, noKittens, setRes, toMain } from "./helpers";

/** `me` builds a road, plays a Favor on `foe` and ends the turn; `foe` Defuses it late and is owed instead. */
function lateDefuse() {
  let s = noKittens(toMain(3));
  const geo = geometry(s.board), n = s.players.length;
  const me = s.cur, next = (me + s.dir + n) % n, foe = (next + s.dir + n) % n, other = (foe + s.dir + n) % n;
  s = dealTo(dealTo(dealTo(s, me, "favor"), foe, "defuse"), foe, "nope");
  s = dealTo(s, other, "nope");
  for (const p of s.players) s = setRes(s, p.id, { sheep: 3 });
  s = setRes(s, me, { wood: 1, brick: 1, ore: 3 });
  const eid = geo.edges.find((e) => canPlaceRoad(s, geo, e.id, me, null))!.id;
  s = must(s, { type: "placeRoad", seat: me, eid });
  s = must(s, { type: "playCard", seat: me, cardId: card(s, me, "favor").id });
  s = must(s, { type: "pickSeat", seat: me, target: foe });
  s = must(s, { type: "favorDemand", seat: me, want: bundle({ sheep: 3 }) });
  const jid = s.journal.find((e) => e.card?.key === "favor")!.id;
  s = must(s, { type: "endTurn", seat: me });
  expect(s.cur).toBe(next);
  s = must(s, { type: "defuse", seat: foe, jid });
  return { s, geo, me, next, foe, other, eid };
}
const total = (s: GameState) => RES.map((r) => s.players.reduce((t, p) => t + p.res[r], 0) + s.bank[r]);
const roads = (s: GameState) => s.players.map((p) => p.roads);

describe("a Defuse in the hand-over window", () => {
  it("leaves the next player a clean turn, waiting to roll", () => {
    const t = lateDefuse();
    expect(t.s.turnRec).toMatchObject({ edges: [], verts: [], drawn: [], knights: 0, gained: bundle({}) });
    expect(t.s.rolled).toBeNull();
    expect(t.s.phase).toBe("roll");
    expect(t.s.cur).toBe(t.next);
  });
  it("a turn-Nope on the next player costs them nothing, and leaves the finished turn and the Defuse standing", () => {
    const t = lateDefuse();
    let s = must(t.s, { type: "favorDemand", seat: t.foe, want: bundle({ ore: 3 }) });
    const held = structuredClone(s.players.map((p) => p.res)), built = roads(s), sum = total(s);
    s = must(s, { type: "nopeTurn", seat: t.other });
    expect(s.eOwner[t.eid]).toBe(t.me);
    expect(roads(s)).toEqual(built);
    expect(s.players.map((p) => p.res)).toEqual(held);
    expect(total(s)).toEqual(sum);
    expect(s.cur).toBe(t.foe);
  });
  it("still holds after the Defuse is itself Noped", () => {
    const t = lateDefuse();
    let s = must(t.s, { type: "favorDemand", seat: t.foe, want: bundle({ ore: 3 }) });
    const jid = s.journal.find((e) => e.show === "defuse")!.id;
    s = must(s, { type: "nope", seat: t.other, jid });
    expect(s.cur).toBe(t.next);
    expect(s.turnRec.edges).toEqual([]);
    expect(s.eOwner[t.eid]).toBe(t.me);
  });
});
