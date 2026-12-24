// BPD Neon skin renderer. See Skin_Neon.h for the idea.
//
// Cost per redraw, roughly: one palette lookup and one 32-bit store per 2 screen pixels of the area
// being redrawn, plus the same again for lit wedges inside that area. No floating point, no blending.

#pragma GCC optimize ("O2")
#include <string.h>
#include <stdlib.h>
#include <math.h>
#include "Skin_Neon.h"
#include "DotFont.h"

#ifdef NEON_HOST
  static void *fastAlloc(size_t n, bool *fast) { *fast = true; return malloc(n); }
  static void freeMem(void *p) { free(p); }
#else
  #include <esp_heap_caps.h>
  // Internal RAM first (fast, not shared with the panel's DMA), PSRAM if there is no room.
  static void *fastAlloc(size_t n, bool *fast)
  {
    void *p = heap_caps_malloc(n, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
    *fast = p != NULL;
    return p ? p : heap_caps_malloc(n, MALLOC_CAP_SPIRAM);
  }
  static void freeMem(void *p) { heap_caps_free(p); }
#endif

#define G 240
#define ROWB (G / 2)                 // bytes per art row (2 pixels per byte)

enum { PAL_BASE, PAL_LIT, PAL_WARN, PAL_TIP, PAL_N };

struct Span { uint8_t y, x0, x1; };

struct NeonMem {                     // one block, so loading a new skin is all-or-nothing
  uint8_t  base[G * ROWB];
  uint8_t  lit[G * ROWB];
  uint32_t quad[PAL_N][256];         // one packed byte (2 art pixels) -> the pair of 16-bit colours, as 2 screen px each
  uint16_t pal[PAL_N][16];
  uint16_t col[NC_COUNT];
  uint16_t segStart[NEON_NSEG + 1];
  int16_t  segBox[NEON_NSEG][4];     // screen px, inclusive
  uint16_t nSpan;
  Span     span[1];                  // nSpan entries follow
};

static NeonMem *M = NULL;
static bool gSwap = false;                                   // set by Neon_Load: are colours stored byte-swapped?
static bool inFast = false;

bool Neon_Ready(void)    { return M != NULL; }
bool Neon_InFastRam(void) { return M != NULL && inFast; }
uint16_t Neon_Col(int k) { return M ? M->col[k] : 0xFFFF; }

static inline uint16_t rd16(const uint8_t *p) { return (uint16_t)(p[0] | (p[1] << 8)); }
static inline uint32_t rd32(const uint8_t *p) { return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24); }

static uint32_t crc32(const uint8_t *d, uint32_t n)
{
  uint32_t c = 0xFFFFFFFFu;
  for (uint32_t i = 0; i < n; i++) { c ^= d[i]; for (int k = 0; k < 8; k++) c = (c >> 1) ^ (0xEDB88320u & (0u - (c & 1))); }
  return ~c;
}

