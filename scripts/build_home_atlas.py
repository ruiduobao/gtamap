#!/usr/bin/env python3
"""Render a Natural Earth land illustration in Equal Earth projection.

From a trusted directory, for example:
  python -I scripts/build_home_atlas.py --input /path/ne_110m_land.zip --output /path/atlas-2025.webp

Requires Pillow (WebP), pyshp and pyproj (PROJ). Byte-identical output depends
on the versions of these packages and libwebp. The input is never extracted.
"""
import argparse
import hashlib
import io
import math
import os
from pathlib import Path
import tempfile
import zipfile

from PIL import Image, ImageDraw, features
import pyproj
import shapefile

EXPECTED_SHA256 = "1926c621afd6ac67c3f36639bb1236134a48d82226dc675d3e3df53d02d2a3de"
WIDTH, HEIGHT, SCALE = 1440, 1040, 3
BACKGROUND, LAND, COAST = "#f2f0e4", "#c5d7cc", "#728e82"
GRID, FRAME = "#d0cec1", "#b8b9aa"
LEFT, TOP, RIGHT, BOTTOM = 39, 22, 1401, 1018
PROJECTION = "+proj=eqearth +lon_0=0 +datum=WGS84 +units=m +no_defs"
TRANSFORMER = pyproj.Transformer.from_crs("EPSG:4326", PROJECTION, always_xy=True)
# Equal Earth reaches its maximum horizontal extent at the equator, and its
# maximum vertical extent at either pole. The same scale is applied to both axes.
XMAX, _ = TRANSFORMER.transform(180, 0)
_, YMAX = TRANSFORMER.transform(0, 90)
PIXELS_PER_METRE = min((RIGHT - LEFT) / (2 * XMAX), (BOTTOM - TOP) / (2 * YMAX))
CENTER_X, CENTER_Y = (LEFT + RIGHT) / 2, (TOP + BOTTOM) / 2


def point(lon, lat):
    # The source has tiny floating-point excursions outside the valid domain.
    lon, lat = max(-180, min(180, lon)), max(-90, min(90, lat))
    x, y = TRANSFORMER.transform(lon, lat)
    if not (math.isfinite(x) and math.isfinite(y)):
        raise ValueError("Invalid projected coordinate")
    return (round((CENTER_X + x * PIXELS_PER_METRE) * SCALE),
            round((CENTER_Y - y * PIXELS_PER_METRE) * SCALE))


def densify(ring):
    """Interpolate along source-coordinate segments before projecting curves.

    The fixed Natural Earth land file is already cut at +/-180. Its sole
    >180-degree segment joins the two sides along the South Pole; preserve
    that closure across the full pole rather than wrapping it across the map.
    Reject unexpected crossings instead of silently drawing incorrect land.
    """
    result = []
    for a, b in zip(ring, ring[1:]):
        lon1, lat1 = max(-180, min(180, a[0])), max(-90, min(90, a[1]))
        lon2, lat2 = max(-180, min(180, b[0])), max(-90, min(90, b[1]))
        if abs(lon2 - lon1) > 180 and not (lat1 == -90 and lat2 == -90):
            raise ValueError("Unexpected antimeridian crossing in source ring")
        steps = max(1, math.ceil(max(abs(lon2 - lon1), abs(lat2 - lat1))))
        result.extend((lon1 + (lon2 - lon1) * i / steps,
                       lat1 + (lat2 - lat1) * i / steps) for i in range(steps))
    result.append((max(-180, min(180, ring[-1][0])), max(-90, min(90, ring[-1][1]))))
    return result


def draw_coast(draw, ring):
    # Source polygon closures along the dateline and South Pole are clipping
    # edges, not coastlines. Fill them but do not stroke them as coastlines.
    for a, b in zip(ring, ring[1:]):
        polar = a[1] == -90 and b[1] == -90
        dateline = abs(a[0]) == 180 and a[0] == b[0]
        if not (polar or dateline):
            draw.line([point(*a), point(*b)], fill=COAST, width=2 * SCALE)


def render(source, destination):
    if source.resolve() == destination.resolve() or (destination.exists() and os.path.samefile(source, destination)):
        raise ValueError("Input and output must be different files")
    data = source.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    if digest != EXPECTED_SHA256:
        raise ValueError(f"Unexpected input SHA-256: {digest}")
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        version = archive.read("ne_110m_land.VERSION.txt").decode("ascii").strip()
        if version != "4.1.0":
            raise ValueError(f"Unexpected Natural Earth version: {version}")
        reader = shapefile.Reader(shp=io.BytesIO(archive.read("ne_110m_land.shp")),
                                  shx=io.BytesIO(archive.read("ne_110m_land.shx")))
        image = Image.new("RGB", (WIDTH * SCALE, HEIGHT * SCALE), BACKGROUND)
        draw = ImageDraw.Draw(image)
        for lon in range(-180, 181, 30):
            draw.line([point(lon, lat) for lat in range(-90, 91)], fill=GRID, width=SCALE)
        for lat in range(-60, 90, 30):
            draw.line([point(lon, lat) for lon in range(-180, 181)], fill=GRID, width=SCALE)
        mask = Image.new("L", image.size, 0)
        mask_draw = ImageDraw.Draw(mask)
        outlines = []
        for shape in reader.shapes():
            geometry = shape.__geo_interface__
            polygons = [geometry["coordinates"]] if geometry["type"] == "Polygon" else geometry["coordinates"]
            for polygon in polygons:
                for index, ring in enumerate(polygon):
                    if len(ring) >= 3:
                        dense = densify(ring)
                        mask_draw.polygon([point(*p) for p in dense], fill=255 if index == 0 else 0)
                        outlines.append(dense)
        image.paste(LAND, mask=mask)
        draw = ImageDraw.Draw(image)
        for ring in outlines:
            draw_coast(draw, ring)
        draw.rectangle((LEFT * SCALE, TOP * SCALE, RIGHT * SCALE, BOTTOM * SCALE), outline=FRAME, width=SCALE)
        image = image.resize((WIDTH, HEIGHT), Image.Resampling.LANCZOS)

    # The temporary file is in the output directory so os.replace is atomic on
    # the same filesystem. A failed encode or validation leaves the old file.
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(prefix=".atlas-", suffix=".webp", dir=destination.parent, delete=False) as stream:
            temporary = Path(stream.name)
            image.save(stream, "WEBP", lossless=True, method=6, exact=True)
            stream.flush()
            os.fsync(stream.fileno())
        with Image.open(temporary) as check:
            check.load()
            if check.format != "WEBP" or check.size != (WIDTH, HEIGHT):
                raise ValueError("Encoded image failed validation")
        result = temporary.read_bytes()
        os.replace(temporary, destination)
        temporary = None
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)
    print(f"Input SHA-256: {digest}; Natural Earth {version}")
    print(f"Output: {destination}; {WIDTH}x{HEIGHT}; {len(result)} bytes; SHA-256 {hashlib.sha256(result).hexdigest()}")
    print(f"Equal Earth WGS84, central meridian 0; uniform scale {PIXELS_PER_METRE:.12g} px/m")
    print(f"Pillow {Image.__version__}; libwebp {features.version('webp')}; pyshp {shapefile.__version__}; pyproj {pyproj.__version__}; PROJ {pyproj.proj_version_str}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, required=True, help="Path to the original Natural Earth ZIP")
    parser.add_argument("--output", type=Path, required=True, help="Destination WebP path")
    args = parser.parse_args()
    render(args.input, args.output)
