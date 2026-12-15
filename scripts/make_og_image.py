#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""make_og_image.py — 生成社交分享卡片主视觉 assets/img/og-cover.png（1200x630）。

用途：og:image / twitter:image。纯 Pillow 绘制，无外部素材依赖，
字体优先使用系统 CJK 字体（Windows 微软雅黑 / 等线等，跨平台可用 --font 显式指定）；
无可用 CJK 字体时退化为跨平台拉丁字体的清晰英文文案，仍无字体时用 Pillow 内置字体。
统计口径：优先读取仓库 data/stats.json 的 GTAmap v1.1 字段；
缺省为 244 国家/地区包、四锚点年 2000/2010/2020/2025、20,006 条事件。

用法：python scripts/make_og_image.py [--output PATH] [--font PATH]
输出：<仓库根>/assets/img/og-cover.png（PNG 优化）
"""
import argparse
import hashlib
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

from PIL import Image, ImageDraw, ImageFont

OUT_DIR = os.path.join(ROOT, "assets", "img")
OUT = os.path.join(OUT_DIR, "og-cover.png")
STATS_PATH = os.path.join(ROOT, "data", "stats.json")

W, H = 1200, 630
BRAND = (11, 107, 107)
BRAND_DEEP = (7, 84, 84)
INK = (233, 240, 246)
MUTED = (168, 196, 199)
ACCENT = (232, 163, 61)

GRID = (42, 108, 108)
SEP = (66, 124, 124)
BADGE_FILL = (255, 255, 255)
BADGE_OUTLINE = (220, 238, 238)
BADGE_TEXT = BRAND_DEEP

CJK_FONT_CANDIDATES = [
    r"C:\Windows\Fonts\msyhbd.ttc",
    r"C:\Windows\Fonts\msyh.ttc",
    r"C:\Windows\Fonts\simhei.ttf",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
    "/System/Library/Fonts/PingFang.ttc",
    "/System/Library/Fonts/STHeiti Medium.ttc",
]
LATIN_FONT_CANDIDATES = [
    r"C:\Windows\Fonts\segoeuib.ttf",
    r"C:\Windows\Fonts\arialbd.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    "/System/Library/Fonts/Helvetica.ttc",
    "/Library/Fonts/Arial Bold.ttf",
]

DEFAULT_STATS = {
    "country_zips": 244,
    "events_total": 20006,
    "anchors": [2000, 2010, 2020, 2025],
}


def load_stats():
    """Read the public v1.1 stats when present; fall back to the release constants."""
    data = {}
    try:
        with open(STATS_PATH, encoding="utf-8") as fh:
            loaded = json.load(fh)
        if isinstance(loaded, dict):
            data = loaded
    except (OSError, ValueError):
        pass

    anchors = []
    raw_anchors = data.get("anchors")
    if isinstance(raw_anchors, list):
        anchors = [v for v in raw_anchors if isinstance(v, int) and not isinstance(v, bool)]
    if not anchors:
        anchors = list(DEFAULT_STATS["anchors"])

    def _nonnegative_int(name):
        value = data.get(name)
        if isinstance(value, int) and not isinstance(value, bool) and value >= 0:
            return value
        return DEFAULT_STATS[name]

    return {
        "country_zips": _nonnegative_int("country_zips"),
        "events_total": _nonnegative_int("events_total"),
        "anchors": anchors,
    }


def resolve_font(explicit):
    """Return (font_path, has_cjk). Explicit --font is treated as CJK-capable."""
    if explicit:
        if not os.path.isfile(explicit):
            raise SystemExit(f"error: --font not found: {explicit}")
        return explicit, True
    for path in CJK_FONT_CANDIDATES:
        if os.path.isfile(path):
            return path, True
    for path in LATIN_FONT_CANDIDATES:
        if os.path.isfile(path):
            return path, False
    return None, False


def make_font_loader(font_path):
    def load_font(size):
        if font_path:
            try:
                return ImageFont.truetype(font_path, size)
            except Exception:
                pass
        return ImageFont.load_default()
    return load_font


def lerp(c1, c2, t):
    return tuple(round(a + (b - a) * t) for a, b in zip(c1, c2))


def main(argv=None):
    parser = argparse.ArgumentParser(description="Render the GTAmap 1200x630 social share image.")
    parser.add_argument("--output", default=OUT, help="output PNG path (default: <repo>/assets/img/og-cover.png)")
    parser.add_argument("--font", default=None, help="explicit TrueType/OpenType font path for cross-platform CJK rendering")
    args = parser.parse_args(argv)

    output = os.path.abspath(os.path.expanduser(args.output))
    font_path, has_cjk = resolve_font(args.font)
    fallback = not has_cjk
    load_font = make_font_loader(font_path)
    stats = load_stats()
    anchors = stats["anchors"]
    anchor_text = " / ".join(str(year) for year in anchors)

    if fallback:
        h1 = "Global Administrative Divisions"
        h2 = f"GTAmap v1.1 · {stats['country_zips']} country/region packages · 2000–2026"
        stat_rows = [
            (str(stats["country_zips"]), "Country/region packages"),
            (str(len(anchors)), "Global anchor years"),
            (f"{stats['events_total']:,}", "Change events"),
        ]
        anchor_line = "Global anchor years / 全球锚点年: " + anchor_text
        note = "Feature provenance · Confidence grades · CN standard cartography"
    else:
        h1 = "全球多年度行政区划数据集"
        h2 = "Global Multi-year Administrative Divisions Dataset"
        stat_rows = [
            (str(stats["country_zips"]), "国家/地区包"),
            (str(len(anchors)), "全球锚点年"),
            (f"{stats['events_total']:,}", "变更事件"),
        ]
        anchor_line = "全球锚点年 / Global anchor years: " + anchor_text
        note = "逐要素溯源 · 置信度分级 · 中国国家制图标准"

    os.makedirs(os.path.dirname(output), exist_ok=True)
    img = Image.new("RGB", (W, H), BRAND)
    d = ImageDraw.Draw(img)

    # 1) 对角/纵向渐变底（品牌绿 → 深绿）
    for y in range(H):
        d.line([(0, y), (W, y)], fill=lerp(BRAND, BRAND_DEEP, y / (H - 1)))

    # 2) 柔光罩，让文字区域更稳
    veil = Image.new("RGB", (W, H), (6, 40, 42))
    img = Image.blend(img, veil, 0.18)
    d = ImageDraw.Draw(img)

    # 3) 经纬网格（RGB 混合色，避免 RGBA 在 RGB 图上变成亮白实线）
    for x in range(0, W + 1, 60):
        d.line([(x, 0), (x, H)], fill=GRID, width=1)
    for y in range(0, H + 1, 60):
        d.line([(0, y), (W, y)], fill=GRID, width=1)

    # 4) 品牌标记（左上白底圆角方块 + 深绿 GTA）
    f_mark = load_font(40)
    d.rounded_rectangle([72, 64, 152, 144], radius=18, fill=BADGE_FILL)
    d.rounded_rectangle([72, 64, 152, 144], radius=18, outline=BADGE_OUTLINE, width=2)
    bbox = d.textbbox((0, 0), "GTA", font=f_mark)
    d.text((112 - (bbox[2] - bbox[0]) / 2, 104 - (bbox[3] - bbox[1]) / 2 - 4), "GTA",
           font=f_mark, fill=BADGE_TEXT)

    f_brand = load_font(46)
    d.text((176, 82), "GTAmap v1.1", font=f_brand, fill=(255, 255, 255))

    # 5) 主标题与副标题
    f_h1 = load_font(64)
    d.text((72, 208), h1, font=f_h1, fill=(255, 255, 255))

    f_h2 = load_font(34)
    d.text((72, 306), h2, font=f_h2, fill=MUTED)

    # 6) 锚点年专行：可读列出 2000 / 2010 / 2020 / 2025
    f_anchor = load_font(24)
    d.text((72, 350), anchor_line, font=f_anchor, fill=ACCENT)

    # 7) 关键数字条
    f_num = load_font(46)
    f_lab = load_font(24)
    x = 72
    for i, (num, lab) in enumerate(stat_rows):
        if i:
            d.line([(x - 26, 404), (x - 26, 482)], fill=SEP, width=2)
        d.text((x, 398), num, font=f_num, fill=ACCENT)
        d.text((x, 456), lab, font=f_lab, fill=MUTED)
        x += max(d.textlength(num, font=f_num), d.textlength(lab, font=f_lab)) + 52

    # 8) 底部条：域名 + 口径声明
    f_foot = load_font(26)
    d.line([(72, 540), (W - 72, 540)], fill=SEP, width=2)
    d.text((72, 560), "gtamapdata.org", font=f_foot, fill=(255, 255, 255))
    f_note = load_font(22)
    d.text((W - 72 - d.textlength(note, font=f_note), 564), note, font=f_note, fill=MUTED)

    img.save(output, "PNG", optimize=True)
    size = os.path.getsize(output)
    digest = hashlib.sha256(open(output, "rb").read()).hexdigest()
    print(f"OK  {output}  ({size:,} B = {size / 1024:.1f} KB)  {img.size[0]}x{img.size[1]}")
    print(f"SHA-256 {digest}  font={font_path or 'Pillow default (English fallback)'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
