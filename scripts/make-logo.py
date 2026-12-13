# Builds assets/ (sidebar wordmark + app icons) from ArRaiWa.png. Run: npm run logo
import sys
from PIL import Image, ImageFilter, ImageChops, ImageDraw
src, out = sys.argv[1], sys.argv[2]
g = Image.open(src).convert("L")
ink = g.point(lambda v: 255 - v)                       # ink -> alpha
ink = ink.point(lambda v: 255 if v > 60 else 0)
ink = ink.crop(ink.getbbox())
print("cropped", ink.size)
ink = ink.filter(ImageFilter.MaxFilter(9)).filter(ImageFilter.GaussianBlur(1.2))  # thicken + smooth
pad = 20
w, h = ink.size
alpha = Image.new("L", (w + 2*pad, h + 2*pad), 0); alpha.paste(ink, (pad, pad))
def colored(rgb):
    im = Image.new("RGBA", alpha.size, rgb + (0,)); im.putalpha(alpha); return im
colored((244, 244, 245)).save(f"{out}/logo-light.png")   # for dark UI
colored((9, 9, 11)).save(f"{out}/logo-dark.png")         # for light backgrounds
# square app icon: wordmark in white on dark rounded square
S = 1024
icon = Image.new("RGBA", (S, S), (0, 0, 0, 0))
mask = Image.new("L", (S, S), 0); ImageDraw.Draw(mask).rounded_rectangle((0, 0, S-1, S-1), radius=200, fill=255)
bg = Image.new("RGBA", (S, S), (255, 255, 255, 255)); icon.paste(bg, (0, 0), mask)
mark = Image.new("RGBA", (w, h), (9, 9, 11, 0)); m = ink.filter(ImageFilter.MaxFilter(3)); mark.putalpha(m)
tw = int(S * 0.84); th = int(h * tw / w)
mark = mark.resize((tw, th), Image.LANCZOS)
icon.alpha_composite(mark, ((S - tw)//2, (S - th)//2))
icon.save(f"{out}/icon.png")
icon.save(f"{out}/icon.ico", sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])
