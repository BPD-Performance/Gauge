# Status

Last updated: 2026-12-24. Newest facts replace old ones here; history lives in the two `CHANGES.md` files.

## Where things are
- `main` (6d97eb3): the live app (cache v30) and the matching firmware. Still the full version.
- `archive/full-2026-12`: snapshot of the full version plus the Neon skin files.
- `core/basic-setup`: these notes. No code changes. Only on the PC.
- `fix/display-redraw`: built on `core/basic-setup`, adds the display fix. Only on the PC.

## Checked on 2026-12-24
- PC tested: firmware compiles on ESP32 core 3.3.12 (33% of program space, 27% of memory).
- PC tested, demo mode at 412x800: add gauge, extra screens, dots and Edit.
- Not tested: real gauge, phone, real Bluetooth, head unit, screen rotation, car.

## Known bugs
Bug 1 has a fix waiting for a gauge test. The others are not fixed.
| # | Where | Problem | Evidence |
|---|---|---|---|
| 1 | Gauge | Partial redraw expects LVGL to keep two screen buffers matched; 8.3.1 only swaps them. Likely cause of digit patches. **Fix on `fix/display-redraw`, PC tested only.** | Read in code, reproduced in a PC model |
| 2 | Gauge | A Bluetooth command cut off by a dropout can spoil the next one (`BLE_Link.cpp`, `rxLine` not cleared on disconnect). | Read in code |
| 3 | Gauge | Alerts page shows at most 3 warnings (`buildAlerts`; app `gauge.js` matches it). | Read in code |
| 4 | Gauge | Hiding the keypad only hides the buttons; keypad messages still go to the ECU. | Read in code |
| 5 | App | Failed reconnects multiply (`onDisconnected` and `tryReconnect` both schedule retries). | Reproduced with fake gauge |
| 6 | App | Header stays on "Reconnecting" while connected, after one missed reply. | Reproduced with fake gauge |
| 7 | App | "Settings are different" prompt after a tick-box change or a Fahrenheit limit. Goes away when car profiles are removed. | Reproduced with fake gauge |
| 8 | App | A blank number box is sent to the gauge as an empty value. | Reproduced with fake gauge |
| 9 | App | `sw.js` can save a server error page over the good offline copy, and waits forever on a weak signal. | Reproduced in Node |

To check, read in code only:
- Two quick settings changes could lose the first one (`Settings_ApplyFrom`).
- `TCA9554PWR.cpp:17`: compiler warns `bitsStatus` may be used before it is set.
- Auto-connect may depend on a Chrome setting. Not confirmed on the phone.

## Plan
1. [x] Linked folder, archive, rules and goal.
2. [ ] Fix the display redraw (bug 1) with the rest of the gauge code unchanged. Code done and PC tested; waiting for the user to flash and check.
3. [ ] Slim down the app, fix bugs 5, 6, 8 and 9, confirm 7 is gone. User tests on the phone.
4. [ ] Slim down the gauge code, add the real keypad switch (bug 4), fix 2 and 3. User flashes, then tests in the car.
