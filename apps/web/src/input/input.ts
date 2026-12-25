/* ══════════════════════════════════════════════════════════════════════
   INPUT — what a click on the board, a card or a log line means
   ══════════════════════════════════════════════════════════════════════ */
import { KITTEN, answersFor, type BuildKind, type Card, type GameState, type JournalEntry } from "@exploding-catan/engine";
import { store } from "../state/store";
import { clock } from "../state/clock";
import { act, hint, panelCb, requestRender, ui } from "../state/screen";
import { $, h } from "../ui/dom";
import { closeModal, modalOpen, openModal } from "../ui/dialogs";
import type { BoardCallbacks } from "../ui/board";
import { buildKind, buildKinds, buildSpots, type BuildCallbacks } from "../ui/build";
import { pileShownJid } from "../ui/table";
import { cancelDrag, dragging } from "./drag";
import { closePegs } from "../ui/column";
import { sfx } from "../media/sfx";

/** The board's two-click confirm: arm on the first click, act on the second. */
function armOr(kind: string, id: number, go: () => void): void {
  if (ui.armed && ui.armed.kind === kind && ui.armed.id === id) { ui.armed = null; go(); return; }
  ui.armed = { kind, id };
  sfx("arm");
  requestRender();
}
/** The kind the board is lit for right now. */
const lit = (): BuildKind | null => buildKind(buildSpots(store.get()!, ui.seat), ui.build);
function build(kind: BuildKind, id: number): void {
  const seat = ui.seat;
  act(kind === "road" ? { type: "placeRoad", seat, eid: id } : { type: kind === "city" ? "placeCity" : "placeSettlement", seat, vid: id });
}
/** The build row in the bottom bar. Its button is the second click of the confirm, said in words. */
export const buildCb: BuildCallbacks = {
  pick(kind) { ui.build = ui.build === kind ? null : kind; ui.armed = null; requestRender(); },
  confirm() {
    const a = ui.armed, kind = lit();
    if (!a || a.kind !== kind) return;
    ui.armed = null;
    build(kind, a.id);
  },
  cancel() { ui.armed = null; requestRender(); },
};
export const boardCb: BoardCallbacks = {
  vertex(vid) {
    const s = store.get()!, me = ui.seat;
    if (s.phase.startsWith("setup")) { armOr("free", vid, () => act({ type: "placeSettlement", seat: me, vid })); return; }
    const kind = lit();
    if (kind) armOr(kind, vid, () => build(kind, vid));
  },
  edge(eid) {
    const s = store.get()!, me = ui.seat;
    armOr(s.phase.startsWith("setup") ? "free" : "road", eid, () => act({ type: "placeRoad", seat: me, eid }));
  },
  hex(hid) {
    const s = store.get()!, me = ui.seat;
    const sel = s.select;
    if (sel && sel.kind === "robber" && sel.actor === me) { armOr("robber", hid, () => act({ type: "pickHex", seat: me, hid })); return; }
    if (sel && sel.kind === "alter" && sel.actor === me) {
      // The first token can be un-picked by clicking it again, so only the second needs confirming.
      if (sel.first === null || sel.first === hid) { act({ type: "pickHex", seat: me, hid }); return; }
      armOr("alterb", hid, () => act({ type: "pickHex", seat: me, hid }));
      return;
    }
    if (ui.armed) { ui.armed = null; requestRender(); return; }
    // Straight to the board, as it used to be, with nothing lit: say where the choice is.
    if (!ui.spectator && !lit() && buildKinds(buildSpots(s, me)).length) hint("Pick what to build first: the buttons are at the bottom.");
  },
};

/** A card in the hand was clicked. */
export function onCard(c: Card): void {
  const me = ui.seat;
  if (c.key === "vp") { hint("A Feral Kitten is a point, never a play."); return; }
  if (c.key === "nope" || c.key === "defuse") { offerAnswers(c.key, me); return; }
  act({ type: "playCard", seat: me, cardId: c.id });
}
/** A reaction card: do the one thing it can do, or lay out the choices with
    what each one does, pointing at the line or the seat it means. */
