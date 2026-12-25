/* ══════════════════════════════════════════════════════════════════════
   BUILD — what this seat can build right now, and which kind is picked
   ══════════════════════════════════════════════════════════════════════
   The board only ever shows spots of ONE kind. A road runs right up to the
   settlement it starts from, so with roads and cities lit together the road
   lay over the middle of the city's spot, and two clicks on the city built
   a road. With one kind possible it is lit by itself; with more, the row in
   the bottom bar asks which.
   ══════════════════════════════════════════════════════════════════════ */
import {
  COST, RES_NAME, affordable, canPlaceCity, canPlaceRoad, canPlaceSettlement, geometry, owesAnswer,
  type BuildKind, type GameState, type Res,
} from "@exploding-catan/engine";
import { h, svg } from "./dom";
import { Tap, tap } from "./tap";

const KINDS: readonly BuildKind[] = ["road", "settlement", "city"];
export const BUILD_NAME: Record<BuildKind, string> = { road: "Road", settlement: "Settlement", city: "City" };
const costText = (kind: BuildKind) => (Object.entries(COST[kind]) as [Res, number][]).map(([r, n]) => `${n} ${RES_NAME[r]}`).join(", ");

/** Where each kind could go for this seat: paid for, in stock and legal. All empty outside its own free main phase. */
export function buildSpots(s: GameState, seat: number): Record<BuildKind, number[]> {
  const out: Record<BuildKind, number[]> = { road: [], settlement: [], city: [] };
  if (s.cur !== seat || s.phase !== "main" || owesAnswer(s) || s.select) return out;
  const geo = geometry(s.board), p = s.players[seat];
  if (affordable(p, "road")) out.road = geo.edges.filter((e) => canPlaceRoad(s, geo, e.id, seat, null)).map((e) => e.id);
  if (affordable(p, "settlement")) out.settlement = geo.vertices.filter((v) => canPlaceSettlement(s, geo, v.id, seat, false)).map((v) => v.id);
  if (affordable(p, "city")) out.city = geo.vertices.filter((v) => canPlaceCity(s, v.id, seat)).map((v) => v.id);
  return out;
}
/** The kinds with somewhere to go. */
export function buildKinds(spots: Record<BuildKind, number[]>): BuildKind[] { return KINDS.filter((k) => spots[k].length > 0); }
/** The kind the board is lit for: the picked one, or the only one there is. */
export function buildKind(spots: Record<BuildKind, number[]>, picked: BuildKind | null): BuildKind | null {
  const can = buildKinds(spots);
  return picked && can.includes(picked) ? picked : can.length === 1 ? can[0] : null;
}
/** Is what the first click armed still on offer? The table can move under it: a turn ends, a robber is
    called off, a card is spent. Left armed, the next single click there would go straight through. */
export function armedStands(s: GameState, seat: number, picked: BuildKind | null, armed: { kind: string; id: number }): boolean {
  const sel = s.select;
  if (armed.kind === "free") return s.phase.startsWith("setup");
  if (armed.kind === "robber") return sel?.kind === "robber" && sel.actor === seat;
  if (armed.kind === "alterb") return sel?.kind === "alter" && sel.actor === seat;
  const spots = buildSpots(s, seat), kind = buildKind(spots, picked);
  return kind === armed.kind && spots[kind].includes(armed.id);
}

export interface BuildCallbacks {
  pick(kind: BuildKind): void;
  confirm(): void;
  cancel(): void;
}
/** The piece itself, in its owner's colour, as the board draws it. */
function piece(kind: BuildKind, colour: string): SVGSVGElement {
  const d = kind === "city" ? "M1,18 v-10 l6,-6 l6,6 v-8 l5,-5 l5,5 v18 z" : "M4,18 v-8 l8,-8 l8,8 v8 z";
  return svg("svg", { class: "bpiece", viewBox: kind === "city" ? "0 -6 24 25" : "0 0 24 20", "aria-hidden": "true" },
    kind === "road" ? svg("line", { x1: 4, y1: 17, x2: 20, y2: 3, style: { stroke: colour }, "stroke-width": 6, "stroke-linecap": "round" })
      : svg("path", { d, class: "piece", style: { fill: colour } }));
}
/** The row above the turn's buttons: which kind to build or, once a spot is armed, exactly what is
    about to be built and what it costs. Null when nothing can be built. */
export function buildRow(s: GameState, seat: number, picked: BuildKind | null, armed: { kind: string; id: number } | null, cb: BuildCallbacks): HTMLElement | null {
  const spots = buildSpots(s, seat), can = buildKinds(spots), kind = buildKind(spots, picked);
  if (!can.length) return null;
  const colour = s.players[seat].color;
  if (kind && armed && armed.kind === kind)
    return h("div", { class: "buildrow arm" },
      piece(kind, colour),
      h("span", { class: "what" }, h("b", null, `Build a ${kind}?`), h("small", null, `Costs ${costText(kind)}`)),
      h("button", { class: "sm", onclick: cb.cancel }, "Cancel"),
      h("button", { class: "sm primary", title: `${Tap} here, or ${tap} the spot again`, onclick: cb.confirm }, `Build ${kind}`));
  return h("div", { class: "buildrow" }, can.map((k) => h("button", {
    class: "sm" + (k === kind ? " on" : ""), "aria-pressed": String(k === kind), dataset: { build: k },
    title: `${BUILD_NAME[k]}: ${costText(k)}`, onclick: () => cb.pick(k),
  }, piece(k, colour), BUILD_NAME[k])));
}
