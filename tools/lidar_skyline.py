"""Draw the homepage footer skyline from USGS LiDAR.

The view is from Treasure Island's southwest shore (eye about 5 m above the bay),
aimed at the Ferry Building clock tower, so Market Street runs away from the
camera through the middle of the frame.

Input is points.npz from tools/fetch_lidar.py: every LiDAR return in the view
wedge, in true metres east/north of the viewpoint. Projected roof heights are
grouped by footprint before drawing individual facades. Low-rise streets and distant blocks
are divided at the changes in their scanned rooflines. The Bay Bridge is drawn as structure
(towers, cables, deck, hangers), with the Bay Lights on its suspenders.

Requires numpy, scipy and pyproj.

usage: python3 tools/lidar_skyline.py points.npz index.html [preview.svg]
"""
import math
import re
import sys

import numpy as np
from pyproj import Transformer

from skyline_buildings import (
    CELL_DEPTH, GRID_END, GRID_START, draw_buildings, draw_streets, fmt, measure_buildings, patterns, panel,
)

EYE = 5.0
R_EARTH = 6371000.0
COL = 0.0004                 # radians per SVG unit
HALF = math.radians(30)
SHORE_D = 2800               # distance where the bay meets the city

# Depth boundaries (metres), plus the rendering depth and class of each band.
EDGES = [400, 2600, 3150, 3600, 4500, 13000]
BANDS = [(2600, "b-near"), (3050, "b-front"), (3350, "b-1"), (4050, "b-2"), (4500, "b-3")]
FINE = 3                     # building outlines are traced at 1/FINE of a unit
BRIDGE_COLS = 700            # bridge occupies the left of the frame
BRIDGE_DEPTH = 3150          # ...and is nearer than downtown
CROP = (270, 1930)           # columns kept: bridge side span to just past the Transamerica Pyramid
VIEW = (37.8165, -122.3725)  # must match tools/fetch_lidar.py

# Sutro Tower: the scan only catches scattered returns off its open lattice ~10 km
# out, so it's drawn as a simple vector at its measured base. Real dimensions:
# 298 m tall, decks at 85 m and 215 m, three masts splaying out above the top deck.
SUTRO = (37.75523, -122.45277)
SUTRO_H = 298
# True to scale it's a small fork ~10 km out, half hidden behind 555 California.
# Drawn larger (the way it reads in zoomed-in photos) and nudged just clear of it.
SUTRO_SCALE = 1.6
SUTRO_NUDGE = 7              # units to the right
SKY = 14                     # units of sky above the tallest point
WATER = 92                   # units of bay below the shore


