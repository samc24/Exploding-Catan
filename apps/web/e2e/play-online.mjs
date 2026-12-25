/* Two browsers at one table through the server: Ann hosts with a bot in the
   third seat, Ben joins by code, both place their opening pieces, each sees
   only their own hand, a roll and an emoji cross over, and Ben reloads into
   his seat. Needs the dev server on :5173 and the game server on :8787. */
import { launch, clickSpot, settle, finish, OUT } from "./lib.mjs";
const SERVER = process.env.SERVER_URL || "ws://localhost:8787";
const { browser, page: ann, errors, newPage } = await launch("Ann", { width: 1300, height: 850 });

async function goOnline(page, name, face = null) {
  await page.click('#landing .way:has-text("Play online")');
  await page.fill('#modal input[placeholder="Your name"]', name);
  // The portrait is picked on this screen and follows the player to their seat.
  if (face !== null) await page.locator("#modal .avgrid .av").nth(face).click();
  // The server field is hidden when the page has one built in (VITE_SERVER_URL); then it is the one to use.
  const urlIn = page.locator('#modal input[placeholder="wss://your-server"]');
  if (await urlIn.isVisible()) await urlIn.fill(SERVER);
  await page.click('#modal button:has-text("Connect")');
  await page.waitForSelector('#modal h2:has-text("Online as")', { timeout: 5000 });
}
await goOnline(ann, "Ann");
await ann.locator("#modal .seg").nth(0).locator("button", { hasText: "3" }).click();
await ann.click('#modal button:has-text("Host")');
await ann.waitForSelector('#modal h2:has-text("Table")');
const code = (await ann.locator("#modal h2").textContent()).replace("Table ", "").trim();
console.log("room", code);
await ann.screenshot({ path: `${OUT}/online-01-lobby.png` });

const ben = await newPage("Ben");
await goOnline(ben, "Ben", 5);
// A wrong code is refused, and the table dialog comes straight back rather than leaving an empty table.
await ben.fill('#modal input[placeholder="CODE"]', code === "ZZZZ" ? "YYYY" : "ZZZZ");
await ben.click('#modal button:has-text("Join")');
await ben.waitForSelector('#modal h2:has-text("Online as")', { timeout: 3000 });
console.log("wrong code refused:", (await ben.locator("#hint").textContent()) || "(hint gone)");
await ben.fill('#modal input[placeholder="CODE"]', code);
await ben.click('#modal button:has-text("Join")');
await ben.waitForSelector('#modal h2:has-text("Table")');
await ben.waitForTimeout(400);
{
  const want = await ben.evaluate(() => localStorage.getItem("exploding-catan:avatar"));
  const worn = await ben.evaluate(() => document.querySelector("#modal .seatrow.you .portrait")?.style.backgroundImage ?? "");
  if (!want || !worn.includes(`avatar-${want}`) && !worn.includes(`/${want}.`)) errors.push(`Ben's chosen portrait (${want}) is not on his seat: ${worn}`);
  else console.log("Ben wears portrait", want);
}
await ann.waitForSelector('#modal button:has-text("Add bot")');
await ann.click('#modal button:has-text("Add bot")');
await ann.waitForSelector('#modal button:has-text("Start"):not([disabled])');
await ann.screenshot({ path: `${OUT}/online-02-ready.png` });
await ann.click('#modal button:has-text("Start")');
await ann.waitForSelector("#board .hex", { timeout: 5000 });
await ben.waitForSelector("#board .hex", { timeout: 5000 });
await ann.waitForTimeout(300);
if (!(await ann.locator("#seats .seat").nth(2).textContent()).includes("🤖")) errors.push("the bot seat is not marked on Ann's screen");

