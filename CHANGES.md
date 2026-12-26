# App v39 (2026-12-26, keyboard, branch feature/logger)

- The user tapped a number box and the page moved when the keyboard opened. Now the page gets shorter to fit above the keyboard, and the box being typed in stays in view with its label. Pop-ups too.
- The tab bar hides while the keyboard is up.
- The screen fit (desktop site mode) ignores the keyboard, or it could take the shorter page for a turned phone.
- Needs Chrome 108 or newer on Android. Older ones still move the page their own way.
- PC tested with a pretend keyboard: all 29 number boxes on three screen layouts, plus the earlier checks. NOT tested on the phone.

---

# App v38 (2026-12-26, shorter hold and logging list, branch feature/logger)

- Keypad hold is 0.6 seconds instead of 1. The gauge's own buttons need firmware 1.1-beta4 for the same.
- "Vibrates" instead of "buzzes".
- Settings, Logging: What to record is always open.
- PC tested with a pretend gauge. NOT tested on the phone.

---

# App v37 (2026-12-26, one buzz and quicker reconnecting, branch feature/logger)

- Keypad: one buzz only, once the gauge has taken the press. Android's own long-press buzz came at about half a second and felt like the press was done, so people let go too early. The touch is now stopped before Android sees a long press. Sliding off a button still scrolls the page.
- Keypad: Full screen and Edit buttons / Done stay under the header while scrolling.
- Coming back after minimising: an attempt that got stuck while away is started again at once (was up to 20 seconds), and a dead link is noticed after 2 seconds instead of 3.
- Known gap: Android can still cut Bluetooth while the app is minimised. The app can only reconnect when it is opened again.
- PC tested with a pretend gauge. NOT tested on the phone: a PC cannot show Android's own buzz, so check that it is gone.

---

# App v36 (2026-12-26, wording, branch feature/logger)

- Gauges tab, Edit: "+ Screen" and "Remove screen" are now "+ Page" and "Remove page".
- Keypad, Edit buttons: says there is room for 4 pages and that the next one appears once the last is used.
- PC tested with a pretend gauge. NOT tested on the phone.

---

# App v35, more (2026-12-26, keypad pages, branch feature/logger)

- Keypad, Edit buttons: four spots for each keypad page. One empty page is always offered, up to four.
- Gauges tab: with several keypad pages, swiping goes through them one by one, then on to the next screen.
- Pages: with gauge 1.1-beta3, CAN keypad and Alerts have no arrows, as they open with a swipe up or down on the gauge.
- Pairing steps: swipe down, then left until it shows Setup. This also works on older gauge versions.
- Logs: a gauge still set to With the engine by the first Logs version (v34 set that whenever Record logs was ticked or a car was added) is changed to When I tap Start, once for each phone. A choice made after that is kept.
- PC tested with a pretend gauge. NOT tested on the phone or the real gauge.

---

# App v35 (2026-12-26, keypad and fixes, branch feature/logger)

- Coming back to the app after minimising it: reconnects at once, and checks that a link that still says Connected really brings data (3 seconds without data = reconnect).
- Pages: switched-off pages sit at the bottom without arrows, so every tap moves a page one visible place.
- Keypad: hold for 1 second to press, here and on the keypad face. Edit buttons sets names, types and the gauge's four spots. They are kept on the gauge and with each car. Names typed into an older version are moved to the gauge once. No right click menu on a long hold.
- Logs: records when Start is tapped by default (With the engine is still a choice). The gauge is gone from the viewer. New "How logs work" note.
- With older gauge firmware the keypad keeps its fixed names and Edit buttons asks to update the gauge.
- PC tested with a pretend gauge. NOT tested on the phone or the real gauge.

---

# App v34 (2026-12-26, Logs, branch feature/logger)

- New Logs tab, only there when logging is on. Settings has a Logging section: on or off, start with the engine or by hand, readings a second, and which readings to record. The setup wizard has a Logs step.
- Moments list: warnings and marks from the card. Opening one fetches only 10 seconds before to 20 seconds after, instead of the whole log.
- The old viewer is back from the archive, reworked: graph, zoom, play with a gauge face, save as spreadsheet. No GPS, maps or laps. Zoomed out it draws the highest and lowest of each step, so short spikes still show.
- Anything opened is kept on the phone and can be opened without the gauge (Saved logs on the start screen).
- Mark button on Gauges and Logs while recording.
- With gauge version 1.0 or older none of this shows, and the rest of the app is as before.
- PC tested with a pretend gauge, including lost Bluetooth packets and dropouts. NOT tested with the real gauge, a real SD card, or on the phone. Real transfer speed not measured.
- Logging settings belong to the gauge, not to each saved car.

---

