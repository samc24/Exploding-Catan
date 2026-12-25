/* The online lobby: connect, make or join a room, sit, add bots, start. */
import { MODES, PLAYER_COLORS, type Mode, type BoardKey } from "@exploding-catan/engine";
import { NAME_MAX, type RoomConfig, type RoomInfo } from "@exploding-catan/protocol";
import { h } from "../ui/dom";
import { seg } from "../ui/controls";
import { closeModal, modalBox, openModal } from "../ui/dialogs";
import { avatarGrid, portrait } from "../ui/avatars";
import { Net } from "./net";
import { records } from "../state/records";
import { lineupLine } from "../ui/records-lines";

/** Step one: who you are and where the server is. */
export function connectDialog(net: Net, onConnected: () => void): void {
  const nameIn = h("input", { type: "text", maxlength: String(NAME_MAX), placeholder: "Your name", value: Net.savedName() });
  const urlIn = h("input", { type: "text", placeholder: "wss://your-server", value: Net.defaultUrl(), style: { width: "260px" } });
  const status = h("p", { style: { color: "var(--dim)", fontSize: "12px", margin: "6px 0 0" } }, "");
  // With a server built into the page, all anyone types is a name (and then a room code). The
  // address stays a click away for someone running their own.
  const serverRow = h("label", { title: "The game server. Left as it is unless you are running your own." }, "Server ", urlIn);
  const builtIn = !!Net.configuredUrl();
  if (builtIn) serverRow.hidden = true;
  const change = h("p", { style: { color: "var(--dim)", fontSize: "12px", margin: "6px 0 0" } }, "Playing on our server. ",
    h("a", { href: "#", onclick: (ev: Event) => { ev.preventDefault(); serverRow.hidden = false; change.hidden = true; urlIn.focus(); } }, "Use another"));
  if (!builtIn) change.hidden = true;
  // The portrait, chosen here so it is on from the first seat; the lobby can still change it.
  let avatar = Net.savedAvatar();
  const faces = h("div", { class: "pickwrap" }, h("p", { class: "sub", style: { color: "var(--dim)", fontSize: "12px", margin: "8px 0 4px" } }, "Your portrait"));
  const drawFaces = () => { faces.querySelector(".avgrid")?.remove(); faces.append(avatarGrid(avatar, (a) => { avatar = a; net.preferAvatar(a); drawFaces(); })); };
  drawFaces();
  const body = h("div", null,
    h("label", null, "Name ", nameIn),
    faces,
    serverRow,
    change,
    status,
  );
  // A free host sleeps when idle and takes most of a minute to wake. Knock on
  // the door as the dialog opens, and keep knocking, so by the time a name is
  // typed it is up; and Connect itself keeps trying for a while, so nobody has
  // to press it twice.
  let awake = !builtIn, closed = false;
  const WAKE_MS = 90_000;
  if (builtIn) {
    const http = Net.configuredUrl().replace(/^ws/, "http").replace(/\/$/, "") + "/health";
    const t0 = Date.now();
    status.textContent = "Waking the server…";
    const knock = (): void => {
      if (closed || awake) return;
      fetch(http, { cache: "no-store" }).then(() => { awake = true; if (status.textContent?.startsWith("Waking")) status.textContent = Date.now() - t0 > 3000 ? "The server is awake." : ""; })
        .catch(() => {
          if (Date.now() - t0 > WAKE_MS) { status.textContent = "The server is not answering. Press Connect to try anyway."; return; }
          status.textContent = `Waking the server… ${Math.round((Date.now() - t0) / 1000)}s`;
          setTimeout(knock, 3000);
        });
    };
    knock();
  }
  openModal("Play online", body, [
    { label: "Cancel", fn: () => { closed = true; closeModal(); } },
    { label: "Connect", cls: "primary", fn: async () => {
      const name = nameIn.value.trim();
      if (!name) { status.textContent = "A name, so the others know who you are."; return; }
      const url = urlIn.value.trim();
      if (!url) { status.textContent = "No server is configured for this page yet."; return; }
      const t0 = Date.now();
      for (;;) {
        status.textContent = Date.now() - t0 < 2000 ? "Connecting…" : `Waking the server… ${Math.round((Date.now() - t0) / 1000)}s`;
        try { await net.connect(url, name); closed = true; closeModal(); onConnected(); return; }
        catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          // Unreachable means asleep or waking: keep trying for a while. Anything else is an answer.
          if (!/could not reach/.test(msg) || Date.now() - t0 > WAKE_MS || closed) { status.textContent = msg; return; }
          await new Promise((r) => setTimeout(r, 3000));
        }
      }
    } },
  ]);
  nameIn.focus();
}