// Play the opening from whichever screen has spots; the bot places its own.
// The opening is over when the direction tag appears (it hides during setup);
// the bot may already be in its first turn by then, and may have put a trade
// to the humans, which settle() declines so the table never waits on us.
const deadline = Date.now() + 150000;
let inMain = false;
while (Date.now() < deadline && !inMain) {
  let acted = false;
  for (const p of [ann, ben]) { if (await clickSpot(p)) acted = true; await settle(p); }
  if (await ann.locator("#dirTag:not([hidden])").count()) inMain = true;
  if (!acted && !inMain) await ann.waitForTimeout(400);
}
console.log("setup finished:", inMain);
if (!inMain) { const dbg = await ann.evaluate(() => { const b = document.querySelector("#bottom"); return { note: b && b.textContent.replace(/\s+/g, " ").slice(0, 160), spots: document.querySelectorAll("#board .spot").length, landing: !document.querySelector("#landing").hidden, modal: !document.querySelector("#modal").hidden }; }); console.log("ann debug:", JSON.stringify(dbg)); const dbg2 = await ben.evaluate(() => { const b = document.querySelector("#bottom"); return { note: b && b.textContent.replace(/\s+/g, " ").slice(0, 160), spots: document.querySelectorAll("#board .spot").length, modal: !document.querySelector("#modal").hidden }; }); console.log("ben debug:", JSON.stringify(dbg2)); }
if (!inMain) errors.push("the opening did not finish");
const annMe = await ann.locator("#seats .seat.me .pname .nm").textContent();
const benMe = await ben.locator("#seats .seat.me .pname .nm").textContent();
console.log("Ann views:", annMe.trim(), "| Ben views:", benMe.trim());
if (!annMe.includes("Ann") || !benMe.includes("Ben")) errors.push("a screen is not on its own seat");
const roller = (await ann.locator('#bottom button:has-text("Roll")').count()) ? ann : (await ben.locator('#bottom button:has-text("Roll")').count()) ? ben : null;
if (roller) {
  await roller.click('#bottom button:has-text("Roll")'); await roller.waitForTimeout(500);
  const other = roller === ann ? ben : ann;
  const dice = await other.locator("#dice .die").count();
  console.log("dice seen on the other screen:", dice);
  if (dice !== 2) errors.push("the other screen did not see the roll");
}
await ann.click('#sidetabs button[data-tab="chat"]');
await ann.fill("#chatin", "hello from Ann");
await ann.press("#chatin", "Enter");
await ben.click('#sidetabs button[data-tab="chat"]');
await ben.waitForSelector('#chatlog div:has-text("hello from Ann")', { timeout: 3000 });
await ann.click("#emojiBtn");
const emoji = (await ann.locator("#emojiTray button").first().textContent()).trim();
await ann.locator("#emojiTray button").first().click();
// The bot may be taunting at the same moment, so look for Ann's emoji in particular.
const bubble = ben.locator("#seats .seat .portrait .emo", { hasText: emoji }).first();
await bubble.waitFor({ timeout: 3000 });
console.log("emote seen on Ben's screen:", await bubble.textContent());
await ann.screenshot({ path: `${OUT}/online-04-ann.png` });
await ben.screenshot({ path: `${OUT}/online-04-ben.png` });
await ben.reload({ waitUntil: "networkidle" });
await ben.waitForSelector("#board .hex", { timeout: 8000 });
const benBack = await ben.locator("#seats .seat.me .pname .nm").textContent();
console.log("Ben after reload views:", benBack.trim());
if (!benBack.includes("Ben")) errors.push("Ben did not get his seat back after a reload");
// ── new rules at the same table: only the host is offered it, it asks first, and everybody lands in the lobby in their own seat ──
{
  const menu = async (page) => { await page.click("#menuBtn"); const seen = await page.locator("#menuEnd").isVisible(); return seen; };
  if (await menu(ben)) errors.push("a guest is offered to end the game");
  await ben.click("#menuBtn");
  // Ben is in the middle of something of his own when the game goes.
  await ben.click("#menuBtn"); await ben.click("#rulesBtn");
  if (!(await menu(ann))) errors.push("the host is not offered to end the game");
  await ann.click("#menuEnd");
  await ann.waitForSelector('#modal h2:has-text("End this game for everybody?")');
  await ann.screenshot({ path: `${OUT}/online-05-end.png` });
  await ann.click('#modal button:has-text("Keep playing")');
  if (!(await ann.locator("#board .hex").count())) errors.push("Keep playing did not keep the game");
  await ann.click("#menuBtn"); await ann.click("#menuEnd");
  await ann.click('#modal button:has-text("End the game")');
  for (const [p, name] of [[ann, "Ann"], [ben, "Ben"]]) {
    await p.waitForSelector(`#modal h2:has-text("Table ${code}")`, { timeout: 4000 });
    const at = await p.evaluate(() => ({ told: document.querySelector("#modal .warnbox")?.textContent ?? "", you: document.querySelector("#modal .seatrow.you")?.textContent ?? "", hexes: document.querySelectorAll("#board .hex").length, bar: document.querySelector("#bottom").textContent, panels: document.querySelector("#panels").childElementCount, log: document.querySelector("#feed").childElementCount, show: document.querySelector("#showcase").hidden }));
    if (!/Ann ended the last game/.test(at.told)) errors.push(`${name} is not told what happened: "${at.told}"`);
    if (!at.you.includes(name)) errors.push(`${name} lost their seat: "${at.you}"`);
    if (at.hexes || at.bar || at.panels || at.log || !at.show) errors.push(`${name}'s screen still shows the old game: ${JSON.stringify(at)}`);
  }
  if ((await ann.locator("#modal .seatrow .tag:text-is('bot')").count()) !== 1) errors.push("the bot did not stay at the table");
  if (await ben.locator("#modal .rules-edit").count()) errors.push("a guest can edit the rules");
  await ann.locator('#modal .rules-edit button:has-text("Fast track +")').click();
  await ben.waitForSelector('#modal .ruleline .changed:has-text("Fast track +")', { timeout: 3000 }).catch(() => errors.push("Ben did not see the opening change"));
  await ann.locator('#modal .rules-edit button:has-text("8 VP")').click();
  await ben.waitForSelector('#modal .ruleline .changed:has-text("play to 8")', { timeout: 3000 }).catch(() => errors.push("Ben did not see the target change"));
  console.log("new rules on Ben's screen:", await ben.locator("#modal .ruleline").textContent());
  await ann.waitForTimeout(150);
  await ann.screenshot({ path: `${OUT}/online-06-rules-host.png` });
  await ben.screenshot({ path: `${OUT}/online-06-rules-guest.png` });
  await ann.click('#modal button:has-text("Start")');
  for (const p of [ann, ben]) {
    await p.waitForSelector("#board .hex", { timeout: 5000 });
    if (await p.locator("#modal:not([hidden])").count()) errors.push("the lobby stayed open over the new game");
  }
  const tag = await ben.locator("#modeTag").textContent();
  if (tag !== "Fast track +") errors.push(`the new game is not played by the new rules (${tag})`);
  if (!(await ben.locator("#seats .seat.me .pname .nm").textContent()).includes("Ben")) errors.push("Ben is not in his seat in the new game");
  console.log("new game at", code, "with", tag);
}

