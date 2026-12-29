#!/usr/bin/env python3
"""
Generates App Store compliant iOS assets for Rota38:
- ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png
  (STRICTLY 1024x1024 RGB, NO alpha channel — mandatory for altool / App Store Connect!)
- client/public/apple-touch-icon.png (180x180 RGB)
- ios/App/App/Assets.xcassets/Splash.imageset/splash-2732x2732*.png
  (Warm Daylight #F5F6F8 branded launch screens matching Rota38 Light default!)
"""

from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
APPICON_PATH = ROOT / "ios" / "App" / "App" / "Assets.xcassets" / "AppIcon.appiconset" / "AppIcon-512@2x.png"
TOUCH_ICON_PATH = ROOT / "client" / "public" / "apple-touch-icon.png"
SPLASH_DIR = ROOT / "ios" / "App" / "App" / "Assets.xcassets" / "Splash.imageset"

FONT_CANDIDATES = [
    r"C:\Windows\Fonts\segoeuib.ttf",
    r"C:\Windows\Fonts\arialbd.ttf",
    "/System/Library/Fonts/SFNS.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]


def load_bold(size: int) -> ImageFont.FreeTypeFont:
    for p in FONT_CANDIDATES:
        if Path(p).exists():
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


def draw_rota38_icon(size: int = 1024) -> Image.Image:
    scale = 2
    w = size * scale
    h = size * scale

    # Smooth luminous Midnight-Sapphire -> Royal Indigo vertical gradient (zero alpha!)
    bg = Image.new("RGB", (w, h), (13, 21, 46))
    px = bg.load()
    for y in range(h):
        t = y / max(1, h - 1)
        r = int(12 + 20 * (1 - t) + 18 * t)
        g = int(20 + 34 * (1 - t) + 12 * t)
        b = int(52 + 64 * (1 - t) + 16 * t)
        for x in range(w):
            px[x, y] = (r, g, b)

    ov = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    cx, cy = w // 2, h // 2

    # Warm Erciyes sunset radial halo behind peak
    for rad, alpha in [(int(w * 0.44), 26), (int(w * 0.35), 42), (int(w * 0.26), 60)]:
        d.ellipse(
            [cx - rad, cy - rad - int(w * 0.04), cx + rad, cy + rad - int(w * 0.04)],
            fill=(255, 190, 42, alpha),
        )

    # Stylized Mount Erciyes twin-peak silhouette along the lower horizon
    base_y = int(h * 0.78)
    mtn_pts = [
        (0, h),
        (0, base_y),
        (int(w * 0.16), int(h * 0.62)),
        (int(w * 0.30), int(h * 0.68)),
        (int(w * 0.50), int(h * 0.46)),
        (int(w * 0.68), int(h * 0.64)),
        (int(w * 0.84), int(h * 0.58)),
        (w, int(h * 0.72)),
        (w, h),
    ]
    d.polygon(mtn_pts, fill=(19, 31, 66, 235))

    # Snow cap glint on Erciyes main peak
    snow_pts = [
        (int(w * 0.50), int(h * 0.46)),
        (int(w * 0.415), int(h * 0.555)),
        (int(w * 0.465), int(h * 0.535)),
        (int(w * 0.505), int(h * 0.565)),
        (int(w * 0.545), int(h * 0.535)),
        (int(w * 0.585), int(h * 0.55)),
    ]
    d.polygon(snow_pts, fill=(235, 244, 255, 195))

    # Vivid Kayseray transit ribbon swooping cleanly under the emblem
    rail_y = int(h * 0.81)
    d.rounded_rectangle(
        [int(w * 0.12), rail_y - 26, int(w * 0.88), rail_y + 26],
        radius=26,
        fill=(255, 179, 0, 240),
    )
    # Four Kayseray line jewels (T1 red, T2 blue, T3 green, T4 amber-orange)
    dot_colors = [(217, 32, 39, 255), (37, 99, 235, 255), (22, 163, 74, 255), (234, 88, 12, 255)]
    for i, col in enumerate(dot_colors):
        dx = int(w * (0.24 + i * 0.173))
        d.ellipse([dx - 34, rail_y - 34, dx + 34, rail_y + 34], fill=(255, 255, 255, 255))
        d.ellipse([dx - 23, rail_y - 23, dx + 23, rail_y + 23], fill=col)

    # Central tactile Erciyes Gold "38" medallion
    badge_r = int(w * 0.255)
    bcy = int(h * 0.41)
    # Soft drop shadow
    d.ellipse(
        [cx - badge_r, bcy - badge_r + 22, cx + badge_r, bcy + badge_r + 22],
        fill=(6, 10, 24, 150),
    )
    # Outer white glass ring
    d.ellipse(
        [cx - badge_r - 14, bcy - badge_r - 14, cx + badge_r + 14, bcy + badge_r + 14],
        fill=(255, 255, 255, 58),
    )
    # Main Erciyes Amber circle
    d.ellipse(
        [cx - badge_r, bcy - badge_r, cx + badge_r, bcy + badge_r],
        fill=(255, 184, 18, 255),
        outline=(255, 232, 148, 255),
        width=12,
    )

    # Crisp centered "38" numeral
    font_38 = load_bold(int(w * 0.27))
    txt = "38"
    bb = d.textbbox((0, 0), txt, font=font_38)
    tw, th = bb[2] - bb[0], bb[3] - bb[1]
    d.text((cx - tw // 2 - bb[0], bcy - th // 2 - bb[1] - 4), txt, font=font_38, fill=(11, 15, 28, 255))

    comp = Image.alpha_composite(bg.convert("RGBA"), ov).convert("RGB")
    return comp.resize((size, size), Image.Resampling.LANCZOS)


def draw_splash(size: int = 1366) -> Image.Image:
    # Warm Architectural Daylight splash screen matching Rota38 Light default!
    img = Image.new("RGB", (size, size), (245, 246, 248))
    emblem = draw_rota38_icon(260)
    # Round corners for splash emblem
    mask = Image.new("L", (260, 260), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, 259, 259], radius=60, fill=255)
    pos = ((size - 260) // 2, (size - 260) // 2 - 42)
    img.paste(emblem, pos, mask)

    d = ImageDraw.Draw(img)
    f_title = load_bold(54)
    title = "Rota38"
    bb = d.textbbox((0, 0), title, font=f_title)
    d.text(((size - (bb[2] - bb[0])) // 2, pos[1] + 286), title, font=f_title, fill=(13, 16, 22))
    return img


def main() -> None:
    icon = draw_rota38_icon(1024)
    assert icon.mode == "RGB" and icon.size == (1024, 1024)

    APPICON_PATH.parent.mkdir(parents=True, exist_ok=True)
    icon.save(APPICON_PATH, format="PNG", optimize=True)

    TOUCH_ICON_PATH.parent.mkdir(parents=True, exist_ok=True)
    icon.resize((180, 180), Image.Resampling.LANCZOS).save(TOUCH_ICON_PATH, format="PNG", optimize=True)

    with Image.open(APPICON_PATH) as chk:
        assert chk.mode == "RGB" and chk.size == (1024, 1024)
        print(f"OK AppIcon verified: {APPICON_PATH} ({chk.size[0]}x{chk.size[1]}, mode={chk.mode}, alpha=False)")

    if SPLASH_DIR.exists():
        splash = draw_splash(1366)
        for name in ("splash-2732x2732.png", "splash-2732x2732-1.png", "splash-2732x2732-2.png"):
            splash.save(SPLASH_DIR / name, format="PNG", optimize=True)
        print(f"OK Splash screens updated in {SPLASH_DIR}")


if __name__ == "__main__":
    main()