export function offerAnswers(key: "nope" | "defuse", me: number, onlyJid?: number): void {
  const s = store.get()!;
  let answers = answersFor(s, key, me, clock());
  if (onlyJid !== undefined) answers = answers.filter((a) => "jid" in a && a.jid === onlyJid);
  if (!answers.length) { hint(`Nothing your ${KITTEN[key].name} can answer right now.`); return; }
  const unlight = () => { document.querySelectorAll(".hl").forEach((el) => el.classList.remove("hl")); };
  const light = (a: (typeof answers)[number]) => {
    unlight();
    if ("jid" in a) document.querySelector(`#feed .fl[data-jid="${a.jid}"]`)?.classList.add("hl");
    else $("seats").children[a.turn]?.classList.add("hl");
  };
  const go = (a: (typeof answers)[number]) => {
    unlight(); closeModal();
    if ("turn" in a) act({ type: "nopeTurn", seat: me });
    else act({ type: key, seat: me, jid: a.jid });
  };
  // Looking back through the pile is pointing at a card: if the card on show is one of the answers, that is the answer.
  const shown = pileShownJid();
  if (answers.length > 1 && shown !== null) { const hit = answers.find((a) => "jid" in a && a.jid === shown); if (hit) answers = [hit]; }
  // One answer, and not your own roll: no question to ask. (A whole turn is an answer like any other.)
  if (answers.length === 1 && !("jid" in answers[0] && isOwnRoll(s, answers[0].jid, me))) { go(answers[0]); return; }
  const word = key === "defuse" ? "Defuse" : "Nope";
  const rows = answers.map((a) => h("div", {
    class: "answer" + ("turn" in a ? " turn" : ""),
    onclick: () => go(a), onmouseenter: () => light(a), onmouseleave: unlight,
  }, h("b", null, a.label), h("span", null, a.effect)));
  openModal(`What are you ${key === "defuse" ? "Defusing" : "Noping"}?`,
    [h("p", { style: { color: "var(--dim)", margin: "0 0 8px" } }, answers.length > 1
      ? `Your ${word} can answer more than one thing. Newest first; hover one to see it on the table.`
      : `Your ${word} can answer this:`), ...rows],
    [{ label: "Keep the card", fn: () => { unlight(); closeModal(); } }]);
}
function isOwnRoll(s: GameState, jid: number, me: number): boolean {
  const e = s.journal.find((x) => x.id === jid);
  return !!e && e.kind === "roll" && e.actor === me;
}
/** An answerable log line was clicked: offer the card(s) that answer it, with what they do. */
export function onEntry(e: JournalEntry): void {
  const s = store.get()!, me = ui.seat;
  const p = s.players[me];
  const hasNope = p.cards.some((c) => c.key === "nope"), hasDef = p.cards.some((c) => c.key === "defuse");
  const nope = hasNope ? answersFor(s, "nope", me, clock()).filter((a): a is Extract<typeof a, { jid: number }> => "jid" in a && a.jid === e.id) : [];
  const def = hasDef ? answersFor(s, "defuse", me, clock()).filter((a): a is Extract<typeof a, { jid: number }> => "jid" in a && a.jid === e.id) : [];
  if (!nope.length && !def.length) { hint("You hold nothing that answers that line."); return; }
  const rows = [
    ...def.map((a) => h("div", { class: "answer", onclick: () => { closeModal(); act({ type: "defuse", seat: me, jid: e.id }); } }, h("b", null, "🛡 Defuse it"), h("span", null, a.effect))),
    ...nope.map((a) => h("div", { class: "answer", onclick: () => { closeModal(); act({ type: "nope", seat: me, jid: e.id }); } }, h("b", null, "🚫 Nope it"), h("span", null, a.effect))),
  ];
  openModal("Answer this?", [h("p", { style: { margin: "0 0 8px" } }, e.text), ...rows], [{ label: "Leave it", fn: closeModal }]);
}
/** A card was dropped on a log line. */
export function onCardOnEntry(c: Card, jid: number): void {
  if (c.key !== "nope" && c.key !== "defuse") { hint("Only a Nope or a Defuse answers a line."); return; }
  offerAnswers(c.key, ui.seat, jid);
}
/** Escape backs out of whatever is most recent. */
export function installKeys(): void {
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    // Whatever is most recent goes first: a tray or menu, the drawer, a dialog, then the table's own state.
    const tray = $("emojiTray"), menu = $("menu"), side = $("side");
    if (dragging()) { cancelDrag(); return; }
    if (!tray.hidden) { tray.hidden = true; return; }
    if (!menu.hidden) { menu.hidden = true; return; }
    if (!$("chat").hidden || !$("dicepanel").hidden) { closePegs(); requestRender(); return; }
    if (side.classList.contains("open")) { side.classList.remove("open"); $("sideBtn").classList.remove("on"); return; }
    if (modalOpen()) { closeModal(); return; }
    if (ui.armed) { ui.armed = null; requestRender(); return; }
    if (panelCb.composer) { panelCb.composer = null; requestRender(); return; }
    if (ui.build) { ui.build = null; requestRender(); return; }
    const s = store.get();
    if (s && s.select && (s.select.kind === "seat" || (s.select.kind === "alter" && s.select.purpose.kind === "play"))) act({ type: "cancelSelect", seat: ui.seat });
  });
}
