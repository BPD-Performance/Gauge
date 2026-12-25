# Status

Last updated: 2026-12-26. Newest facts replace old ones here; history lives in the two `CHANGES.md` files.

## Where things are
- `main`, tagged `v1.0`: the solid version. App (cache v33, live) and gauge firmware 1.0 together. **Flash from here.**
- `archive/full-2026-12`: snapshot of the full version plus the Neon skin files.
- The older work branches (`core/basic-setup`, `fix/...`, `feature/three-tabs`, `feature/simple-screens`) are only on the PC and are all included in `main`.

## Version 1.0, what has been tested
- Gauge tested by the user: tearing and jumping gone, Bluetooth connects, settings load.
- Phone tested by the user: app v33 works, and connects by itself after closing and reopening (needs the Chrome setting below).
- NOT tested: in a car, with a real ECU, head unit, long use.
- Known gaps in 1.0: bugs 2, 3, 4, 14 and 15 below.

## Phone setting for connecting by itself
In Chrome set `chrome://flags/#enable-web-bluetooth-new-permissions-backend` to Enabled, restart Chrome and the app, then Connect and pick the gauge once. Confirmed on Android Chrome 159 on 2026-12-26. Without it the gauge has to be picked again each time the app is reopened. Check this first on a new phone.

## Checked on 2026-12-24
- PC tested: firmware compiles on ESP32 core 3.3.12 (33% of program space, 27% of memory).
- PC tested, demo mode at 412x800: add gauge, extra screens, dots and Edit.
- Not tested: real gauge, phone, real Bluetooth, head unit, screen rotation, car.

## Known bugs
Bug 1 has a fix in 1.0; the user has not reported separately on leftover digits. Bug 13 is fixed. Bugs 5, 6, 10, 11 and 12 have fixes live in app v31. The user reported on 2026-12-25 that v31 worked on their phone; dropouts and rotating were not reported separately. Bugs 7, 8 and 9 are fixed in v33 (live, PC tested only). The others are not fixed.
| # | Where | Problem | Evidence |
|---|---|---|---|
| 1 | Gauge | Partial redraw expects LVGL to keep two screen buffers matched; 8.3.1 only swaps them. Likely cause of digit patches. **Fix in 1.0, PC tested; not reported separately on the gauge.** | Read in code, reproduced in a PC model |
| 2 | Gauge | A Bluetooth command cut off by a dropout can spoil the next one (`BLE_Link.cpp`, `rxLine` not cleared on disconnect). | Read in code |
| 3 | Gauge | Alerts page shows at most 3 warnings (`buildAlerts`; app `gauge.js` matches it). | Read in code |
| 4 | Gauge | Hiding the keypad only hides the buttons; keypad messages still go to the ECU. | Read in code |
| 5 | App | Failed reconnects multiply (`onDisconnected` and `tryReconnect` both schedule retries). | Reproduced with fake gauge |
| 6 | App | Header stays on "Reconnecting" while connected, after one missed reply. | Reproduced with fake gauge |
| 7 | App | "Settings are different" prompt after a tick-box change or a Fahrenheit limit. Fixed in v33: the gauge always wins. | Reproduced with fake gauge |
| 8 | App | A blank number box is sent to the gauge as an empty value. | Reproduced with fake gauge |
| 9 | App | `sw.js` can save a server error page over the good offline copy, and waits forever on a weak signal. | Reproduced in Node |
| 10 | App | Tiny layout on a phone when Chrome is in "Desktop site" mode. | User's screenshots match a 980 px page |
| 11 | App | "No reply" on a new phone: 6 s limit includes typing the PIN. Can also stay on "Connecting" forever. | User's screenshots; PIN cause likely, not confirmed |
| 12 | App | A drop while a command waits for its reply blocks all later commands. | Found in code, checked with fake gauge |
| 13 | Gauge | Picture tears and jumps up and down at random while watching. Whole-frame write-back blocks the panel feed. First fix (`fix/display-jump`) did not cure it. **Fixed in 1.0 by doubling the bounce buffer to 20 lines, gauge tested.** If it returns: read SLIP and LATE on the frame rate overlay, then try a slower pixel clock. | User saw it on the gauge; late strips of 0.5 ms measured with the overlay |
| 14 | Gauge | Saving a setting writes to flash, which can blink the picture. App v33 saves each change, so more often. Idea: group the saves. | Espressif docs, not measured |
| 15 | App | The pairing code steps are skipped when a car is saved, even if the pairing is gone. Idea: a large message whenever the gauge is found but has not let the phone in. | User hit it after a flash with Erase All Flash on (likely cause) |

To check, read in code only:
- Two quick settings changes could lose the first one (`Settings_ApplyFrom`). App v33 works around it: one at a time, read back, sent again if lost.
- `TCA9554PWR.cpp:17`: compiler warns `bitsStatus` may be used before it is set.
- Idea for the gauge: show the PIN in large digits by itself when a new phone tries to pair.

## Plan
1. [x] Linked folder, archive, rules and goal.
2. [x] Fix the display (bugs 1 and 13). In 1.0.
3. [x] App. First part done and PC tested: connection and auto-fit (5, 6, 10, 11, 12), live in v31. Second part PC tested, live in v33: full screen, swiping, pairing steps. Third part PC tested, live in v33: three tabs, wizard, My cars, GPS and other extras removed, 7, 8 and 9 fixed. User tested on the phone.
4. [ ] Slim down the gauge code (including GPS and lap timer), add the real keypad switch (bug 4), fix 2 and 3. User flashes, then tests in the car.