bool Neon_Load(const uint8_t *p, uint32_t len, bool swapBytes)
{
  gSwap = swapBytes;
  // Layout written by tools/make_neon.py
  const uint32_t HDR = 12, PALS = 4 * 32, COLS = NC_COUNT * 2, GEO = 4;
  if (len < HDR + PALS + COLS + GEO + 4 || memcmp(p, "BPDK", 4) != 0) return false;
  if (rd16(p + 4) != 1 || rd16(p + 6) != G || rd16(p + 8) != NEON_NSEG) return false;
  uint32_t nSpan = rd16(p + 10);
  uint32_t need = HDR + PALS + COLS + GEO + (NEON_NSEG + 1) * 2 + nSpan * 3 + 2 * G * ROWB + 4;
  if (len != need) return false;
  if (crc32(p, len - 4) != rd32(p + len - 4)) return false;

  bool fast = false;
  NeonMem *m = (NeonMem *)fastAlloc(sizeof(NeonMem) + nSpan * sizeof(Span), &fast);
  if (!m) return false;

  const uint8_t *q = p + HDR;
  for (int k = 0; k < PAL_N; k++)
    for (int i = 0; i < 16; i++, q += 2) {
      uint16_t c = rd16(q);
      m->pal[k][i] = swapBytes ? (uint16_t)((c >> 8) | (c << 8)) : c;
    }
  for (int i = 0; i < NC_COUNT; i++, q += 2) { uint16_t c = rd16(q); m->col[i] = swapBytes ? (uint16_t)((c >> 8) | (c << 8)) : c; }
  q += GEO;                                              // radii, kept in the pack for tools; the spans already encode them
  for (int i = 0; i <= NEON_NSEG; i++, q += 2) m->segStart[i] = rd16(q);
  m->nSpan = (uint16_t)nSpan;
  for (uint32_t i = 0; i < nSpan; i++, q += 3) { m->span[i].y = q[0]; m->span[i].x0 = q[1]; m->span[i].x1 = q[2]; }
  memcpy(m->base, q, G * ROWB); q += G * ROWB;
  memcpy(m->lit, q, G * ROWB);

  // One table per palette: a packed art byte (2 art pixels) -> both colours in one word, so the
  // background needs one table lookup per 4 screen pixels.
  for (int k = 0; k < PAL_N; k++)
    for (int b = 0; b < 256; b++) {
      uint32_t a = m->pal[k][b >> 4], c = m->pal[k][b & 15];
      m->quad[k][b] = a | (c << 16);                     // low word = left art pixel, high word = right art pixel
    }
  for (int i = 0; i < NEON_NSEG; i++) {
    int ax = 999, ay = 999, bx = -1, by = -1;
    for (int s = m->segStart[i]; s < m->segStart[i + 1]; s++) {
      if (m->span[s].x0 < ax) ax = m->span[s].x0; if (m->span[s].x1 > bx) bx = m->span[s].x1;
      if (m->span[s].y < ay) ay = m->span[s].y;   if (m->span[s].y > by) by = m->span[s].y;
    }
    m->segBox[i][0] = (int16_t)(ax * 2); m->segBox[i][1] = (int16_t)(ay * 2);
    m->segBox[i][2] = (int16_t)(bx * 2 + 1); m->segBox[i][3] = (int16_t)(by * 2 + 1);
  }

  NeonMem *old = M;
  M = m; inFast = fast;
  if (old) freeMem(old);
  return true;
}

// ---------------------------------------------------------------- blit one screen row from an art layer
// Screen pixels sx0..sx1 (inclusive) of screen row sy, art from `layer` through palette k.
static inline void blitRow(const NeonCanvas &c, int sy, int sx0, int sx1, const uint8_t *layer, int k)
{
  const uint8_t *row = layer + (sy >> 1) * ROWB;
  const uint16_t *pal = M->pal[k];
  const uint32_t *quad = M->quad[k];
  uint16_t *d = c.buf + (sy - c.by1) * c.stride + (sx0 - c.bx1);
  int sx = sx0;
  // single pixels until the screen x is a multiple of 4 (one art byte = 4 screen pixels)
  while (sx <= sx1 && (sx & 3)) {
    uint8_t b = row[sx >> 2];
    *d++ = pal[(sx & 2) ? (b & 15) : (b >> 4)];
    sx++;
  }
  if (((uintptr_t)d & 3) == 0) {
    uint32_t *d32 = (uint32_t *)d;
    for (; sx + 3 <= sx1; sx += 4) {
      uint32_t v = quad[row[sx >> 2]];
      uint32_t lo = v & 0xFFFF, hi = v >> 16;
      d32[0] = lo | (lo << 16);
      d32[1] = hi | (hi << 16);
      d32 += 2;
    }
    d = (uint16_t *)d32;
  }
  for (; sx <= sx1; sx++) {
    uint8_t b = row[sx >> 2];
    *d++ = pal[(sx & 2) ? (b & 15) : (b >> 4)];
  }
}

void Neon_Background(const NeonCanvas &c)
{
  if (!M) return;
  for (int y = c.y1; y <= c.y2; y++) blitRow(c, y, c.x1, c.x2, M->base, PAL_BASE);
}

// Length of the lit bar from the start, and which wedge is its tip (-1 = none)
static int tipOf(const uint8_t *seg)
{
  int lit = 0;
  while (lit < NEON_NSEG && seg[lit]) lit++;
  return (lit > 0 && seg[lit - 1] == NEON_LIT) ? lit - 1 : -1;
}
bool Neon_HasTip(const uint8_t *seg) { return tipOf(seg) >= 0; }

// Which palette a wedge uses: -1 = not lit (background shows)
static inline int wedgePal(const uint8_t *seg, int i, int tip, int phase)
{
  if (seg[i] == NEON_OFF) return -1;
  if (seg[i] == NEON_WARN) return PAL_WARN;
  return (i == tip && phase == 0) ? PAL_TIP : PAL_LIT;
}

