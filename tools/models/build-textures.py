"""Builds the PBR textures of the 6205-2RS bearing model with Pillow only (no numpy).

Run:  python -I tools/models/build-textures.py
Output: tools/models/textures/*.webp  (then run `node tools/models/build-bearing.mjs`)

Ring textures wrap once around the axis horizontally (u), so a row of pixels is a circle on the part: brushed steel is a set of
rows, each slightly different, with fine noise along the row. The outer-ring engraving is written into the "engrave" slot of the
same textures (that slot is only used by the outer cylinder surface, see layout.json). No third-party brand is drawn.
"""
import json
import math
import os
import random

from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
LAYOUT = json.load(open(os.path.join(HERE, 'layout.json'), encoding='utf8'))
OUT = os.path.join(HERE, 'textures')
os.makedirs(OUT, exist_ok=True)
random.seed(6205)

N = LAYOUT['textureSize']
# +1 or -1: flips the relief direction of the normal maps (engraving must look cut INTO the steel)
RELIEF = 1.0
# draw the engraving mirrored when True (depends on the UV direction of the lathe surface)
MIRROR_TEXT = False


def correlated_row(n, step):
    """Wrap-around noise in [0,1] correlated over `step` pixels (anisotropic streaks)."""
    count = max(2, n // step)
    knots = [random.random() for _ in range(count)]
    knots.append(knots[0])
    row = []
    for i in range(n):
        t = i * count / n
        k = int(t)
        f = t - k
        f = f * f * (3 - 2 * f)
        row.append(knots[k] * (1 - f) + knots[k + 1] * f)
    return row


def ring_height():
    """Brushed steel height field, flat list n*n in [0,1]; rows (constant v) are circles around the axis."""
    h = []
    for _ in range(N):
        base = random.random()
        long_row = correlated_row(N, 96)
        mid_row = correlated_row(N, 12)
        for x in range(N):
            h.append(0.5 * base + 0.25 * long_row[x] + 0.18 * mid_row[x] + 0.07 * random.random())
    return h


def engraving_mask():
    """Greyscale mask (255 = cut) of the engraved text inside the engrave slot, same size as the textures."""
    v0, v1 = LAYOUT['engraveSlot']
    top, bottom = int(v0 * N), int(v1 * N)
    slot_h = bottom - top
    circumference_mm = math.pi * LAYOUT['outerDiameterMm']
    px_per_mm_u = N / circumference_mm
    px_per_mm_v = slot_h / LAYOUT['engraveBandHeightMm']
    text = LAYOUT['engraveText']
    text_h_mm = LAYOUT['engraveTextHeightMm']

    scale = 24  # supersampled drawing resolution, pixels per mm
    font = None
    for path in ('C:/Windows/Fonts/arialbd.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/Library/Fonts/Arial Bold.ttf'):
        if os.path.exists(path):
            font = ImageFont.truetype(path, int(text_h_mm * scale * 1.15))
            break
    if font is None:
        font = ImageFont.load_default(size=int(text_h_mm * scale * 1.15))
    bbox = font.getbbox(text)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    glyphs = Image.new('L', (tw + 8, th + 8), 0)
    ImageDraw.Draw(glyphs).text((4 - bbox[0], 4 - bbox[1]), text, fill=255, font=font)
    if MIRROR_TEXT:
        glyphs = glyphs.transpose(Image.FLIP_LEFT_RIGHT)
    # glTF v=0 is the top of the image but the lathe's v grows with +y: flip so the text is upright on the part
    glyphs = glyphs.transpose(Image.FLIP_TOP_BOTTOM)
    # physical size of the text -> pixels in the texture (u and v density differ)
    w_px = max(1, int((tw / scale) * px_per_mm_u))
    h_px = max(1, int((th / scale) * px_per_mm_v))
    glyphs = glyphs.resize((w_px, h_px), Image.LANCZOS)

    mask = Image.new('L', (N, N), 0)
    y = top + (slot_h - h_px) // 2
    # twice around the ring, on opposite sides
    for x in (int(N * 0.02), int(N * 0.52)):
        mask.paste(glyphs, (x, y))
    return mask.filter(ImageFilter.GaussianBlur(0.8))


def height_to_normal(height, strength, size, wrap_u=True):
    """Normal map pixels (list of (r,g,b)) from a flat height list; OpenGL convention (+Y up)."""
    out = []
    n = size
    for y in range(n):
        up = ((y - 1) % n) * n
        dn = ((y + 1) % n) * n
        row = y * n
        for x in range(n):
            l = row + (x - 1) % n
            r = row + (x + 1) % n
            dx = (height[r] - height[l]) * strength
            dy = (height[dn + x] - height[up + x]) * strength
            nx, ny, nz = -dx * RELIEF, dy * RELIEF, 1.0
            inv = 1.0 / math.sqrt(nx * nx + ny * ny + nz * nz)
            out.append((int((nx * inv * 0.5 + 0.5) * 255), int((ny * inv * 0.5 + 0.5) * 255), int((nz * inv * 0.5 + 0.5) * 255)))
    return out


def save(img, name, quality):
    path = os.path.join(OUT, name)
    img.save(path, 'WEBP', quality=quality, method=6)
    print(name, os.path.getsize(path) // 1024, 'KB')


def build_rings():
    h = ring_height()
    mask = engraving_mask()
    mdata = list(mask.tobytes())

    # roughness (G) and metalness (B): brushed steel, with the engraving a little rougher and darker
    mr = []
    for i in range(N * N):
        rough = 0.26 + 0.2 * h[i] + 0.35 * (mdata[i] / 255.0)
        mr.append((255, min(255, int(rough * 255)), 255))
    img = Image.new('RGB', (N, N))
    img.putdata(mr)
    save(img, 'ring_metal_rough.webp', 88)

    # normal: streak relief plus a deep engraving
    combined = [h[i] * 0.5 - (mdata[i] / 255.0) * 5.0 for i in range(N * N)]
    nrm = height_to_normal(combined, 2.2, N)
    img = Image.new('RGB', (N, N))
    img.putdata(nrm)
    save(img, 'ring_normal.webp', 80)


def build_balls():
    n = 256
    h = []
    for _ in range(n):
        row = correlated_row(n, 32)
        h.extend(0.4 * v + 0.6 * random.random() for v in row)
    mr = [(255, int((0.05 + 0.07 * v) * 255), 255) for v in h]
    img = Image.new('RGB', (n, n))
    img.putdata(mr)
    save(img, 'ball_metal_rough.webp', 85)


def build_seal():
    n = 256
    h = []
    for _ in range(n):
        row = correlated_row(n, 8)
        h.extend(0.5 * v + 0.5 * random.random() for v in row)
    nrm = height_to_normal(h, 3.0, n)
    img = Image.new('RGB', (n, n))
    img.putdata(nrm)
    save(img, 'seal_normal.webp', 80)


if __name__ == '__main__':
    build_rings()
    build_balls()
    build_seal()
