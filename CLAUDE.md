# BPD Gauge: read this first

Then read `docs/STATUS.md` (what works, what is broken, what is next) and `docs/DECISIONS.md` (what was chosen and why).

## Goal
A working stand-alone Haltech gauge with a small companion app that connects every time.

In the core version:
- Gauge: BPD FC skin only, Haltech data, gauge pages, warning popups, Bluetooth, CAN keypad with on/off, bench simulator.
- App: gauge screens, CAN keypad tab (shown only when switched on), Connect button, one small Settings page.

Everything else is archived on branch `archive/full-2026-12`. No new features until the core has passed on the gauge, on the phone and in the car.

## Working with the user
- Explain each choice and get an OK before any repo or hardware change. Reading and research need no OK.
- Never push to `main` without asking in the conversation first. `main` is the live app.
- The user is new to git and the Arduino IDE: give the reason for each step.
- Short, plain answers. The user often reads on a phone.
- The user wants to write their own code. Other projects are inspiration only and are always credited (the list is the project doc `resources_inspiration.md`, which is not in this repo yet).
- Say plainly what was and was not tested.

## How work is done
1. Run `git fetch` and check the log and status before proposing anything.
2. One job per chat and per branch.
3. GitHub is the only master copy. No zips; do not rebuild from old ones.
4. Mark each change "PC tested", "gauge tested" or "car tested". Only the user can report the last two.
5. Before a chat ends, put results in `docs/STATUS.md` and choices in `docs/DECISIONS.md`.
6. Keep `CHANGES.md` (app) and `Firmware/BPD_Gauge/CHANGES.md` (gauge) up to date: newest on top, with known gaps and what was not tested. Never delete old entries.
7. Commit as `Claude <noreply@anthropic.com>` using `git -c user.name=... -c user.email=...`, with a Co-Authored-By line.
8. This repo is public. No passwords, private details or personal PC paths in it.

## Technical rules
- The sketch folder must stay named `BPD_Gauge`.
- Any app file change needs a new cache name in `sw.js` (`bpd-gauge-vNN`).
- HTML element ids must be unique.
- The app preview must match the gauge's BPD FC skin. One text style, fixed positions, clear padding.
- Mixture is always shown as lambda.
- The gauge warns; it never blocks the user.
- No software screen rotation.
- The dot overlay on/off option (`dots` key) is on hold: do not push it to `main`.
- Stay on ESP32 core 3.3.12 and LVGL 8.3.1 unless an upgrade is its own agreed job.

## Compile check on the PC (Git Bash)
Uses the tools inside the Arduino IDE. Takes about 8 minutes the first time. This does not flash the gauge.

    "/c/Program Files/Arduino IDE/resources/app/lib/backend/resources/arduino-cli.exe" \
      --config-file "$USERPROFILE/.arduinoIDE/arduino-cli.yaml" compile \
      -b "esp32:esp32:waveshare_esp32_s3_touch_lcd_21:PartitionScheme=app3M_fat9M_16MB,PSRAM=enabled,FlashMode=qio,CDCOnBoot=default,EraseFlash=none" \
      --build-path <temporary folder> Firmware/BPD_Gauge
