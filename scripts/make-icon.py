from PIL import Image, ImageDraw, ImageFilter
import math

S = 1024
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))

# --- rounded squircle background with diagonal gradient ---
bg = Image.new("RGBA", (S, S), (0, 0, 0, 0))
grad = Image.new("RGBA", (S, S), (0, 0, 0, 0))
gd = ImageDraw.Draw(grad)
c1 = (8, 18, 32)
c2 = (14, 90, 110)
for y in range(S):
    t = y / S
    r = int(c1[0] + (c2[0] - c1[0]) * t)
    g = int(c1[1] + (c2[1] - c1[1]) * t)
    b = int(c1[2] + (c2[2] - c1[2]) * t)
    gd.line([(0, y), (S, y)], fill=(r, g, b, 255))

mask = Image.new("L", (S, S), 0)
md = ImageDraw.Draw(mask)
md.rounded_rectangle([0, 0, S - 1, S - 1], radius=int(S * 0.225), fill=255)
bg.paste(grad, (0, 0), mask)

# inner soft glow top-left
glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
gl = ImageDraw.Draw(glow)
gl.ellipse([-S * 0.3, -S * 0.5, S * 0.75, S * 0.5], fill=(34, 211, 238, 60))
glow = glow.filter(ImageFilter.GaussianBlur(120))
bg.alpha_composite(Image.composite(glow, Image.new("RGBA", (S, S), (0, 0, 0, 0)), mask))

d = ImageDraw.Draw(bg)

# --- isometric cube (object storage) ---
cx, cy = S / 2, S / 2 + 20
w = 300      # half width
h = 170      # half height of top face
depth = 250  # vertical side length

top = [(cx, cy - h), (cx + w, cy), (cx, cy + h), (cx - w, cy)]
left = [(cx - w, cy), (cx, cy + h), (cx, cy + h + depth), (cx - w, cy + depth)]
right = [(cx, cy + h), (cx + w, cy), (cx + w, cy + depth), (cx, cy + h + depth)]

# shadow under cube
shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
sd = ImageDraw.Draw(shadow)
sd.ellipse([cx - w - 40, cy + depth - 30, cx + w + 40, cy + depth + 110], fill=(0, 0, 0, 140))
shadow = shadow.filter(ImageFilter.GaussianBlur(50))
bg.alpha_composite(Image.composite(shadow, Image.new("RGBA", (S, S), (0, 0, 0, 0)), mask))

d.polygon(left, fill=(8, 105, 130, 255))
d.polygon(right, fill=(6, 78, 100, 255))
d.polygon(top, fill=(103, 232, 249, 255))

# top face highlight edge
d.line(top + [top[0]], fill=(207, 250, 254, 255), width=8, joint="curve")

# subtle horizontal "data lines" on left face
for i in range(3):
    yy = cy + h + 55 + i * 55
    d.line([(cx - w + 55, yy), (cx - 55, yy + 25)], fill=(103, 232, 249, 90), width=7)

img.alpha_composite(bg)
img.save("src-tauri/icon-src.png")
print("ok")