/** The rules a table is played by, as rows of buttons. `set` is told the one that changed. */
function rulesRows(cfg: RoomConfig, set: (change: Partial<RoomConfig>) => void): HTMLElement[] {
  // A value from outside the usual ones is still shown as what it is.
  const among = (usual: number[], v: number) => (usual.includes(v) ? usual : [...usual, v].sort((a, b) => a - b));
  return [
    h("label", null, "Opening ", seg((Object.keys(MODES) as Mode[]).map((m) => ({ v: m, label: MODES[m].name, title: MODES[m].blurb })), () => cfg.mode, (v) => set({ mode: v }))),
    h("label", null, "Board ", seg(BOARDS, () => cfg.board, (v) => set({ board: v }))),
    h("label", null, "Play to ", seg(among([8, 10, 12, 15], cfg.winPoints).map((n) => ({ v: String(n), label: n + " VP" })), () => String(cfg.winPoints), (v) => set({ winPoints: Number(v) }))),
    h("label", null, "Turn clock ", seg(among([0, 30, 45, 60, 90], cfg.turnSeconds).map((n) => ({ v: String(n), label: n ? n + "s" : "off" })), () => String(cfg.turnSeconds), (v) => set({ turnSeconds: Number(v) }))),
  ];
}
const BOARDS: { v: BoardKey | "auto"; label: string }[] = [{ v: "auto", label: "Auto" }, { v: "small", label: "Base" }, { v: "large", label: "Extension" }];
/* The rules in words, for the people who cannot change them. What the host has changed since this lobby
   opened is lit, so a new rule is seen arriving rather than found out about later. */
let rulesWere: RoomConfig | null = null;
function rulesLine(cfg: RoomConfig): HTMLElement {
  rulesWere ??= cfg;
  const was = rulesWere;
  const part = (key: keyof RoomConfig, text: string) => (cfg[key] === was[key] ? h("span", null, text) : h("b", { class: "changed" }, text));
  return h("p", { class: "ruleline" },
    part("mode", MODES[cfg.mode].name), " · ", part("board", `${BOARDS.find((b) => b.v === cfg.board)!.label} board`), " · ",
    part("winPoints", `play to ${cfg.winPoints}`), " · ", part("turnSeconds", cfg.turnSeconds ? `${cfg.turnSeconds}s turns` : "no clock"));
}

/** The host gives up a game that is still being played. Asked first: it is everybody's game. */
export function endGameDialog(net: Net): void {
  openModal("End this game for everybody?", h("p", { style: { margin: 0, color: "var(--dim)" } },
    "The game stops here: nobody wins it, and it does not go in the record book. Everybody goes back to the lobby in the same seat, with the same room code, and you can change the rules before you start again. Somebody who has been gone for a while gives up their seat."),
    [{ label: "Keep playing", fn: closeModal }, { label: "End the game", cls: "warn", fn: () => { closeModal(); net.restart(true); } }]);
}

/** Step two: a table to sit at. */
export function roomDialog(net: Net): void {
  const codeIn = h("input", { type: "text", maxlength: "4", placeholder: "CODE", style: { width: "90px", textTransform: "uppercase", letterSpacing: "3px", fontWeight: "700" } });
  let seats = 4;
  const cfg: RoomConfig = { mode: "normal", board: "auto", winPoints: 10, turnSeconds: 0 };
  const body = h("div", null,
    h("h4", { style: { margin: "0 0 6px" } }, "Join a table"),
    h("label", null, "Room code ", codeIn, h("button", { class: "primary", onclick: () => { if (codeIn.value.trim().length === 4) { closeModal(); net.join(codeIn.value); } } }, "Join")),
    h("hr", { style: { border: "0", borderTop: "1px solid var(--line)", margin: "14px 0" } }),
    h("h4", { style: { margin: "0 0 6px" } }, "Host a table"),
    h("label", null, "Seats ", seg([2, 3, 4, 5, 6].map((n) => ({ v: String(n), label: String(n) })), () => String(seats), (v) => { seats = Number(v); })),
    rulesRows(cfg, (change) => { Object.assign(cfg, change); }),
  );
  openModal(`Online as ${net.name}`, body, [
    { label: "Disconnect", fn: () => { closeModal(); net.disconnect(); } },
    { label: "Host", cls: "primary", fn: () => { closeModal(); net.create(seats, cfg); } },
  ]);
  codeIn.focus();
}

