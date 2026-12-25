/* ══════════════════════════════════════════════════════════════════════
   EXPLODING CATAN — the browser table
   ══════════════════════════════════════════════════════════════════════
   One state in the store, one render() that rebuilds every region from it.
   Hot-seat or against bots locally; online, the same screens draw the view
   the server sends. This file only wires the pieces together and boots.
   ══════════════════════════════════════════════════════════════════════ */
import { store } from "./state/store";
import { preload } from "./media/art";
import { $, h } from "./ui/dom";
import { showRules } from "./ui/rules";
import { hint, setManualSeat, setNoGameHandler, setRenderer, ui, manualSeat } from "./state/screen";
import { installSeatStrip } from "./ui/seats";
import { installColumn } from "./ui/column";
import { PHONE_MQ, installLayout } from "./app/layout";
import { render } from "./app/render";
import { onEvents } from "./app/events";
import { paintClocks } from "./app/clocks";
import { installKeys } from "./input/input";
import { installDrag } from "./input/drag";
import { installBoardView } from "./input/boardview";
import { installEmoteTray, showEmote } from "./media/emotes";
import { chatSeen, drawChat, endGame, net, resumeOnline, wireOnline } from "./app/online";
import { BOT_PACE, pokeTaunts, scheduleBots, stopBots } from "./app/bots-host";
import { hasSavedGame, openNewGame, resumeLocal } from "./app/game";
import { closeModal, openModal } from "./ui/dialogs";
import { goLocal } from "./app/online";
import { hideLanding, landingShowing, showLanding } from "./ui/landing";
import { connectDialog, roomDialog } from "./net/lobby";
import { installMusic } from "./media/music";
import { installSfx } from "./media/sfx";
import { installPileWheel } from "./ui/table";
import { recordsDialog } from "./ui/records";
import { records } from "./state/records";
import { peopleAt } from "./app/online";
import { MOTION_HINT, MOTION_LABEL, MOTION_TITLE, applyMotion, cycleMotion, motion, tipsOn, toggleTips } from "./state/settings";

setRenderer(render);
// The dev build lets the browser tests reach the socket, to drop it and watch the recovery.
if (import.meta.env.DEV) Object.assign(window, { __net: net });
/** Walk away from the game on this screen, after a word of warning. The
    saved copy goes too, so the front door stops offering it. */
function leaveGame(): void {
  const online = net.online;
  openModal("Leave this game?", [h("p", { style: { margin: 0, color: "var(--dim)" } }, online
    ? "You leave the table; the others can carry on, and your seat is held for a while if you come back with the same code."
    : "The table is cleared and the saved game is gone. The bots and the other seats on this screen go with it.")],
    [{ label: "Stay", fn: closeModal }, { label: "Leave", cls: "warn", fn: () => {
      closeModal();
      if (online) { net.leave(); goLocal(); }
      stopBots();
      store.end();
      try { localStorage.removeItem("exploding-catan:bots"); } catch { /* fine */ }
      landing();
    } }]);
}
/** The front door. With a game waiting, it offers to continue it, or to leave it. */
function landing(): void {
  const live = store.get();
  const saved = !live && hasSavedGame();
  showLanding({
    bots: () => { hideLanding(); openNewGame(!!live, "bots"); },
    passAndPlay: () => { hideLanding(); openNewGame(!!live, "humans"); },
    online: () => { hideLanding(); if (net.connected) roomDialog(net); else connectDialog(net, () => roomDialog(net)); },
    rules: showRules,
    resume: live ? () => hideLanding() : saved ? () => { hideLanding(); resumeLocal(); } : null,
    resumeLabel: live ? "Back to the table" : "Continue last game",
    leave: live || saved ? leaveGame : null,
  });
}
setNoGameHandler(landing);

let lastCur = -1;
store.subscribe((s, events, action) => {
  // A game beginning (or arriving from the server) takes the landing away.
  if (s && action === null && landingShowing()) hideLanding();
  if (s && action === null) homeScreenTip();
  // Only the clocks moved: repaint them in place unless something they gate flipped.
  if (s && action && action.type === "tick" && !events.length && paintClocks(s)) return;
  if (s) onEvents(s, events);
  // A new turn starts with the screen on whoever is playing.
  if (s && s.cur !== lastCur) { lastCur = s.cur; if (manualSeat !== null) setManualSeat(null); }
  if (action && action.type !== "tick") ui.armed = null;
  render();
  // Anything a person did may have handed the bots something to do, or to say.
  if (action && action.type !== "tick") { pokeTaunts(); scheduleBots(BOT_PACE); }
});

$("newBtn").onclick = () => openNewGame(!!store.get());
// On a phone the header has no room for these two; the menu carries them.
$("menuNew").onclick = () => { $("menu").hidden = true; openNewGame(!!store.get()); };
$("menuOnline").onclick = () => { $("menu").hidden = true; $("onlineBtn").click(); };
$("homeBtn").onclick = () => { if (landingShowing()) hideLanding(); else landing(); };
$("rulesBtn").onclick = () => { $("menu").hidden = true; showRules(); };
$("recordsBtn").onclick = () => { $("menu").hidden = true; const s = store.get(); recordsDialog(records(net.online), s ? peopleAt(s) : []); };
$("sideBtn").onclick = () => { const side = $("side"); side.classList.toggle("open"); $("sideBtn").classList.toggle("on", side.classList.contains("open")); };
// The last few log lines at the board's foot (phones) open the whole log.
$("ticker").onclick = () => { if (!$("side").classList.contains("open")) $("sideBtn").click(); };
installSeatStrip($("seats"));

