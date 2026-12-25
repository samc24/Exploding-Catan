/* Starting a local game. */
import type { GameConfig } from "@exploding-catan/engine";
import { store } from "../state/store";
import { setBots, scheduleBots } from "./bots-host";
import { goLocal, net, showTable } from "./online";
import { feed } from "../state/screen";
import { resetScreen } from "./reset";
import { newGameDialog, type Preset } from "../ui/newgame";
import { requestRender } from "../state/screen";
import { restoreBots } from "./bots-host";

function startGame(cfg: GameConfig, botSeats: number[], seed?: number): void {
  if (net.online) { net.leave(); goLocal(); }
  resetScreen();
  const theSeed = seed ?? ((Math.random() * 2 ** 32) >>> 0);
  setBots(botSeats, theSeed);
  store.newGame(cfg, theSeed);
  scheduleBots(600);
}
export function openNewGame(canCancel: boolean, preset: Preset = null): void { newGameDialog(startGame, canCancel, preset, net.online); }
/** "New game" on the final standings: the same table again. Online that is the room's own lobby, not a game on this screen. */
export function anotherGame(): void { if (net.online && net.room) showTable(net.room); else openNewGame(true); }
/** Pick the saved local game back up. Returns false when there is none. */
export function resumeLocal(): boolean {
  if (!store.restore()) return false;
  const s = store.get()!;
  restoreBots();
  feed.reset();
  for (const e of s.journal.slice(-30)) feed.add(e.text, e.kind, e.id, e.turn);
  requestRender();
  scheduleBots(800);
  return true;
}
/** Is there a saved local game to continue? */
export function hasSavedGame(): boolean {
  try { return !!localStorage.getItem("exploding-catan:game"); } catch { return false; }
}
