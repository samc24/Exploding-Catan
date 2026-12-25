/* Everything this screen was in the middle of, forgotten: a new game is
   starting here, or the one on the table has been called off. The state has
   its own owner (the store); this is what the screen keeps beside it. */
import { feed, panelCb, setManualSeat, ui } from "../state/screen";
import { cancelDrag } from "../input/drag";
import { resetFeedSignature } from "../ui/feed";
import { resetShowcase } from "../ui/showcase";
import { resetBoardWatch } from "../ui/fx";
import { resetSeats } from "../ui/seats";
import { resetBottom } from "../ui/hand";

export function resetScreen(): void {
  cancelDrag();
  feed.reset();
  resetFeedSignature();
  resetShowcase();
  resetBoardWatch();
  resetSeats(); resetBottom();
  setManualSeat(null);
  panelCb.scratch = {};
  panelCb.composer = null;
  ui.armed = null; ui.build = null;
  // The next board may be the other size.
  ui.zoom = 1; ui.panX = 0; ui.panY = 0;
}
