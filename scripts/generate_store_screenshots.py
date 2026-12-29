#!/usr/bin/env python3
"""
Generates real App Store Connect 6.7"/6.9" iPhone screenshots (1290x2796 RGB, zero alpha)
in Turkish (store_assets/screenshots/tr/) and English (store_assets/screenshots/en/)
by framing REAL captured Rota38 iPhone screenshots inside sleek iPhone titanium bezels
with high-contrast Apple App Store headline typography.
"""

from pathlib import Path
from typing import List, Tuple
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT_ROOT = ROOT / "store_assets" / "screenshots"
W, H = 1290, 2796

FONT_BOLD = [
    r"C:\Windows\Fonts\segoeuib.ttf",
    r"C:\Windows\Fonts\arialbd.ttf",
    "/System/Library/Fonts/SFNS.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]
FONT_REG = [
    r"C:\Windows\Fonts\segoeui.ttf",
    r"C:\Windows\Fonts\arial.ttf",
    "/System/Library/Fonts/SFNS.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
]


def load_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    for p in (FONT_BOLD if bold else FONT_REG):
        if Path(p).exists():
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


def build_gradient_bg(top_rgb: Tuple[int, int, int], bot_rgb: Tuple[int, int, int]) -> Image.Image:
    img = Image.new("RGB", (W, H), top_rgb)
    px = img.load()
    for y in range(H):
        t = y / max(1, H - 1)
        c = (
            int(top_rgb[0] * (1 - t) + bot_rgb[0] * t),
            int(top_rgb[1] * (1 - t) + bot_rgb[1] * t),
            int(top_rgb[2] * (1 - t) + bot_rgb[2] * t),
        )
        for x in range(W):
            px[x, y] = c
    return img


def render_slide(
    src_shot: Path,
    out_path: Path,
    top_rgb: Tuple[int, int, int],
    bot_rgb: Tuple[int, int, int],
    text_rgb: Tuple[int, int, int],
    sub_rgb: Tuple[int, int, int],
    badge_text: str,
    title_lines: List[str],
    subtitle: str,
) -> None:
    canvas = build_gradient_bg(top_rgb, bot_rgb)
    d = ImageDraw.Draw(canvas)

    # Top pill badge
    f_badge = load_font(34, bold=True)
    bb = d.textbbox((0, 0), badge_text, font=f_badge)
    bw = bb[2] - bb[0] + 64
    bh = 68
    bx0 = (W - bw) // 2
    by0 = 104
    d.rounded_rectangle([bx0, by0, bx0 + bw, by0 + bh], radius=34, fill=(255, 179, 0))
    d.text((bx0 + 32, by0 + 13), badge_text, font=f_badge, fill=(11, 13, 18))

    # Crisp headline lines
    f_h1 = load_font(82, bold=True)
    y = by0 + bh + 44
    for line in title_lines:
        lb = d.textbbox((0, 0), line, font=f_h1)
        lw = lb[2] - lb[0]
        d.text(((W - lw) // 2, y), line, font=f_h1, fill=text_rgb)
        y += 96

    # Subtitle
    f_sub = load_font(40, bold=False)
    sb = d.textbbox((0, 0), subtitle, font=f_sub)
    sw = sb[2] - sb[0]
    d.text(((W - sw) // 2, y + 12), subtitle, font=f_sub, fill=sub_rgb)

    # Sleek iPhone frame holding REAL captured screenshot
    phone_top = 560
    phone_w = 1016
    phone_h = H - phone_top - 72
    px0 = (W - phone_w) // 2
    py0 = phone_top
    px1 = px0 + phone_w
    py1 = py0 + phone_h

    # Soft shadow + titanium outer bezel
    d.rounded_rectangle([px0 + 14, py0 + 24, px1 + 14, py1 + 24], radius=128, fill=(8, 12, 24))
    d.rounded_rectangle([px0, py0, px1, py1], radius=124, fill=(22, 26, 36), outline=(105, 118, 148), width=6)

    # Inner screen viewport
    pad = 24
    sx0, sy0, sx1, sy1 = px0 + pad, py0 + pad, px1 - pad, py1 - pad
    sw_in = sx1 - sx0
    sh_in = sy1 - sy0

    with Image.open(src_shot) as raw_shot:
        shot = raw_shot.convert("RGB")
        # Aspect-fill cleanly without distortion
        src_ratio = shot.width / shot.height
        dst_ratio = sw_in / sh_in
        if src_ratio > dst_ratio:
            new_h = sh_in
            new_w = int(round(new_h * src_ratio))
        else:
            new_w = sw_in
            new_h = int(round(new_w / src_ratio))
        resized = shot.resize((new_w, new_h), Image.Resampling.LANCZOS)
        left = max(0, (new_w - sw_in) // 2)
        cropped = resized.crop((left, 0, left + sw_in, sh_in))

    mask = Image.new("L", (sw_in, sh_in), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, sw_in - 1, sh_in - 1], radius=102, fill=255)
    canvas.paste(cropped, (sx0, sy0), mask)

    assert canvas.mode == "RGB" and canvas.size == (W, H)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path, format="PNG", optimize=True)
    print(f"OK {out_path.relative_to(ROOT)} ({W}x{H} RGB)")


def main() -> None:
    evidence_dir = Path(
        r"C:\Users\Taha\.gemini\antigravity\brain\fe248525-6fa4-4528-993b-a5ef03c681c4\browser_evidence\72fc9e27-a71c-4b70-9a6c-73cc22e0e88a"
    )
    shot_radar = evidence_dir / "final_step_109.png"
    shot_detail = evidence_dir / "final_step_136.png"
    shot_culture = evidence_dir / "final_step_150.png"

    slides_tr = [
        (
            "01_canli_radar.png",
            shot_radar,
            (236, 244, 255),
            (214, 229, 250),
            (13, 18, 34),
            (58, 69, 92),
            "ROTA38 · KAYSERİ",
            ["En Yakın Tramvay &", "Otobüs Canlı Radarı"],
            "T1–T4 Kayseray ve 400+ hat saniyeler içinde cebinde",
        ),
        (
            "02_akilli_rota_alarm.png",
            shot_detail,
            (11, 18, 40),
            (24, 38, 82),
            (248, 250, 255),
            (196, 212, 248),
            "AKILLI AKTARMA & ÇIKIŞ PLANI",
            ["Kaçta Çıkacağını", "Saniyesinde Hesapla"],
            "Yürüme süresi, aktarma bekleme dakikası ve 3B Erciyes sahnesi",
        ),
        (
            "03_kayseri_kultur_rehber.png",
            shot_culture,
            (255, 247, 232),
            (252, 232, 194),
            (24, 20, 14),
            (92, 74, 48),
            "KAYSERİ & ERCİYES KEŞİF",
            ["14 Tarihi Anıt &", "462 Kart38 Noktası"],
            "Erciyes Dağı, Hunat, Kale, fakülteler ve şehir pasaportu",
        ),
    ]

    slides_en = [
        (
            "01_live_radar.png",
            shot_radar,
            (236, 244, 255),
            (214, 229, 250),
            (13, 18, 34),
            (58, 69, 92),
            "ROTA38 · KAYSERI",
            ["Live Nearest Tram &", "Bus Arrivals Radar"],
            "Kayseray T1–T4 trams and 400+ bus lines updated live",
        ),
        (
            "02_smart_commute.png",
            shot_detail,
            (11, 18, 40),
            (24, 38, 82),
            (248, 250, 255),
            (196, 212, 248),
            "SMART TRANSFERS & TIMING",
            ["Exact Door-to-Door", "Leave & Transfer Times"],
            "Walk times, transfer countdowns, and 3D Mount Erciyes view",
        ),
        (
            "03_kayseri_heritage.png",
            shot_culture,
            (255, 247, 232),
            (252, 232, 194),
            (24, 20, 14),
            (92, 74, 48),
            "EXPLORE KAYSERI & ERCIYES",
            ["14 Historic Landmarks", "& 462 Kart38 Points"],
            "Mount Erciyes, Castle, University campus gates & city passport",
        ),
    ]

    for fname, src, c1, c2, tc, sc, badge, lines, sub in slides_tr:
        render_slide(src, OUT_ROOT / "tr" / fname, c1, c2, tc, sc, badge, lines, sub)
    for fname, src, c1, c2, tc, sc, badge, lines, sub in slides_en:
        render_slide(src, OUT_ROOT / "en" / fname, c1, c2, tc, sc, badge, lines, sub)


if __name__ == "__main__":
    main()