def roll(a, w, fn):
    pad = np.pad(a, w // 2, mode="edge")
    return fn(np.lib.stride_tricks.sliding_window_view(pad, w), axis=1)


def clean(y, w=3):
    """Drop rooftop clutter narrower than w columns, then a light median."""
    y = roll(roll(y, w, np.max), w, np.min)     # y is downward, so this is an opening
    return roll(y, 3, np.median)


def rdp(pts, eps):
    pts = np.asarray(pts, float)
    if len(pts) < 3:
        return pts
    a, b = pts[0], pts[-1]
    ab = b - a
    nrm = math.hypot(*ab) or 1.0
    dist = np.abs(ab[0] * (pts[:, 1] - a[1]) - ab[1] * (pts[:, 0] - a[0])) / nrm
    i = int(np.argmax(dist))
    if dist[i] <= eps:
        return np.array([a, b])
    return np.vstack([rdp(pts[: i + 1], eps)[:-1], rdp(pts[i:], eps)])


def project(npz):
    """Keep the nearest roof samples separated in depth until we draw each block."""
    with np.load(npz) as p:
        east, north, z, az = p["east"], p["north"], p["z"], float(p["az"])
    fx, fy = math.sin(az), math.cos(az)
    n = int(round(2 * HALF / COL))
    horizon = np.full((len(BANDS), n * FINE), -np.inf)
    roofs = np.zeros(((GRID_END - GRID_START) // CELL_DEPTH, n), np.float32)
    bridge = []
    to_m = Transformer.from_crs(4326, 3857, always_xy=True)
    vx, vy = to_m.transform(VIEW[1], VIEW[0])
    mx, my = to_m.transform(SUTRO[1], SUTRO[0])
    k = math.cos(math.radians(VIEW[0]))
    se, sn = (mx - vx) * k, (my - vy) * k
    sd = se * fx + sn * fy
    base = []

    # The full wedge contains over 200 million returns. Project it in batches so
    # that the temporary arrays fit in memory even on a laptop.
    for start in range(0, len(z), 2_000_000):
        chunk = slice(start, start + 2_000_000)
        x, y, zz = east[chunk], north[chunk], z[chunk]
        r2 = (x - se) ** 2 + (y - sn) ** 2
        base.append(zz[r2 < 60 ** 2])
        d = x * fx + y * fy
        u = (np.arctan2(x * fy - y * fx, d) + HALF) / COL
        keep = (d > EDGES[0]) & (d < EDGES[-1]) & (u >= CROP[0] - 4) & (u < CROP[1] + 4) & (r2 >= 45 ** 2)
        d, u, zz = d[keep], u[keep], zz[keep]
        v = np.arctan2(zz - EYE - curv(d), d)
        span = (u < BRIDGE_COLS) & (d < BRIDGE_DEPTH)
        on_bridge = span & (zz > 3)
        bridge.append(np.array([a[on_bridge] for a in (u, d, zz)]))
        city = ~span & (d >= GRID_START) & (d < GRID_END) & (zz > 0)
        rows = ((d[city] - GRID_START) / CELL_DEPTH).astype(int)
        np.maximum.at(roofs, (rows, u[city].astype(int)), zz[city])
        b = np.searchsorted(EDGES, d, side="right") - 1
        # Keep the shoreline below the lowest roof slice. Higher returns on
        # tower walls would otherwise create a false parapet across the city.
        land = ~span & (~city | (zz < np.where(d < 3150, 14, 40)))
        np.maximum.at(horizon, (b[land], (u[land] * FINE).astype(int)), v[land])

    sutro = dict(col=(math.atan2(se * fy - sn * fx, sd) + HALF) / COL, d=sd,
                 ground=float(np.percentile(np.concatenate(base), 5)))
    return roofs, horizon, sutro, np.concatenate(bridge, axis=1)


def curv(d):
    return 0.87 * d * d / (2 * R_EARTH)


def reflection(cx, surface, width, length, color="#756e61"):
    """Short broken strokes fade and spread out toward the viewer."""
    rng = np.random.default_rng(round(cx))
    strokes = []
    y = 3
    while y < length:
        t = y / length
        w = width * rng.uniform(.5, 1.95)
        x = cx - w/2 + rng.uniform(-1, 1) * (3 + 9*t)
        strokes.append(f'<path opacity="{.34*(1-t):.2f}" d="M{fmt(x)} {fmt(surface+y)}h{fmt(w)}"/>')
        y += rng.uniform(2.5, 6)
    return f'<g stroke="{color}" stroke-width="1.8" stroke-linecap="round">{"".join(strokes)}</g>'


def draw_water(shore, buildings):
    x0, x1 = CROP
    rng = np.random.default_rng(7)
    waves = []
    for _ in range(65):
        x = rng.uniform(x0, x1)
        y = shore + rng.uniform(4, WATER - 3)
        waves.append(f"M{fmt(x)} {fmt(y)}h{fmt(6 + 50*rng.random()**2)}")
    yield f'<rect class="water" x="{x0}" y="{fmt(shore)}" width="{x1-x0}" height="{WATER}"/>'
    yield f'<path class="wave" d="{"".join(waves)}"/>'
    for b in buildings:
        if b.style == "ferry":
            cx = (b.left + b.right) / 2
            yield reflection(cx, shore, 7, 54)
            # The neon sign is split around the clock tower.
            yield reflection(cx - 34, shore, 23, 29, "#ca7453")
            yield reflection(cx + 44, shore, 25, 32, "#ca7453")


def draw_bridge(bridge, project_y, shore):
    """Fit both sides of the suspension bridge along its depth in the scan."""
    u, d, z = bridge
    order = d.argsort()
    u, d, z = u[order], d[order], z[order]
    depths = np.arange(2010, BRIDGE_DEPTH, 5)
    stats = []
    for a, b in zip(d.searchsorted(depths - 2.5), d.searchsorted(depths + 2.5)):
        height = z[a:b]
        # The upper roadway is the dominant horizontal surface. Exclude
        # higher cable returns when locating the deck and both outer rails.
        road = height[(height > 45) & (height < 84)]
        mode = np.bincount(road.astype(int)).argmax()
        deck = np.abs(height - mode) < 2
        stats.append([*np.percentile(u[a:b][deck], [2, 98]),
                      np.median(height[deck]), np.percentile(height, 99.75)])
    left, right, road, crest = np.array(stats).T
    mid = (left + right) / 2
    axis = np.polyfit(1 / depths, mid, 2)
    width = np.polyfit(1 / depths, (right - left) / 2, 1)
    grade = np.polyfit(depths, road, 2)

    def x(dist, side=0):
        return np.polyval(axis, 1 / dist) + side * np.polyval(width, 1 / dist)

    def deck_y(dist, below=0):
        return project_y(dist, np.polyval(grade, dist) - below)

    # Find the tower tops in the two high clusters. Fit the three sections
    # of cable separately, ignoring lamp posts around the low point.
    peaks = np.flatnonzero(crest > 135)
    towers = [depths[g[np.argmax(crest[g])]] for g in np.split(peaks, np.where(np.diff(peaks) > 1)[0]+1)]
    spans = []
    for start, end in zip([1990, *towers], [*towers, 3300]):
        select = (depths > start+7) & (depths < end-7) & (crest > road+14)
        fit = np.polyfit(depths[select], crest[select], 2)
        spans.append((start, end, fit))

    def point(x0, y0):
        return f"{fmt(x0)} {fmt(y0)}"

    def line(pts):
        return "M" + "L".join(point(*pt) for pt in pts)

    # The deck runs to the right with increasing depth. At a given column,
    # the right-hand edge (+1) is nearer the viewer and carries the lights.
    span_depths = np.linspace(1990, 3300, 81)
    approach_depths = np.linspace(3300, 3780, 31)
    deck_depths = np.concatenate((span_depths, approach_depths[1:]))
    deck_x = x(deck_depths)
    deck_top = [deck_y(t) for t in deck_depths]

    def roadway(cx):
        # Each cable is offset from the centerline. Join the deck at the
        # hanger's screen x, where its projected elevation is different.
        return np.interp(cx, deck_x, deck_top)

    far, near, lights = [], [], []
    for side, parts in ((-1, far), (1, near)):
        cable, hangers = [], []
        for start, end, fit in spans:
            def cable_y(dist):
                return min(deck_y(dist), project_y(dist, np.polyval(fit, dist)))

            if start == towers[-1]:
                # LiDAR loses the cable near the roadway. A single parabola
                # from the tower to the deck avoids a kink at the last return.
                end = 3410
                x0, x1 = x(start, side), x(end, side)
                y0, y1 = cable_y(start), roadway(x1)
                mid = (x0 + x1) / 2
                # Set the end tangent parallel to the deck.
                control = y1 - (x1 - mid) * (roadway(x1 + 1) - y1)
                cable.append(f"M{point(x0, y0)}Q{point(mid, control)} {point(x1, y1)}")
                u = np.linspace(0, 1, 50)
                cable_x = x0 + (x1-x0)*u
                cable_top = (1-u)**2*y0 + 2*(1-u)*u*control + u**2*y1
            else:
                curve = [(x(t, side), cable_y(t)) for t in np.linspace(start, end, 40)]
                cable.append(line(rdp(curve, .2)))
                cable_x, cable_top = zip(*curve)
            # Even spacing in metres foreshortens toward the far tower.
            for t in np.arange(start+11, end-6, 17):
                cx = x(t, side)
                y0, y1 = np.interp(cx, cable_x, cable_top), roadway(cx)
                if cx < CROP[0] or y1 - y0 < 2:
                    continue
                hanger = f"M{point(cx, y0)}V{fmt(y1)}"
                hangers.append(hanger)
                if side == 1:
                    n = max(1, round((y1-y0) / 4.8))
                    dots = "".join(f'<circle cx="{fmt(cx)}" cy="{fmt(y0+(j+.5)*(y1-y0)/n)}" r="1.25"/>'
                                   for j in range(n))
                    lights.append(f"<g>{dots}</g>")
        parts.append(f'<path class="cable" d="{"".join(cable)}"/>')
        parts.append(f'<path class="hanger" d="{"".join(hangers)}"/>')

    steel = []
    for t in towers:
        cx, half = x(t), (x(t, 1)-x(t, -1))/2
        crown = project_y(t, crest[depths == t][0])
        floor = deck_y(t)
        scale = half/11
        # Exaggerate the small perspective drop of the near pier so it
        # stands clear of the shoreline even at narrow display widths.
        surface = shore + 52 * max(0, SHORE_D/t - 1)
        foot = surface-14*scale
        # The twin legs splay toward the bay. X braces follow the two
        # sections above and below the double deck independently.
        def leg(y, side):
            return cx + side * (half + 3*scale*(y-crown)/(foot-crown))

        braces = []
        for a, b, count in ((crown+5*scale, floor, 3), (deck_y(t, 10), foot, 2)):
            levels = np.linspace(a, b, count+1)
            for ya, yb in zip(levels, levels[1:]):
                for side in (-1, 1):
                    braces.append(line([(leg(ya, side), ya), (leg(yb, -side), yb)]))
        steel.append(f'<path class="braces" d="{"".join(braces)}"/>')
        for side in (-1, 1):
            a, b = leg(crown, side), leg(foot, side)
            steel.append(f'<path class="leg" d="M{point(a,crown)}L{point(b,foot)}"/>')
            steel.append(f'<path class="rim" d="M{point(a-1,crown)}L{point(b-1,foot)}"/>')
        for y, w, h in [(crown+1, 13, 4), (foot-5*scale, 15, 4), (foot-1, 18, 10), (surface-6*scale, 24, 6)]:
            steel.append(panel(cx-w*scale, y, 2*w*scale, h*scale))
            steel.append(panel(cx, y, w*scale, h*scale, "#383733", .28))
        steel.append(reflection(cx, surface, 18*scale, 84*scale**2))

    # Paint the approach behind the low blocks of Rincon Hill. The towers
    # and suspended deck remain in front of the distant shoreline.
    approach = []
    for t in (3325, 3490, 3650):
        cx, y = x(t), deck_y(t, 9)
        approach.append(panel(cx-3, y, 6, shore-y))
        approach.append(panel(cx-6, y, 12, 4))

    # Two continuous chords with open diagonal steelwork.
    for parts, grid in ((steel, span_depths), (approach, approach_depths)):
        top = [(x(t), deck_y(t)) for t in grid]
        bottom = [(x(t), deck_y(t, 10)) for t in grid]
        truss = [top[i] if i % 2 else bottom[i] for i in range(len(grid))]
        parts.append(f'<path class="truss" d="{line(truss)}"/>')
        for points in (top, bottom):
            parts.append(f'<path class="chord" d="{line(rdp(points, .15))}"/>')
    lamps = []
    for t in range(2030, 3530, 70):
        cx, y = x(t), deck_y(t)
        lamps.append(f"M{point(cx,y)}v-7q0-2 2-2h1")
    steel.append(f'<path class="lamps" d="{"".join(lamps)}"/>')

    yield 3650, '<g class="bridge">' + "".join(approach) + '</g>'
    yield 3250, ('<g class="bridge"><g class="far-cable">' + "".join(far) + '</g>'
                 + "".join(near) + '<g class="baylights">' + "".join(lights) + '</g>'
                 + "".join(steel) + '</g>')


def main(npz, html_path, preview=None):
    roofs, horizon, sutro, bridge = project(npz)
    buildings = measure_buildings(roofs)

    def elevation(d, z):
        return math.atan2(z - EYE - curv(d), d)

    top_v = max(elevation(b.depth, b.top) for b in buildings)
    y_of = lambda vv: (top_v - vv) / COL + SKY
    shore_y = y_of(-EYE / SHORE_D)
    H = shore_y + WATER
    x0, x1 = CROP

    def sutro_path():
        """Sutro Tower as solid shapes, proportions from a measured elevation drawing
        (metres from the base): three legs pinch in to a waist at 173 m, flare out to
        the wide top platform, then three masts end in thin antennas."""
        dd, g = sutro["d"], sutro["ground"]
        P = lambda x, h: (sutro["col"] + SUTRO_NUDGE + x * SUTRO_SCALE / dd / COL,
                          y_of(math.atan2(g + h * SUTRO_SCALE - EYE - curv(dd), dd)))
        polys = []

        def member(pts):                       # centreline [(x, h, width)] -> polygon
            left = [(x - w / 2, h) for x, h, w in pts]
            right = [(x + w / 2, h) for x, h, w in reversed(pts)]
            polys.append(left + right)

        def bar(x0, x1, h0, h1, inset=0.0):   # horizontal piece; inset narrows the bottom
            polys.append([(x0 + inset, h0), (x0, h1), (x1, h1), (x1 - inset, h0)])

        for s_ in (-1, 1):                     # outer legs and their masts
            member([(s_ * 25, 0, 6.5), (s_ * 8.5, 173, 4.2), (s_ * 15.5, 238, 3.8),
                    (s_ * 16.7, 244, 3.6), (s_ * 16.7, 277, 3.4)])
            member([(s_ * 16.7, 276, 1.4), (s_ * 16.7, SUTRO_H, 1.0)])
        member([(0, 0, 3.8), (0, 277, 3.4)])   # centre leg / mast
        member([(0, 276, 1.4), (0, SUTRO_H, 1.0)])
        bar(-20.5, 20.5, 52, 57)               # lower crossbars
        bar(-14.5, 14.5, 115, 120)
        bar(-9.5, 9.5, 171, 175)               # waist
        bar(-11.5, 11.5, 202, 207)             # middle platform
        bar(-34, 34, 234, 241, inset=5)        # top platform
        d_ = "".join("M" + " L".join(f"{fmt(a_)} {fmt(b_)}" for a_, b_ in (P(*q) for q in poly)) + "Z"
                     for poly in polys)
        return f'<path class="sutro" d="{d_}"/>'

    paths = [patterns()]
    paths.extend(draw_water(shore_y, buildings))
    # Composite the low-rise bands between individual buildings. The Ferry
    # Building is in front of the Embarcadero's shoreline, behind the piers.
    project_y = lambda d, z: y_of(elevation(d, z))
    profiles = []
    for band in horizon:
        y = clean(y_of(band[x0*FINE:x1*FINE]), 2*FINE+1)
        profiles.append(np.maximum(shore_y-y, 0).reshape(-1, FINE).mean(axis=1))
    layers = list(draw_streets(BANDS, profiles, buildings, x0, shore_y, project_y))
    layers.append((sutro["d"], sutro_path()))
    layers.extend(draw_buildings(buildings, shore_y, project_y))
    layers.extend(draw_bridge(bridge, project_y, shore_y))
    paths.extend(svg for _, svg in sorted(layers, key=lambda pair: -pair[0]))

    svg = (f'<svg class="skyline" viewBox="{x0} 0 {x1 - x0} {fmt(H)}" preserveAspectRatio="xMidYMax meet" '
           f'role="img" aria-label="San Francisco skyline from Treasure Island, looking down Market Street, '
           f'illustrated from USGS LiDAR. The Ferry Building neon sign reads Port of San Francisco.">' + "".join(paths) + "</svg>")
    print(f"{len(svg) / 1024:.0f} KB of SVG, viewBox {x1 - x0} x {H:.0f}")

    html = open(html_path).read()
    if preview:
        css = "\n".join(re.findall(r"\.skyline \.[^{]+\{[^}]+\}", html))
        css = css.replace("var(--ink-soft)", "#3d3a34").replace("var(--water)", "#e9e4d8")
        open(preview, "w").write(
            f'<svg xmlns="http://www.w3.org/2000/svg" class="skyline" viewBox="{x0} 0 {x1 - x0} {fmt(H)}" width="{(x1 - x0)}" '
            f'height="{fmt(H)}"><style>{css}</style>'
            f'<rect x="{x0}" width="100%" height="100%" fill="#f4f1ea"/>'
            + svg.split(">", 1)[1])
    html, k = re.subn(r'<svg class="skyline".*?</svg>', lambda _: svg, html, count=1, flags=re.S)
    assert k == 1, "no skyline svg found in page"
    open(html_path, "w").write(html)


if __name__ == "__main__":
    main(*sys.argv[1:])
