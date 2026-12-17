#!/usr/bin/env python3
"""Render homepage snapshots from the published ADM0 GeoJSON files.

Run with Python's isolated mode: python -I -B scripts/render_home_snapshots.py
Requires the already-installed Pillow (with WebP) and pyproj. Coordinates,
feature order, and political view come directly from the published data.
"""
import hashlib
import json
import math
from pathlib import Path

from PIL import Image, ImageDraw, features
from pyproj import Transformer

SOURCE = Path('D:/GTAmap_v1.1_publish/data/web')
OUTPUT = Path('Z:/全球行政区划数据/GTAmap_UI精简_20261217/cloudflare-ui/assets/img')
YEARS = (2000, 2010, 2020, 2025)
WIDTH, HEIGHT, SCALE = 768, 360, 3
BACKGROUND = '#f3f5ee'
BORDER = '#718b80'
PALETTE = ('#a8c9b4', '#b9cdb0', '#a9c9c1', '#c6d1af',
           '#b8d3c6', '#c8d3bd', '#a7c2ae', '#c1ceae',
           '#b1c6bf', '#c7d4c3', '#b7cba5', '#b4d0bb')
TRANSFORMER = Transformer.from_crs('EPSG:4326', '+proj=eqearth +lon_0=0 +datum=WGS84 +units=m +no_defs', always_xy=True)
XMAX = TRANSFORMER.transform(180, 0)[0]
YMAX = TRANSFORMER.transform(0, 90)[1]
# Preserve the projection's aspect ratio, with a small consistent margin.
PPM = min((WIDTH - 12) / (2 * XMAX), (HEIGHT - 12) / (2 * YMAX)) * SCALE


def point(lon, lat):
    if not (-180.000001 <= lon <= 180.000001 and -90.000001 <= lat <= 90.000001):
        raise ValueError('Coordinate outside WGS84 domain')
    x, y = TRANSFORMER.transform(max(-180, min(180, lon)), max(-90, min(90, lat)))
    if not math.isfinite(x) or not math.isfinite(y):
        raise ValueError('Invalid projected coordinate')
    return (round(WIDTH * SCALE / 2 + x * PPM), round(HEIGHT * SCALE / 2 - y * PPM))


def segments(ring):
    """Project densified source edges; mark artificial seam/pole closures."""
    for a, b in zip(ring, ring[1:]):
        x1, y1 = a[:2]
        x2, y2 = b[:2]
        pole = y1 == -90 and y2 == -90
        seam = abs(x1) == 180 and x1 == x2
        if abs(x2 - x1) > 180 and not pole:
            raise ValueError('Unexpected antimeridian crossing; inspect source geometry')
        n = max(1, math.ceil(max(abs(x2-x1), abs(y2-y1)) / 2))
        pts = [point(x1 + (x2-x1)*i/n, y1 + (y2-y1)*i/n) for i in range(n+1)]
        yield pts, not (pole or seam)


def ring_data(ring):
    edges = list(segments(ring))
    points = [p for edge, _ in edges for p in edge[:-1]]
    if edges:
        points.append(edges[-1][0][-1])
    return points, edges


def load_source(year):
    if year not in YEARS:
        raise ValueError('Unsupported snapshot year')
    source = SOURCE / ('global_adm0_%d.geojson' % year)
    raw = source.read_bytes()
    data = json.loads(raw)
    if not isinstance(data, dict) or data.get('type') != 'FeatureCollection':
        raise ValueError('Expected a GeoJSON FeatureCollection')
    collection = data.get('features')
    if not isinstance(collection, list) or not collection:
        raise ValueError('Expected non-empty GeoJSON features')
    for feature in collection:
        if not isinstance(feature, dict) or feature.get('type') != 'Feature':
            raise ValueError('Expected GeoJSON Feature')
        geometry = feature.get('geometry')
        properties = feature.get('properties')
        if not isinstance(geometry, dict) or geometry.get('type') not in ('Polygon', 'MultiPolygon'):
            raise ValueError('Unsupported or missing geometry')
        if not isinstance(geometry.get('coordinates'), list):
            raise ValueError('Missing geometry coordinates')
        key = properties.get('iso3') or properties.get('unit_id') if isinstance(properties, dict) else None
        if not isinstance(key, str) or not key:
            raise ValueError('Missing stable feature identifier')
    return source, raw, data


def render(year):
    source, raw, data = load_source(year)
    image = Image.new('RGB', (WIDTH * SCALE, HEIGHT * SCALE), BACKGROUND)
    draw = ImageDraw.Draw(image)
    polygon_count = hole_count = 0
    for feature in data['features']:
        geometry = feature.get('geometry')
        if not geometry:
            continue
        kind = geometry['type']
        if kind not in ('Polygon', 'MultiPolygon'):
            raise ValueError('Unexpected geometry type: ' + kind)
        polygons = [geometry['coordinates']] if kind == 'Polygon' else geometry['coordinates']
        key = feature.get('properties', {}).get('iso3') or feature.get('properties', {}).get('unit_id')
        if not key:
            raise ValueError('Missing stable feature identifier')
        color = PALETTE[int.from_bytes(hashlib.sha256(key.encode('utf-8')).digest()[:4], 'big') % len(PALETTE)]
        for polygon in polygons:
            if not polygon:
                continue
            rings = [ring_data(ring) for ring in polygon if len(ring) >= 4]
            if not rings:
                continue
            polygon_count += 1
            hole_count += len(rings) - 1
            outer = rings[0][0]
            if len(rings) == 1:
                draw.polygon(outer, fill=color)
            else:
                # A per-polygon mask preserves other features beneath holes.
                xs, ys = zip(*outer)
                left, top = max(0, min(xs)), max(0, min(ys))
                right, bottom = min(image.width-1, max(xs)), min(image.height-1, max(ys))
                if right >= left and bottom >= top:
                    mask = Image.new('L', (right-left+1, bottom-top+1), 0)
                    md = ImageDraw.Draw(mask)
                    for i, (points, _) in enumerate(rings):
                        md.polygon([(x-left, y-top) for x, y in points], fill=255 if i == 0 else 0)
                    image.paste(color, (left, top, right+1, bottom+1), mask)
            for _, edges in rings:
                for edge, visible in edges:
                    if visible:
                        draw.line(edge, fill=BORDER, width=2)
    image = image.resize((WIDTH, HEIGHT), Image.Resampling.LANCZOS)
    target = OUTPUT / ('history-world-%d.webp' % year)
    image.save(target, 'WEBP', quality=84, method=6)
    with Image.open(target) as check:
        check.load()
        if check.format != 'WEBP' or check.size != (WIDTH, HEIGHT):
            raise ValueError('Output verification failed')
    print('%d features=%d polygons=%d holes=%d bytes=%d source_sha256=%s' %
          (year, len(data['features']), polygon_count, hole_count, target.stat().st_size, hashlib.sha256(raw).hexdigest()))
    return target.stat().st_size


if __name__ == '__main__':
    if not features.check('webp'):
        raise RuntimeError('Pillow WebP support is required')
    total = sum(render(year) for year in YEARS)
    print('total_bytes=%d; projection=Equal Earth; dimensions=768x360' % total)
