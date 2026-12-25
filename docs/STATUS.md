# Status

Last updated: 2026-12-25. Newest facts replace old ones here; history lives in the two `CHANGES.md` files.

## Where things are
- `main` (27781df): the live app (cache v33, pushed 2026-12-25). Firmware there is still the old one, without the display fix.
- `archive/full-2026-12`: snapshot of the full version plus the Neon skin files.
- `core/basic-setup`: these notes. No code changes. Only on the PC.
- `fix/display-redraw`: built on `core/basic-setup`, adds the display fix. Only on the PC.
- `fix/app-connect-fit`: built on `fix/display-redraw`, adds the app connection and auto-fit fixes (cache v31). The app files are live on `main`; the rest of this branch is only on the PC.
- `feature/simple-screens`: built on `fix/app-connect-fit`, app v32: full screen, swiping and pairing steps. Its app changes are live as part of v33.
- `feature/three-tabs`: built on `feature/simple-screens`, app v33: three tabs, setup wizard, My cars, no GPS. The app files are live on `main`; the rest of this branch is only on the PC.
- `fix/display-jump`: built on `feature/three-tabs`, adds the picture jump fix to the gauge code. Only on the PC. Flashed by the user: tearing still there.
- `fix/display-buffer`: built on `fix/display-jump`, bigger screen buffer and a slip counter. Only on the PC. **Flash from this branch.**

## Checked on 2026-12-24
- PC tested: firmware compiles on ESP32 core 3.3.12 (33% of program space, 27% of memory).
- PC tested, demo mode at 412x800: add gauge, extra screens, dots and Edit.
- Not tested: real gauge, phone, real Bluetooth, head unit, screen rotation, car.

## Known bugs
Bug 1 has a fix waiting for a gauge test. Bugs 5, 6, 10, 11 and 12 have fixes live in app v31. The user reported on 2026-12-25 that v31 worked on their phone; dropouts and rotating were not reported separately. Bugs 7, 8 and 9 are fixed in v33 (live, PC tested only). The others are not fixed.
| # | Where | Problem | Evidence |
|---|---|---|---|
| 1 | Gauge | Partial redraw expects LVGL to keep two screen buffers matched; 8.3.1 only swaps them. Likely cause of digit patches. **Fix on `fix/display-redraw`, PC tested only.** | Read in code, reproduced in a PC model |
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
| 13 | Gauge | Picture tears and jumps up and down at random while watching. Whole-frame write-back blocks the panel feed. First fix (`fix/display-jump`) did not cure it. **Next try on `fix/display-buffer`, compiled only.** | User saw it on the gauge; cause read in code and library, not confirmed |
| 14 | Gauge | Saving a setting writes to flash, which can blink the picture. App v33 saves each change, so more often. Idea: group the saves. | Espressif docs, not measured |
| 15 | App | The pairing code steps are skipped when a car is saved, even if the pairing is gone. Idea: a large message whenever the gauge is found but has not let the phone in. | User hit it after a flash with Erase All Flash on (likely cause) |

To check, read in code only:
- Two quick settings changes could lose the first one (`Settings_ApplyFrom`). App v33 works around it: one at a time, read back, sent again if lost.
- `TCA9554PWR.cpp:17`: compiler warns `bitsStatus` may be used before it is set.
- Idea for the gauge: show the PIN in large digits by itself when a new phone tries to pair.
- Auto-connect may depend on a Chrome setting. Not confirmed on the phone.

## Plan
1. [x] Linked folder, archive, rules and goal.
2. [ ] Fix the display redraw (bug 1) with the rest of the gauge code unchanged. Code done and PC tested; waiting for the user to flash and check.
3. [ ] App. First part done and PC tested: connection and auto-fit (5, 6, 10, 11, 12), live in v31. Second part PC tested, live in v33: full screen, swiping, pairing steps. Third part PC tested, live in v33: three tabs, wizard, My cars, GPS and other extras removed, 7, 8 and 9 fixed. Still to do: user tests on the phone.
4. [ ] Slim down the gauge code (including GPS and lap timer), add the real keypad switch (bug 4), fix 2 and 3. User flashes, then tests in the car.
