/* ══════════════════════════════════════════════════════════════════════
   ACTIONS AT THE DOOR — what a client sent, as an action the engine takes
   ══════════════════════════════════════════════════════════════════════
   The types say what an action looks like; the wire promises nothing. Every
   field of every action is read here, and what comes out is built from those
   fields alone. Whether the move is ALLOWED is still the engine's business.
   ══════════════════════════════════════════════════════════════════════ */
import { RES, type Bundle, type GameState, type SeatAction } from "@exploding-catan/engine";
import { validAvatar } from "@exploding-catan/protocol";

/** One field, or undefined when it is not what it should be. */
type Read<T> = (v: unknown, s: GameState) => T | undefined;
type Fields<A> = { [K in Exclude<keyof A, "type" | "seat">]: Read<A[K]> };

const count: Read<number> = (v) => (Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : undefined);
/** An index into something the state holds one of each of. */
const within = (size: (s: GameState) => number): Read<number> => (v, s) => { const n = count(v, s); return n !== undefined && n < size(s) ? n : undefined; };
const vertex = within((s) => s.vOwner.length);
const edge = within((s) => s.eOwner.length);
const hex = within((s) => s.terrain.length);
const seat = within((s) => s.players.length);
const flag: Read<boolean> = (v) => (typeof v === "boolean" ? v : undefined);
const bundle: Read<Bundle> = (v, s) => {
  if (!v || typeof v !== "object") return undefined;
  const out: Bundle = { wood: 0, brick: 0, sheep: 0, wheat: 0, ore: 0 };
  for (const r of RES) { const n = count((v as Partial<Bundle>)[r], s); if (n === undefined) return undefined; out[r] = n; }
  return out;
};

/** Every action there is: a new one in the engine does not compile until it is described here. */
const ACTIONS: { [T in SeatAction["type"]]: Fields<Extract<SeatAction, { type: T }>> } = {
  placeSettlement: { vid: vertex },
  placeRoad: { eid: edge },
  placeCity: { vid: vertex },
  roll: {},
  endTurn: {},
  buyCards: { spend: bundle },
  bankTrade: { give: bundle, get: bundle },
  offerTrade: { offer: bundle, want: bundle },
  answerTrade: { accept: flag },
  acceptTrade: { with: seat },
  cancelTrade: {},
  playCard: { cardId: count },
  pickSeat: { target: seat },
  pickHex: { hid: hex },
  pickVictim: { target: seat },
  favorDemand: { want: bundle },
  discard: { bundle },
  nope: { jid: count },
  nopeTurn: {},
  defuse: { jid: count },
  cancelSelect: {},
  reorderHand: { from: count, to: (v, s) => (v === null ? null : count(v, s)) },
  setAvatar: { avatar: (v) => validAvatar(v) ?? undefined },
};

/** The action, with the sender's seat stamped on. Throws when it is not one. */
export function readAction(raw: unknown, seat: number, s: GameState): SeatAction {
  const a = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const type = a.type;
  if (typeof type !== "string" || !Object.hasOwn(ACTIONS, type)) throw new Error("malformed action: unknown type");
  const out: Record<string, unknown> = { type, seat };
  for (const [field, read] of Object.entries(ACTIONS[type as SeatAction["type"]]) as [string, Read<unknown>][]) {
    const v = read(a[field], s);
    if (v === undefined) throw new Error(`malformed action: ${type} needs a proper ${field}`);
    out[field] = v;
  }
  return out as unknown as SeatAction;
}
