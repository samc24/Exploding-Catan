/* The painted portraits, and a picker for them. */
import { AVATAR_IDS, freeAvatar } from "@exploding-catan/protocol";
export { freeAvatar };
import { h } from "./dom";
import { avatarArt, paintArt, probe } from "../media/art";
import { closeModal, openModal } from "./dialogs";

/** A round portrait with the player's colour ring; an initial when the art is missing. */
export function portrait(avatar: string | null | undefined, color: string, name: string, size = 40): HTMLElement {
  const style: Record<string, string> = { width: size + "px", height: size + "px", "--c": color, fontSize: Math.round(size * 0.45) + "px" };
  const el = h("div", { class: "portrait", style }), initial = (name[0] ?? "?").toUpperCase();
  if (avatar && AVATAR_IDS.includes(String(avatar))) return paintArt(el, avatarArt(Number(avatar)), initial);
  el.textContent = initial;
  return el;
}
/** A grid of every portrait, and None (your initial on the seat colour); `onPick` gets the chosen id. */
export function avatarGrid(current: string | null, onPick: (avatar: string) => void): HTMLElement {
  const grid = h("div", { class: "avgrid" });
  grid.append(h("button", { class: "av none" + (!current ? " on" : ""), title: "No picture: your initial on your colour", onclick: () => onPick("") }, "None"));
  for (const id of AVATAR_IDS) {
    const n = Number(id);
    const face = h("button", { class: "av" + (current === id ? " on" : ""), title: `Portrait ${id}`, onclick: () => onPick(id) });
    grid.append(paintArt(face, avatarArt(n)));
    void probe(avatarArt(n)).then((ok) => { if (!ok) face.remove(); }); // only portraits that are really there
  }
  return grid;
}
/** Your picture, mid-game: the same grid in a dialog. */
export function avatarDialog(current: string | null, onPick: (avatar: string) => void): void {
  openModal("Your picture", avatarGrid(current, (a) => { closeModal(); onPick(a); }), [{ label: "Keep it", fn: closeModal }]);
}