void Neon_Ring(const NeonCanvas &c, const uint8_t *seg, int phase)
{
  if (!M || !seg) return;
  int tip = tipOf(seg);
  int gy1 = c.y1 >> 1, gy2 = c.y2 >> 1;
  for (int i = 0; i < NEON_NSEG; i++) {
    int k = wedgePal(seg, i, tip, phase);
    if (k < 0) continue;
    const int16_t *b = M->segBox[i];
    if (b[2] < c.x1 || b[0] > c.x2 || b[3] < c.y1 || b[1] > c.y2) continue;
    for (int s = M->segStart[i]; s < M->segStart[i + 1]; s++) {
      const Span &sp = M->span[s];
      if (sp.y < gy1 || sp.y > gy2) continue;
      int sx0 = sp.x0 * 2, sx1 = sp.x1 * 2 + 1;
      if (sx0 < c.x1) sx0 = c.x1;
      if (sx1 > c.x2) sx1 = c.x2;
      if (sx0 > sx1) continue;
      for (int sy = sp.y * 2; sy <= sp.y * 2 + 1; sy++)
        if (sy >= c.y1 && sy <= c.y2) blitRow(c, sy, sx0, sx1, M->lit, k);
    }
  }
}

int Neon_RingDirty(const uint8_t *o, int op, const uint8_t *n, int np, int16_t r[][4], int maxRects)
{
  if (!M || maxRects <= 0) return 0;
  int to = tipOf(o), tn = tipOf(n);
  bool ch[NEON_NSEG];
  for (int i = 0; i < NEON_NSEG; i++) ch[i] = wedgePal(o, i, to, op) != wedgePal(n, i, tn, np);
  // Group changed wedges into runs and cut long runs so no single box gets too big.
  // The run length is chosen so the worst case (whole ring changes) still fits in maxRects.
  int nChanged = 0;
  for (int i = 0; i < NEON_NSEG; i++) nChanged += ch[i];
  if (!nChanged) return 0;
  int chunk = (NEON_NSEG + maxRects - 1) / maxRects;
  if (chunk < 3) chunk = 3;
  int cnt = 0, i = 0;
  while (i < NEON_NSEG) {
    if (!ch[i]) { i++; continue; }
    int j = i;
    int16_t bx[4] = { M->segBox[i][0], M->segBox[i][1], M->segBox[i][2], M->segBox[i][3] };
    while (j + 1 < NEON_NSEG && ch[j + 1] && j + 1 - i < chunk) {
      j++;
      const int16_t *b = M->segBox[j];
      if (b[0] < bx[0]) bx[0] = b[0]; if (b[1] < bx[1]) bx[1] = b[1];
      if (b[2] > bx[2]) bx[2] = b[2]; if (b[3] > bx[3]) bx[3] = b[3];
    }
    if (cnt == maxRects) {                               // out of slots: grow the last box (still correct, just bigger)
      int16_t *l = r[cnt - 1];
      if (bx[0] < l[0]) l[0] = bx[0]; if (bx[1] < l[1]) l[1] = bx[1];
      if (bx[2] > l[2]) l[2] = bx[2]; if (bx[3] > l[3]) l[3] = bx[3];
    } else {
      memcpy(r[cnt], bx, sizeof(bx)); cnt++;
    }
    i = j + 1;
  }
  return cnt;
}

// ---------------------------------------------------------------- simple shapes and text
void Neon_Fill(const NeonCanvas &c, int x1, int y1, int x2, int y2, uint16_t col)
{
  if (x1 < c.x1) x1 = c.x1; if (y1 < c.y1) y1 = c.y1;
  if (x2 > c.x2) x2 = c.x2; if (y2 > c.y2) y2 = c.y2;
  if (x1 > x2 || y1 > y2) return;
  for (int y = y1; y <= y2; y++) {
    uint16_t *d = c.buf + (y - c.by1) * c.stride + (x1 - c.bx1);
    for (int x = x1; x <= x2; x++) *d++ = col;
  }
}

// Parallelogram plate leaning right, 2 px edge, like a race-game menu tab
void Neon_Plate(const NeonCanvas &c, int cx, int y, int w, int h, uint16_t fill, uint16_t edge)
{
  for (int r = 0; r < h; r++) {
    int sh = (h / 2 - r) / 2;                            // lean: top shifted right, bottom left
    int x1 = cx - w / 2 + sh, x2 = cx + w / 2 - 1 + sh;
    bool rimRow = r < 2 || r >= h - 2;
    Neon_Fill(c, x1, y + r, x2, y + r, rimRow ? edge : fill);
    if (!rimRow) { Neon_Fill(c, x1, y + r, x1 + 1, y + r, edge); Neon_Fill(c, x2 - 1, y + r, x2, y + r, edge); }
  }
}