# Three tabs, setup wizard and My cars (2026-12-25, branch feature/three-tabs, cache v33)
- The app now follows the Bluetooth link. Not connected: one big Connect button and a demo link. Connected: Gauges, Keypad (only if switched on for this car) and Settings. A dropout greys Keypad and Settings out until the link is back.
- Setup and Device are now one Settings page: My cars, Pages, Warnings, Display, Advanced. No Save button: each change is sent, read back and sent once more if the gauge did not keep it.
- Setup wizard opens by itself on a gauge that is not set up: name, sensors and keypad, units, main limits, save. Nothing is sent before Finish.
- My cars: add, use, rename, delete. Each car also keeps its own gauge screens. The gauge always holds the correct copy, so the "settings are different" question is gone (bug 7).
- Fixed: blank or wrong number boxes are refused and put back (bug 8). The offline copy is saved whole, opens first, and cannot be spoilt by a server error or weak signal (bug 9).
- Fixed: the demo's made-up peak values no longer stay on the real gauge screen. Gauges use the empty Edit space in full screen. Keypad problems show as a short message, not a pop-up.
- Removed (all in archive/full-2026-12): GPS, lap timer, maps, Logs, Live, warning history, command console, saving a car to a file or the SD card, the ? help buttons, auto-connect and first-screen options (auto-connect is always on). Old saved map tiles are cleared from the phone. Logs already on the phone are not deleted, but this version cannot open them.
- On connecting, the app switches off the gauge's Lap timer and Face pages, and GPS as the speed source.
- PC tested with a pretend gauge: 59 checks of the whole flow, slow PIN entry, dropouts, failed connections, full screen at three sizes, and the real update from v32 to v33 including offline.
- NOT tested: a real phone, real Bluetooth, the real gauge, the head unit.
- Known gaps: hiding the keypad is only in the app and on the gauge's page; the gauge still sends keypad messages (gauge bug 4). Changes made offline in an older version and never sent are dropped. The Face drawing code is still in gauge.js.

# Simple screens and pairing steps (2026-12-25, branch feature/simple-screens, cache v32)
- Full screen shows only the gauges, the screen dots and a dim X in the corner. Touching a gauge or the keypad no longer brings the top bar down, and the help icon is hidden. Leave with the X or Android's Back. The DEMO or SIMULATOR banner stays visible in full screen.
- Swipe left or right anywhere on the Gauge tab to change screens; it goes round from the last to the first. The dots are only markers now. Arrow keys do the same on a PC.
- Edit is now the only place to choose what a gauge shows. + Add gauge moved into Edit. Swiping a gauge no longer changes its page.
- A swipe that starts on a keypad button does not press it, and moving the finger cancels the 2 second hold.
- First connection on a phone: the app explains the PIN before Android's pop-up, which only says Allow or Pair. Phones that have connected before skip this. It shows again if a connection reaches the gauge but then fails.
- PC tested: swipes, taps, holds, Edit, pairing steps with a pretend gauge; full screen at phone, sideways and desktop-mode sizes, with real touch input but a stand-in for the browser's full screen.
- NOT tested: this version on a real phone, real full screen, Android's Back button, the head unit.
- Known gaps: a keypad tap while not connected still opens a pop-up, which may close full screen. The separate CAN keypad tab still has its own "Exit full screen" button.

# Connection and auto-fit fixes (2026-12-25, branch fix/app-connect-fit, cache v31)
- Auto-fit: Chrome's "Desktop site" mode lays the app out about 980 px wide, so everything was tiny on the phone (seen on the user's new phone). A page cannot switch that mode off, so on a touch phone the app now enlarges itself to match the real screen. Nothing changes where the page already fits.
- New phone and PIN: the app waited 6 seconds for the first reply, including the time spent typing the PIN. It now allows 60 seconds, shows a message about the PIN, and tries again if the first command fails right after pairing.
- Auto-fit is checked again shortly after a rotation and whenever the app is reopened (one early test missed the first size change).
- Every connection step has a time limit, so it cannot stay on "Connecting". Tapping the button while it says Connecting stops it. After a failed Connect, the next tap shows the list of gauges again.
- "Connected" now appears only after the gauge has answered, and a slow reply afterwards no longer changes it to "Reconnecting".
- Only one reconnect attempt runs at a time.
- Fixed: a drop while a command was waiting for its reply blocked every later command, even after reconnecting. Commands also never carry over to a later connection.
- Connection problems show in a bar under the header instead of a pop-up.
- PC tested with a pretend gauge and pretend phone screen: 25 s PIN entry, missed reply, drop with a command waiting, out of range for 60 s (8 attempts, never two at once; before the fix they multiplied), stuck connect, cancel, first command failing, gauge never answering. Layout at 412 px, 980 px as a phone, 980 px as a PC, and rotating.
- NOT tested: a real phone, real Bluetooth or PIN entry, the real gauge, the head unit, real full screen in desktop mode, the lap timer map and log graphs when enlarged. That the PIN wait caused the user's "no reply" is the likely reading, not confirmed.
- Known gaps: blank number boxes and the offline copy bugs are not fixed here.

