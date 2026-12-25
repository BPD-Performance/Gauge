# Decisions

Newest on top. Add to this list; do not rewrite old entries.

## 2026-12-25
- **Car profiles and the setup wizard are back**, as "My cars". This replaces "No car profiles in the core" below. The user wants to use the gauge in several cars. The gauge still holds the correct copy.
- **Settings and the keypad need a connection.** They only appear when connected, so there is never an unsent change.
- **Connect first, then the wizard**, because the gauge may already have a car on it.
- **No GPS in this build, or anything that depends on it** (lap timer, maps, GPS speed). The code is in the archive.
- **Swipe moves between screens; Edit controls what is shown.** A swipe always does the same thing. The dots are only markers.
- **Full screen has an X, not a swipe, to leave.** Touches only ever work the gauges, so nothing pops up while driving.
- **The app explains the PIN before Android's pop-up**, because that pop-up does not mention it.
- **The app fits itself to the phone** instead of asking the user to change Chrome's settings.
- **Connection and auto-fit fixes come before slimming the app**, because they stop the user's new phone from working.

## 2026-12-24
- **Display fix: redraw the previous frame's areas as well as the new ones.** Chosen over upgrading LVGL (could break other things, fixing version not confirmed) and over redrawing the whole screen (measured about 9 fps). It follows the frames LVGL really draws, because two gauge updates can land in one frame.
- **Small core first.** Too much was half finished. The core is the BPD FC gauge plus an app with gauge screens and the CAN keypad. Everything else is archived and may return later, one job at a time.
- **One small Settings page stays in the app.** The gauge has no settings menu, so units, pages, warning limits, brightness and the keypad switch need a home.
- **Keypad "off" means off.** It must release any held button (such as rotational idle) and stop keypad messages to the ECU, not just hide the buttons.
- **No car profiles in the core.** The gauge holds the only copy of the settings.
- **Archive as a branch**, `archive/full-2026-12`, so nothing is lost and the working version stays small.
- **Display fix comes before slimming the gauge code**, so we know what fixed it.
- **Work locally, with GitHub as the master copy.** The PC can compile the firmware and flash the gauge. Local and cloud chats are believed to use the same Claude allowance, so this is not about saving credits.
- **No more zips.** They went stale and caused confusion. Branches replace them.
- **Stay on ESP32 core 3.3.12.** 4.0.0 is offered but this code has not been tested on it.
