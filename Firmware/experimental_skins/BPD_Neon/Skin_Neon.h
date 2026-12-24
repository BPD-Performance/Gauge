#pragma once
// BPD Neon skin: night-street look, 16-bit style, built to be cheap to draw.
//
// How it stays fast:
//  - The art is 240 x 240 pixels, 4 bits each, shown at 2x. Both layers together are 57.6 KB,
//    small enough for the ESP32-S3's fast internal RAM (it falls back to PSRAM if there is no room).
//  - Nothing is blended while driving. Every glow is pre-drawn in a second "lit" layer.
//  - The dial is 45 wedges. Lighting a wedge copies that wedge from the lit layer.
//  - Warning red and the white-hot tip are palette swaps, so they cost the same as normal lit wedges.
//  - Only wedges whose look actually changed are redrawn, in up to 8 small rectangles.
//
// No LVGL in here, so it also compiles and runs on a PC for testing (see host_test.cpp).
#include <stdint.h>

#define NEON_NSEG 45
enum { NEON_OFF = 0, NEON_LIT = 1, NEON_WARN = 2 };                 // same values as SEG_OFF / SEG_LIT / SEG_WARN in Gauge_UI.cpp
enum { NEON_ALIGN_LEFT, NEON_ALIGN_CENTRE, NEON_ALIGN_RIGHT };      // same order as AL_LEFT / AL_CENTRE / AL_RIGHT
enum { NC_TOP, NC_MID, NC_BOT, NC_SHADOW, NC_PLATE, NC_PLATE_TEXT, NC_WARN, NC_LABEL, NC_COUNT };

// Where to draw: a 16-bit buffer that covers screen area (bx1, by1) with `stride` pixels per row,
// and the clip rectangle (screen pixels, inclusive) that may be written.
struct NeonCanvas {
  uint16_t *buf;
  int stride, bx1, by1;
  int x1, y1, x2, y2;
};

// Load a skin pack (the bytes of neon.bpk). swapBytes = true when LVGL is built with LV_COLOR_16_SWAP.
// Returns false if the pack is damaged or memory ran out; the previous skin stays loaded in that case.
bool Neon_Load(const uint8_t *pack, uint32_t len, bool swapBytes);
bool Neon_Ready(void);
bool Neon_InFastRam(void);                                          // true = art sits in internal RAM (the fast case)

void Neon_Background(const NeonCanvas &c);                          // the night-street picture, unlit tubes and bezel
void Neon_Ring(const NeonCanvas &c, const uint8_t *seg, int tipPhase);   // lit wedges on top; tipPhase 0/1 flickers the tip

// Rectangles (screen px, inclusive) that change when the ring goes from (oldSeg, oldPhase) to (newSeg, newPhase).
// Returns how many were written to r (0 = nothing changed). Never asks for a full redraw.
int  Neon_RingDirty(const uint8_t *oldSeg, int oldPhase, const uint8_t *newSeg, int newPhase, int16_t r[][4], int maxRects);
bool Neon_HasTip(const uint8_t *seg);                               // false = no lit tip, so the flicker timer can rest

uint16_t Neon_Col(int which);                                       // NC_* colour, already in the buffer's byte order
void Neon_Fill(const NeonCanvas &c, int x1, int y1, int x2, int y2, uint16_t col);
void Neon_Plate(const NeonCanvas &c, int cx, int y, int w, int h, uint16_t fill, uint16_t edge);   // slanted title plate

// Dot-matrix text (same 5x7 font as BPD FC, DotFont.h), slanted, with a drop shadow.
// chrome = true: white-to-cyan rows. chrome = false: one solid colour.
float Neon_TextW(const char *s, float cell);
void  Neon_Text(const NeonCanvas &c, const char *s, float x, float cy, float cell, int align, bool chrome, uint16_t solid);
// Rectangle a Neon_Text call can touch (including slant and shadow), for partial redraws.
void  Neon_TextBox(const char *s, float x, float cy, float cell, int align, int16_t box[4]);