# Notes only (2026-12-24, branch core/basic-setup)
- Added CLAUDE.md, docs/STATUS.md and docs/DECISIONS.md. No app code changed, so the cache stays at v30.

# Stale cache fix (branch fix/stale-cache, cache v30)
- After an update the phone could run a mix of old and new files (old index.html with new app.js), which crashed the page: Add/Edit missing, Device still showing the removed "Gauge size". Reproduced by running the old page with the new script.
- Likely cause: the service worker fetched files through the browser's 10-minute cache. Install now uses cache:"reload" and every page load uses cache:"no-cache" (still works offline from the saved copy).
- Needs two reloads on a phone that is already stuck: the first installs the new worker, the second runs it.

# Resume fix (branch fix/resume-redraw, cache v29)
- Gauge could stay blank, or the Add/Edit bar could be missing, until the app was minimised and reopened. Faces skip redrawing when nothing changed, so a canvas the phone had blanked was never repainted, and the size could be measured too early.
- Now on load, resume, focus, rotation: the faces are repainted and re-measured (again 300 ms later). Cause is my best reading of the code, not confirmed on a phone.

# Gauge screens (test branch feature/gauge-screens, cache v28)
- Removed the Device > "Gauge size" setting. Gauges are always the largest that fit the screen.
- Fixed smallest gauge: 160 px. Add gauge is never greyed out: when one more would be too small it starts a new screen and jumps to it.
- Screens are cycled with dots under the buttons (tap a dot). Edit adds "+ Screen" and "Remove screen" (asks first; the last screen cannot be removed). The per-gauge page dropdown space is still reserved.
- Saved layout moves from gaugeTiles to gaugeScreens. An old single list becomes screen 1 and is split onto extra screens if too many for this device.
- Tested in headless Chrome at 412x800 (add, overflow, delete, reload, migration). NOT tested on a real phone or head unit, or with rotation.

# App changes (2026-11-04, BPD Embers drop)

## Third pass: names and avatar
- The new skin is named BPD Embers; its avatar is Cinder. Each skin owns its avatar: BPD FC = the original dot-matrix model, BPD Embers = Cinder.
- The separate avatar style setting (face_style) is gone from the app and the gauge. Only "Gauge skin" remains. The Turbo bot is removed from the system altogether (firmware code and art, app code and turbobot.js), which also frees its flash and PSRAM.

## Second pass
- Avatar follows the skin: the Face page style select is now "Avatar style (BPD FC)" and is greyed out with a note when BPD Embers is chosen.
- Setup > Screen: new "Show frame rate on the gauge" checkbox (debug, not saved, switches off at power-off). Needs the matching firmware.
- Setup > Screen: new "Gauge skin" menu (BPD FC / BPD Embers). Greyed out on older firmware.
- The live gauge preview in the app still draws BPD FC for every skin. Service worker cache v24.

# Changes (2026-11-04)

Log replay
- Replay now has its own data source and its own gauge face inside the Logs viewer (REPLAY banner, page picker).
  It never writes to the live data, so Demo mode, the gauge simulator and live data can't collide with it.
- A paused replay no longer blanks after 1-2 s. Peaks are the running peak at the cursor. Lap page shows last/best and a live delta from the log.
- Removed the "Gauge tab: live / log" switch and the replay guards in app.js (no longer needed).
- Gauge tab shows a banner when its numbers are demo data or from the gauge's simulator. Demo mode stops writing the moment a gauge connects.
- Logs recorded from the gauge simulator are tagged SIMULATED (needs the small firmware change below).

Lap timer lines
- Place a line with two taps: left edge, then right edge, as if driving along the track. Position, width and direction come from the taps.
- Drag handles to adjust: middle moves it, the ends resize/turn it, the arrow tip turns it. Heading and width can also be typed; Flip turns a line round.
- One-tap-on-outline placement is still available (Placement selector). Double-tap zoom is off on that map.
- Track names sent to the gauge have quotes/braces/brackets stripped.

Other
- Removed a duplicate autoConnect() in app.js. Service worker cache bumped to v19.

## Step 1: setup, profiles, one Live page (second drop, 2026-11-04)

