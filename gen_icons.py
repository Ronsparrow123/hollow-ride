import math
import os
from PIL import Image, ImageDraw, ImageFilter

SIZES = {
    "mipmap-mdpi": 48,
    "mipmap-hdpi": 72,
    "mipmap-xhdpi": 96,
    "mipmap-xxhdpi": 144,
    "mipmap-xxxhdpi": 192,
}

def make_icon(size=512):
    img = Image.new("RGBA", (size, size), (8, 10, 14, 255))
    px = img.load()

    # Moody twilight slate-to-black vertical gradient
    for y in range(size):
        t = y / (size - 1)
        r = int(10 + 72 * (t ** 1.45))
        g = int(13 + 82 * (t ** 1.45))
        b = int(18 + 90 * (t ** 1.45))
        for x in range(size):
            px[x, y] = (r, g, b, 255)

    # Soft pale moon glow
    glow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    mx, my = int(size * 0.60), int(size * 0.34)
    gd.ellipse((mx - size*0.24, my - size*0.24, mx + size*0.24, my + size*0.24), fill=(210, 224, 236, 95))
    glow = glow.filter(ImageFilter.GaussianBlur(size * 0.08))
    img = Image.alpha_composite(img, glow)

    draw = ImageDraw.Draw(img, "RGBA")
    # Crisp misty moon disc
    mr = int(size * 0.13)
    draw.ellipse((mx - mr, my - mr, mx + mr, my + mr), fill=(224, 234, 242, 215))

    # Distant jagged mountain silhouette
    m_pts = [
        (0, size), (0, size * 0.66), (size * 0.18, size * 0.50), (size * 0.36, size * 0.62),
        (size * 0.56, size * 0.44), (size * 0.78, size * 0.58), (size, size * 0.49), (size, size)
    ]
    draw.polygon(m_pts, fill=(24, 30, 38, 225))

    # Misty pine silhouettes on left edge
    for tx, th, tw in [(0.14, 0.28, 0.06), (0.24, 0.20, 0.045), (0.86, 0.24, 0.055)]:
        bx, by = size * tx, size * 0.74
        draw.polygon([(bx, by - size * th), (bx - size * tw, by), (bx + size * tw, by)], fill=(12, 15, 20, 235))

    # Warm headlamp cone ahead of bike
    beam = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    bd = ImageDraw.Draw(beam)
    lx, ly = int(size * 0.58), int(size * 0.60)
    bd.polygon([(lx, ly), (size * 1.05, size * 0.44), (size * 1.05, size * 0.78)], fill=(245, 232, 198, 125))
    beam = beam.filter(ImageFilter.GaussianBlur(size * 0.025))
    img = Image.alpha_composite(img, beam)
    draw = ImageDraw.Draw(img, "RGBA")

    # Curved foreground hill
    hill = [(0, size)]
    for x in range(0, size + 8, 8):
        t = x / size
        y = size * 0.73 - math.sin(t * math.pi) * size * 0.06
        hill.append((x, y))
    hill.append((size, size))
    draw.polygon(hill, fill=(7, 8, 10, 255))

    # Rim highlight on hill crest
    crest = [(x, size * 0.73 - math.sin((x / size) * math.pi) * size * 0.06) for x in range(0, size + 8, 8)]
    draw.line(crest, fill=(205, 218, 228, 110), width=max(2, size // 110))

    # Bicycle silhouette (boy + girl!)
    cx, cy = size * 0.47, size * 0.64
    wr = size * 0.072
    rw = (cx - size * 0.105, cy + size * 0.032)
    fw = (cx + size * 0.105, cy + size * 0.032)
    ink = (5, 6, 8, 255)
    lw = max(2, int(size * 0.017))

    for wx, wy in (rw, fw):
        draw.ellipse((wx - wr, wy - wr, wx + wr, wy + wr), outline=ink, width=lw)
        draw.ellipse((wx - wr*0.86, wy - wr*0.86, wx + wr*0.86, wy + wr*0.86), outline=(190, 205, 218, 85), width=max(1, lw // 4))

    # Frame
    bb = (cx - size * 0.008, cy + size * 0.032)
    seat = (cx - size * 0.03, cy - size * 0.06)
    head = (cx + size * 0.075, cy - size * 0.065)
    draw.line([rw, bb, seat, rw], fill=ink, width=lw)
    draw.line([bb, head, seat], fill=ink, width=lw)
    draw.line([fw, (cx + size * 0.065, cy - size * 0.095), (cx + size * 0.03, cy - size * 0.102)], fill=ink, width=lw)
    draw.line([(rw[0] - size*0.035, cy - size*0.03), (rw[0] + size*0.055, cy - size*0.03)], fill=ink, width=lw)

    # Headlamp dot
    draw.ellipse((lx - size*0.018, ly - size*0.018, lx + size*0.018, ly + size*0.018), fill=(255, 244, 210, 255))

    # Girl behind
    gx, gy = rw[0] + size * 0.01, cy - size * 0.04
    draw.polygon([(gx - size*0.036, gy + size*0.012), (gx - size*0.018, gy - size*0.085), (gx + size*0.025, gy - size*0.085), (gx + size*0.04, gy + size*0.012)], fill=ink)
    draw.ellipse((gx - size*0.034, gy - size*0.145, gx + size*0.034, gy - size*0.077), fill=ink)
    # Girl flowing hair
    draw.polygon([(gx - size*0.025, gy - size*0.125), (gx - size*0.11, gy - size*0.095), (gx - size*0.08, gy - size*0.075), (gx - size*0.02, gy - size*0.10)], fill=ink)
    # Girl white eyes
    draw.ellipse((gx + size*0.008, gy - size*0.116, gx + size*0.020, gy - size*0.104), fill=(246, 250, 255, 255))

    # Boy pedaling
    bx, by = cx - size * 0.012, cy - size * 0.06
    draw.rounded_rectangle((bx - size*0.026, by - size*0.092, bx + size*0.032, by + size*0.012), radius=size*0.02, fill=ink)
    draw.ellipse((bx - size*0.026, by - size*0.165, bx + size*0.052, by - size*0.087), fill=ink)
    # Boy scarf
    draw.polygon([(bx - size*0.005, by - size*0.09), (bx - size*0.11, by - size*0.055), (bx - size*0.10, by - size*0.035), (bx, by - size*0.072)], fill=(215, 224, 232, 225))
    # Boy white eyes
    draw.ellipse((bx + size*0.020, by - size*0.132, bx + size*0.035, by - size*0.117), fill=(250, 253, 255, 255))

    # Subtle rounded mask for clean Android icon appearance
    mask = Image.new("L", (size, size), 0)
    md = ImageDraw.Draw(mask)
    md.rounded_rectangle((0, 0, size - 1, size - 1), radius=int(size * 0.22), fill=255)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(img, (0, 0), mask)
    return out

master = make_icon(512)
base = "/home/antigravity/hollow-ride/android/res"
for folder, sz in SIZES.items():
    d = os.path.join(base, folder)
    os.makedirs(d, exist_ok=True)
    master.resize((sz, sz), Image.LANCZOS).save(os.path.join(d, "ic_launcher.png"))
master.save("/home/antigravity/hollow-ride/icon_512.png")
print("Icons generated successfully!")
