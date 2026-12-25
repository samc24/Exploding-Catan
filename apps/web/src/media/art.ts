/* Optional art. Anything missing falls back to drawing; nothing waits on a load. */
import type { CardKey, Res, Terrain } from "@exploding-catan/engine";
import { AVATAR_IDS } from "@exploding-catan/protocol";

const BASE = "./art/";
export const hexArt = (t: Terrain) => `${BASE}hex-${t}.webp`;
export const resArt = (r: Res) => `${BASE}res-${r}.webp`;
export const resBack = `${BASE}res-back.webp`;
export const cardBack = `${BASE}card-back.webp`;
export function cardArt(key: CardKey, flavor: string | null): string {
  if (key === "knight" && flavor) {
    const f = flavor.toLowerCase().replace(" cat", "").trim();
    return `${BASE}card-knight-${f}.webp`;
  }
  return `${BASE}card-${key}.webp`;
}
export const avatarArt = (n: number) => `${BASE}profile/${n}.webp`;

/* Which files actually exist, learned once by probing; used to decide whether
   to draw a texture or a flat colour so nothing flashes a broken image. */
const known = new Map<string, boolean>();
const probes = new Map<string, Promise<boolean>>();
/** Resolves once the picture is here (true) or is known to be missing (false). */
export function probe(url: string): Promise<boolean> {
  let p = probes.get(url);
  if (!p) {
    p = new Promise((res) => {
      const img = new Image();
      img.onload = () => { known.set(url, true); res(true); };
      img.onerror = () => { known.set(url, false); res(false); };
      img.src = url;
    });
    probes.set(url, p);
  }
  return p;
}
export function has(url: string): boolean { return known.get(url) === true; }
/** Give an element its picture: now if it is here, else the moment it is. Until then, or for good
    if there is none, the element keeps `fallback`. */
export function paintArt(el: HTMLElement, url: string, fallback = ""): HTMLElement {
  const paint = () => { el.style.backgroundImage = `url(${url})`; };
  if (has(url)) { paint(); return el; }
  const word = document.createTextNode(fallback);
  el.append(word);
  void probe(url).then((ok) => { if (ok) { word.remove(); paint(); } });
  return el;
}
/** Ask for all of it, and say so each time a picture arrives. */
export function preload(arrived: () => void): void {
  const terrains: Terrain[] = ["wood", "brick", "sheep", "wheat", "ore", "desert"];
  const keys: CardKey[] = ["implode", "vp", "skip", "nope", "explode", "defuse", "alter", "attack", "favor", "reverse", "knight"];
  const urls = [
    ...terrains.map(hexArt),
    ...(["wood", "brick", "sheep", "wheat", "ore"] as Res[]).map(resArt),
    ...keys.map((k) => cardArt(k, null)),
    ...["beard", "watermelon", "potato", "rainbow", "taco"].map((f) => `${BASE}card-knight-${f}.webp`),
    cardBack, resBack,
    ...AVATAR_IDS.map((id) => avatarArt(Number(id))),
  ];
  for (const url of urls) void probe(url).then((ok) => { if (ok) arrived(); });
}