/* A phone inside a browser gives up a good slice of the screen to the
   browser's own bars, and no page can take them away: iPhones have no
   fullscreen for pages at all. Opening the game from the Home Screen does.
   The ⚙ menu says so on such phones, and a toast says it once. */
function inBrowserOnAPhone(): boolean {
  try {
    const standalone = matchMedia("(display-mode: standalone)").matches || matchMedia("(display-mode: fullscreen)").matches || (navigator as { standalone?: boolean }).standalone === true;
    return !standalone && matchMedia(PHONE_MQ).matches && matchMedia("(pointer:coarse)").matches;
  } catch { return false; }
}
const HOME_TIP_KEY = "exploding-catan:home-screen-tip";
function homeScreenTip(): void {
  if (!inBrowserOnAPhone()) return;
  $("homeTip").hidden = false;
  try {
    if (localStorage.getItem(HOME_TIP_KEY)) return;
    localStorage.setItem(HOME_TIP_KEY, "1");
  } catch { return; }
  setTimeout(() => hint("Tip: add this page to your Home Screen to play without the browser's bars (⚙ says how).", false, 7000), 1500);
}
// The drawer (phones) closes on a tap anywhere outside it.
document.addEventListener("pointerdown", (ev) => {
  const side = $("side"), t = ev.target as Node;
  if (side.classList.contains("open") && !side.contains(t) && !$("sideBtn").contains(t) && !$("modal").contains(t)) { side.classList.remove("open"); $("sideBtn").classList.remove("on"); }
});
// The strip at the board's top-left, as in JP's game: the log is its own toggle; the dice
// history, the chat and the emoji tray hang off the strip and only one of them is ever out.
installColumn({ chatOpened: () => { drawChat(); chatSeen(); setTimeout(() => $("chatin").focus(), 0); }, changed: render });
installLayout();
// The settings menu: things set once, out of the way of the things pressed mid-game.
{
  const menu = $("menu"), btn = $("menuBtn");
  btn.onclick = () => {
    menu.hidden = !menu.hidden;
    $("menuLeave").hidden = !store.get();
    $("menuEnd").hidden = !(net.online && net.room?.host && net.room.started && !net.room.over);
  };
  $("menuEnd").onclick = () => { menu.hidden = true; endGame(); };
  $("menuLeave").onclick = () => { menu.hidden = true; leaveGame(); };
  document.addEventListener("pointerdown", (ev) => { if (!menu.hidden && !menu.contains(ev.target as Node) && ev.target !== btn) menu.hidden = true; });
  // Motion (full / calm / off) and Tips, remembered per machine, as in JP's header.
  const fx = $("fxBtn"), tip = $("tipBtn");
  const drawSwitches = () => {
    fx.textContent = MOTION_LABEL[motion()]; fx.title = MOTION_TITLE[motion()]; fx.classList.toggle("off", motion() === "off");
    tip.textContent = tipsOn() ? "Tips: on" : "Tips: off"; tip.title = "Show or hide the one-line advice in the header"; tip.classList.toggle("off", !tipsOn());
  };
  applyMotion();
  drawSwitches();
  fx.onclick = () => { const m = cycleMotion(); drawSwitches(); hint(MOTION_HINT[m], true, 2500); };
  tip.onclick = () => { const on = toggleTips(); drawSwitches(); if (on) hint("Advice is back on."); };
  if (document.fullscreenEnabled) {
    const fs = $("fsBtn");
    fs.hidden = false;
    // The label follows the state, including when it is left by Escape or a swipe rather than the button.
    const label = () => { fs.textContent = document.fullscreenElement ? "⛶ Exit full screen" : "⛶ Fullscreen"; };
    label();
    document.addEventListener("fullscreenchange", label);
    fs.onclick = () => {
      menu.hidden = true;
      if (document.fullscreenElement) { void document.exitFullscreen(); return; }
      // It can be refused after the fact; a button that appears broken is worse than one that explains itself.
      document.documentElement.requestFullscreen().catch(() => hint("This browser would not go full screen from here.", true));
    };
  }
}
installKeys();
installDrag();
installPileWheel(render);
installBoardView();
installMusic();
installSfx();
installEmoteTray((emoji) => { if (net.online) { if (net.seat !== null) net.emote(emoji); } else showEmote(ui.seat, emoji); });
wireOnline();

// The front door, always and at once; a saved game is offered there, never forced.
landing();
// The art follows. The landing and the portraits put theirs up as it lands; a table on the
// screen is drawn again with it, a few times a second at the most.
let artDue = false;
preload(() => {
  if (artDue) return;
  artDue = true;
  setTimeout(() => { artDue = false; if (store.get()) render(); }, 200);
});
// A session left online is picked up behind it: a room that comes back opens its lobby
// over the landing, a game that comes back takes the landing away (the store's subscriber),
// and a server that is asleep or has forgotten us leaves the door as it is.
void resumeOnline();