float Neon_TextW(const char *s, float cell)
{
  int cells = 0;
  for (; *s; s++) cells += (int)strlen(dotFind(*s)->r[0]) + 1;
  if (cells) cells--;
  return cells * cell;
}

#define SLANT 0.0f           // letters stand upright (the first Neon test leaned them; the 16-bit solid style does not)
static inline int lrnd(float v) { return (int)floorf(v + 0.5f); }

static void glyphs(const NeonCanvas &c, const char *s, float x0, float y0, float cell, const uint16_t rowCol[7], uint16_t hi)
{
  for (; *s; s++) {
    const DotGlyph *g = dotFind(*s);
    int gw = (int)strlen(g->r[0]);
    for (int r = 0; r < 7; r++) {
      int yA = lrnd(y0 + r * cell), yB = lrnd(y0 + (r + 1) * cell) - 1;
      if (yB < c.y1 || yA > c.y2) continue;
      float xs = x0 + (3 - r) * SLANT * cell;
      int col = 0;
      while (col < gw) {
        if (g->r[r][col] != '#') { col++; continue; }
        int start = col;
        while (col < gw && g->r[r][col] == '#') col++;
        int xA = lrnd(xs + start * cell), xB = lrnd(xs + col * cell) - 1;
        Neon_Fill(c, xA, yA, xB, yB, rowCol[r]);
        if (hi) { int hh = lrnd(cell / 4.0f); if (hh < 1) hh = 1; Neon_Fill(c, xA, yA, xB, yA + hh - 1 < yB ? yA + hh - 1 : yB, hi); }   // top highlight: the 16-bit bevel
      }
    }
    x0 += (gw + 1) * cell;
  }
}

static float alignX(const char *s, float x, float cell, int align)
{
  float w = Neon_TextW(s, cell);
  return align == NEON_ALIGN_CENTRE ? x - w / 2 : align == NEON_ALIGN_RIGHT ? x - w : x;
}

static uint16_t lighten(uint16_t native)                     // 55 % of the way to white, same byte order in and out
{
  uint16_t c = gSwap ? (uint16_t)((native >> 8) | (native << 8)) : native;
  int r = (c >> 11) & 31, g = (c >> 5) & 63, b = c & 31;
  r += (31 - r) * 55 / 100; g += (63 - g) * 55 / 100; b += (31 - b) * 55 / 100;
  c = (uint16_t)((r << 11) | (g << 5) | b);
  return gSwap ? (uint16_t)((c >> 8) | (c << 8)) : c;
}
static inline int shadowOff(float cell) { int o = lrnd(cell * 0.35f); return o < 2 ? 2 : o; }

void Neon_Text(const NeonCanvas &c, const char *s, float x, float cy, float cell, int align, bool chrome, uint16_t solid)
{
  if (!M || !s || !*s) return;
  float x0 = alignX(s, x, cell, align), y0 = cy - 3.5f * cell;
  int so = shadowOff(cell);
  uint16_t sh[7], fg[7];
  for (int r = 0; r < 7; r++) {
    sh[r] = M->col[NC_SHADOW];
    fg[r] = !chrome ? solid : r < 3 ? M->col[NC_TOP] : r == 3 ? M->col[NC_MID] : M->col[NC_BOT];
  }
  glyphs(c, s, x0 + so, y0 + so, cell, sh, 0);
  glyphs(c, s, x0, y0, cell, fg, chrome ? 0 : lighten(solid));
}

void Neon_TextBox(const char *s, float x, float cy, float cell, int align, int16_t box[4])
{
  float w = Neon_TextW(s, cell), x0 = alignX(s, x, cell, align), lean = 3 * SLANT * cell;
  int so = shadowOff(cell);
  box[0] = (int16_t)floorf(x0 - lean) - 2;
  box[1] = (int16_t)floorf(cy - 3.5f * cell) - 2;
  box[2] = (int16_t)ceilf(x0 + w + lean) + so + 2;
  box[3] = (int16_t)ceilf(cy + 3.5f * cell) + so + 2;
}