/** The portrait picker is out. Kept across a redraw: the host trying out rules must not shut it on a guest. */
let picking = false;
/** The lobby is behind us: the next one starts from the rules it opens with. */
export function forgetLobby(): void { rulesWere = null; picking = false; }
/** The table before the game starts (and after it ends): who sits where, and by what rules. */
export function lobbyDialog(net: Net, room: RoomInfo, endGame: () => void): void {
  const playing = room.started && !room.over;
  const seatRows = room.seats.map((s) => {
    const label = s.away ? h("span", null, "⌛ ", s.name ?? "?", h("i", { style: { color: "var(--dim)", fontWeight: 400 } }, " — left; a bot is playing it"))
      : s.bot ? (s.name ?? "bot") : s.name ? (s.connected ? "" : "⌛ ") + s.name : h("i", { style: { color: "var(--dim)" } }, "empty seat");
    const face = portrait(s.avatar, PLAYER_COLORS[s.seat], s.name ?? "?", 36);
    const row = h("div", { class: "seatrow" + (s.you ? " you" : "") },
      s.you ? h("button", { class: "facebtn", title: "Choose your portrait", onclick: () => { picking = !picking; redraw(); } }, face) : face,
      h("span", { class: "lbl" }, h("b", null, label), s.bot ? h("span", { class: "tag" }, "bot") : null, s.you ? h("span", { class: "tag you" }, "you") : null),
    );
    // An empty chair, or mid-game a bot nobody sat in or a seat somebody abandoned: anybody may take it.
    const open = !s.taken || (room.started && !room.over && (s.away || (s.bot && !s.away)));
    if (open && room.seat !== s.seat) row.append(h("button", { class: "sm", onclick: () => net.sit(s.seat) }, s.taken ? "Take this seat" : "Sit here"));
    if (room.host && !s.taken) row.append(h("button", { class: "sm", onclick: () => net.bot(s.seat, true) }, "Add bot"));
    if (room.host && s.bot) row.append(h("button", { class: "sm", onclick: () => net.bot(s.seat, false) }, "Remove bot"));
    return row;
  });
  const empty = room.seats.filter((s) => !s.taken).length;
  const me = room.seats.find((s) => s.you);
  const redraw = () => lobbyDialog(net, room, endGame);
  const body = h("div", { dataset: { lobby: room.code } },
    room.endedBy !== undefined ? h("div", { class: "warnbox", style: { marginBottom: "10px" } }, h("b", null, `${room.endedBy} ended the last game.`), " Nobody won it, and it is not in the record book. The code and the seats are the same.") : null,
    h("p", { class: "sub", style: { color: "var(--dim)", margin: "0 0 8px" } }, "Read the code out to everyone. They press Play online, then Join."),
    h("div", { class: "roomcode", style: { userSelect: "text" } }, room.code),
    seatRows,
    (() => { const line = lineupLine(records(true), room.seats.filter((s) => s.taken && (!s.bot || s.away) && s.name).map((s) => s.name!)); return line ? h("p", { class: "sub book", style: { color: "var(--dim)", margin: "6px 0 0" } }, line) : null; })(),
    picking && me ? h("div", { class: "pickwrap" }, h("p", { class: "sub" }, "Your portrait"), avatarGrid(me.avatar, (a) => { net.preferAvatar(a); picking = false; })) : null,
    h("h4", { class: "rulehead" }, "Rules"),
    room.host && !room.started ? h("div", { class: "rules-edit" }, rulesRows(room.config, (change) => net.config(change))) : rulesLine(room.config),
    room.started && !room.over ? null : h("p", { style: { color: "var(--dim)", fontSize: "12px", margin: "4px 0 0" } },
      room.over ? (room.host ? "The game is over. A new game keeps this table and its code, and lets you change the rules first." : "The game is over. The host can start another at this table.")
        : room.host ? "Everybody at the table sees a change as you make it." : "Waiting for the host to start."),
  );
  // Redrawn on every change at the table: whoever had scrolled down to the rules stays there.
  const old = modalBox(), at = old?.querySelector("[data-lobby]") ? old.scrollTop : 0;
  openModal("Table " + room.code, body, [
    { label: "Leave", fn: () => { closeModal(); net.leave(); } },
    ...(room.seat !== null ? [{ label: "Stand up", fn: () => net.stand() }] : []),
    ...(room.host && room.over ? [{ label: "New game at this table", cls: "primary", fn: () => net.restart() }] : []),
    ...(playing ? [{ label: "Back to the game", fn: closeModal }] : []),
    ...(room.host && playing ? [{ label: "End game, new rules…", cls: "warn", fn: endGame }] : []),
    ...(room.host && !room.started ? [{ label: empty ? `Start (${empty} empty)` : "Start", cls: "primary", disabled: empty > 0, fn: () => net.start() }] : []),
  ]);
  const box = modalBox();
  if (box) box.scrollTop = at;
}