// The server forgets the table mid-game (a restart on the free host): the next reconnect comes
// back with a fresh token, and the screen must say so and offer a new table, not refuse move by move.
// (The dev build exposes the socket for this; against a production build the step is skipped.)
if (await ann.evaluate(() => !!window.__net)) {
  await ann.evaluate(() => { localStorage.setItem("exploding-catan:token", "stale-token-the-server-never-saw"); window.__net.ws.close(); });
  await ann.waitForSelector('#modal h2:has-text("Online as")', { timeout: 6000 }).catch(() => errors.push("a lost table did not bring the table dialog back"));
  const lostMsg = (await ann.locator("#hint").textContent()) || "";
  if (!/restarted/.test(lostMsg)) errors.push(`a lost table was not explained (hint: "${lostMsg}")`); else console.log("lost table:", lostMsg);
} else console.log("lost table: skipped (production build)");

// A session the server has forgotten must not hold the door shut: the landing shows at once.
await ben.evaluate(() => { localStorage.setItem("exploding-catan:online", "1"); localStorage.setItem("exploding-catan:token", "stale-token-from-another-life"); });
await ben.reload({ waitUntil: "networkidle" });
const door = await ben.locator("#landing:not([hidden]) .way").first().waitFor({ state: "visible", timeout: 4000 }).then(() => true).catch(() => false);
if (!door) errors.push("a stale online session left the page stuck on the landing's title");
else console.log("stale session: the front door opened");
await finish(browser, errors);