App
- Setup wizard (Setup tab, re-runnable any time): name the car, what's fitted (keypad, GPS, oil, fuel, wideband, coolant pressure), units, gearing and tyres, review. Turns on only the pages and warnings the car has.
- Tab bar follows what's fitted. A "+" appears when something is hidden; Customise tabs (Setup) does the same. Before any profile exists every tab shows, so nothing vanishes on upgrade.
- Car profiles (Device tab > Car profile): one per car, keyed by its own id (not the Bluetooth id), so the gauge can move between cars and phones. Load, save as new, rename, delete, save to a phone file (.bpdprofile), open from a file, back up to / restore from the gauge's SD card. The Bluetooth PIN is never in a profile.
- The phone remembers each profile and "last connected". Setup opens offline from the saved copy; offline edits are kept and offered next time you connect.
- On connect it compares the phone's copy with the gauge. Same = silent. Different = "use the gauge's / send this phone's / review / decide later". New gauge = offer the wizard (or Not now = Basic view).
- Live and Diag are one page: warnings (dismiss + history) at the top, then pinned tiles and channels.
- DTC removed everywhere (Diag cards, Alerts face).
- "Open the app on" is now "Start-up tab (this device)" with a plain explanation.
- Tab bar can no longer cut tabs off on narrow screens (flexible widths).
- Service worker cache v20.

Firmware (not compiled or run on hardware here: please build and check)
- New Setup_State.cpp/.h: setup state 0/1/2 and profile id/name in their own flash area. A gauge that already had saved settings counts as configured, so upgrading changes nothing.
- A brand-new gauge starts in the Basic view (Boost, RPM/speed, Coolant, IAT, Alerts; only the coolant-hot warning on). Same screens, nothing extra.
- info now reports setup, pid, pname. New commands: setupset, pls, pput, pget, pdel. Profile files live in /profiles on the SD card (written to .tmp then swapped in, previous copy kept as .bak). The gauge runs from flash and never needs them.
- Each gauge advertises a unique name ("BPD Gauge A1B2", from its Bluetooth address).
- DTC placeholder removed from the Alerts page. Firmware version 1.2-setup.

## Patch 2 (2026-11-04, later)

App
- Setup sections are in A-Z order. Help ("?") added to Setup (wizard, customise, every section, save/reload), Live, Logs and Device.
- Dot font: the letter "I" no longer has the extra gap after it (digits stay fixed width). Cache v21.
- Wizard: the sensor tick-boxes are gone (the gauge learns them from the CAN data). It now asks only about CAN keypad and GPS.
- Wizard: new GPS module step (only if GPS is ticked): explains wiring, shows live status (off / no data / talking, searching / fix) and can switch the module on and restart the gauge.
- Wizard: gearing and tyres has "Skip for now". Skipped = gear from the ECU, speed as the ECU reports it, no placeholder ratios. Setup says gearing is not set.
- The phone quietly takes page/warning changes the gauge made by itself when it detected a sensor, instead of asking "settings differ".

Firmware (not compiled for the ESP32 or run on hardware: please build and watch the serial log)
- Sensor auto-detect (Setup_State.cpp, Setup_Detect): oil pressure, oil temp, fuel pressure, wideband, coolant pressure and the GPS module. First time one shows a real reading for 3 s with the engine running, its page and warning are switched on once. The simulator never counts. Gauges that already had settings start with everything "seen", so nothing changes on upgrade. Setup command {"cmd":"setupset","forget":1} starts learning again.
- GPS: the gauge now reports whether the module is sending valid NMEA (alive) even without a fix. In gpsget and as byte 37 of the 0x04 live packet. A talking module turns the lap page on.
- info reports "seen" (bit mask of what has been detected). Firmware 1.2-setup.
- Syntax-checked against stub headers only.

## Patch 3 (2026-11-04, later): auto-detect removed
- Sensor auto-detect is gone from the firmware and the app (decision: what is displayed is up to the person; a page for a missing sensor just shows zero). Ignore the auto-detect lines in Patch 2.
- Oil, fuel pressure, AFR and coolant pressure pages and warnings are turned on by hand in Setup (Gauge pages, Warnings). The wizard no longer touches them.
- The GPS module "talking" status is kept: it is only used by the wizard's GPS step. It no longer turns any page on.
- info no longer reports "seen"; the setupset "forget" option is removed.

## Patch 4 (2026-11-04, later)
- GPS warning banner: if GPS is ticked as fitted and the gauge is connected, a red strip under the header says why there is no lap data: switched off in the gauge / no data from the module (check wiring) / searching for satellites (n). It disappears on a fix. Shows on every tab. (Ticking GPS in the wizard still turns the Lap timer page on.)
- Zips are now one file with the firmware and the app in clearly named folders (see the zip layout in the chat). Service worker cache v22.

## Patch 5 (2026-11-04, later): lambda only
- Mixture is always shown as lambda. The Mixture, AFR stoich and Fixed stoich settings are gone from Setup and from the wizard's Units step; saving always sends lambda.
- Firmware forces lambda when it loads settings (afrAsLambda = 1), so a gauge that was on AFR switches to lambda after this update. The old stoich fields stay in the saved data but are unused.
- Service worker cache v23.
