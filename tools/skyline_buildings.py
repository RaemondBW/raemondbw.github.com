"""Extract downtown towers from a projected height map and draw their elevations."""
from typing import NamedTuple

import numpy as np
from scipy import ndimage


# One column per SVG unit and one row per two metres of camera depth.
GRID_START, GRID_END, CELL_DEPTH = 2500, 4000, 2


class Building(NamedTuple):
    depth: float
    left: int
    right: int
    top: float
    style: str
    setback: float


# Identify distinctive roofs by a point inside the footprint (column, depth in m).
# The surrounding component supplies the location, width and roof elevation.
LANDMARKS = {
    (802, 3752): "rincon",
    (1116, 3580): "fremont",
    (1197, 3665): "salesforce",
    (1190, 3570): "millennium",
    (1307, 2990): "ferry",
    (1440, 3140): "embarcadero",
    (1495, 3224): "embarcadero",
    (1540, 3292): "embarcadero",
    (1564, 3402): "embarcadero",
    (1612, 3836): "california",
    (1740, 3514): "pyramid",
}


def measure_buildings(roofs):
    """Slice above podiums first so adjacent towers don't merge at street level."""
    buildings = []
    for level, limit in ((95, GRID_END), (45, GRID_END), (27, 3190), (14, 3080), (10, 2900)):
        mask = ndimage.binary_closing(roofs >= level)
        labels, _ = ndimage.label(ndimage.binary_opening(mask, iterations=2))
        for label, (rows, cols) in enumerate(ndimage.find_objects(labels), 1):
            l, r = cols.start, cols.stop
            near, far = GRID_START + CELL_DEPTH * rows.start, GRID_START + CELL_DEPTH * rows.stop
            if r - l < 8 or r - l > 90 or far - near > 140:
                continue
            if near > limit:
                continue
            if level < 95 and any(l <= (b.left + b.right) / 2 < r and near <= b.depth < far
                                  for b in buildings):
                continue
            samples = roofs[rows, cols][labels[rows, cols] == label]
            style = next((name for (x, d), name in LANDMARKS.items()
                          if l <= x < r and near <= d < far), "")
            # Narrow clusters in the lower slices tend to be trees, masts
            # and reflections. Don't extrude those as waterfront buildings.
            if level < 45 and r - l < 16:
                continue
            if level < 27:
                if l < 1390 and r > 1215:  # Ferry Building arcade
                    continue
                style = "pier"
            percentile = 99.9 if style in ("pyramid", "fremont") else 98
            top = np.percentile(samples, 90 if style == "pier" else percentile)
            # Estimate penthouse height relative to the main roof.
            roof = np.percentile(samples[samples >= level], 60)
            setback = min(10, top - roof) if top - roof > 2 else 0
            # The 95 m slice misses the Pyramid's flared base and includes
            # outliers around Salesforce. Measure the contiguous shaft at
            # a representative elevation, requiring three depth samples.
            if style in ("pyramid", "salesforce"):
                level_z = 40 if style == "pyramid" else 150
                section = (roofs[rows] >= level_z).sum(axis=0) >= 3
                center = (l + r) // 2
                if section[center]:
                    l = np.flatnonzero(~section[:center])[-1] + 1
                    r = center + np.flatnonzero(~section[center:])[0]
            buildings.append(Building((near + far) / 2, l, r, top, style, setback))
    return sorted(buildings)


def fmt(x):
    return f"{x:.1f}".removesuffix(".0")


def patterns():
    # Use multi-storey tiles so individual floors survive downsampling. Each
    # type has matching lit panes on the same grid as its unlit windows.
    tiles = {
        "arcade": (48, 12, '<path stroke="#4d493f" stroke-opacity=".8" stroke-width="3" stroke-dasharray="3.4 2.6" d="M1 4h48M1 10h48"/>'
                   '<path stroke="#e3d0a7" stroke-width="2.4" d="M13 4h3M37 10h3"/>'),
        "glass": (20, 24, '<path stroke="#fff9e7" stroke-opacity=".52" d="M0 1h20M0 4h20M0 7h20M0 10h20M0 13h20M0 16h20M0 19h20M0 22h20"/>'
                  '<path stroke="#403d39" stroke-opacity=".11" d="M1 0v24M6 0v24M11 0v24M16 0v24"/>'
                  '<path stroke="#ffe0a4" d="M7 8h4M12 20h7"/>'),
        "piers": (48, 72, '<path stroke="#473e35" stroke-opacity=".29" stroke-width="1.8" stroke-dasharray="3 1" '
                  'd="' + ''.join(f'M{x} 0v72' for x in range(2, 48, 4)) + '"/>'
                  '<path stroke="#ffe4ad" stroke-width="1.8" d="M6 8v3M10 8v3M38 12v3M18 20v3M30 28v3M14 48v3M6 60v3M42 64v3M26 56v3M30 56v3"/>'
                  '<path stroke="#fff9e5" stroke-width="1.8" d="M34 28v3M34 40v3M10 32v3M22 4v3M42 60v3"/>'),
        "bays": (40, 35, '<path stroke="#43382d" stroke-opacity=".33" stroke-width="2.6" stroke-dasharray="3 2" '
                 'd="M1 2h40M1 7h40M1 12h40M1 17h40M1 22h40M1 27h40M1 32h40"/>'
                 '<path stroke="#ffdfa0" stroke-width="2.6" d="M1 2h3M16 12h8M31 7h3M6 27h3M36 32h3"/>'
                 '<path stroke="#fff8e7" stroke-width="2.6" d="M11 17h3M36 7h3M26 32h3"/>'),
        "ribbon": (32, 24, '<path stroke="#413b36" opacity=".26" stroke-width="1.8" d="M0 1h32M0 5h32M0 9h32M0 13h32M0 17h32M0 21h32"/>'
                   '<path stroke="#ffe3b3" stroke-width="1.8" d="M4 5h4M21 17h7"/>'),
    }
    return '<defs>' + ''.join(
        f'<pattern id="sf-{name}" width="{w}" height="{h}" patternUnits="userSpaceOnUse">{tile}</pattern>'
        for name, (w, h, tile) in tiles.items()) + '</defs>'


def path(d, fill="", opacity=1):
    color = f' fill="{fill}"' if fill else ""
    alpha = f' opacity="{opacity}"' if opacity != 1 else ""
    return f'<path{color}{alpha} d="{d}"/>'


def panel(x, y, w, h, fill="", opacity=1):
    return path(f'M{fmt(x)} {fmt(y)}h{fmt(w)}v{fmt(h)}H{fmt(x)}Z', fill, opacity)


def block(b, w, h, cap):
    # Light from the left. The office slabs on Market show mostly their broad
    # faces, while Embarcadero Center steps back along the diagonal grid.
    split = .52 if b.left > 1350 else .76
    shade = "#292b2a"
    tile = ("bays", "glass", "ribbon", "piers")[b.left % 4]
    if b.style == "pier":
        # A low ridge and repeating recessed warehouse openings.
        roof = min(4, h * .26)
        wall = panel(0, roof, w, h-roof, "#847c6c")
        wall += path(f"M0 {fmt(roof)}L4 0H{w-5}L{w} {fmt(roof)}Z", "#655f54")
        wall += panel(w*.7, roof, w*.3, h-roof, shade, .24)
        windows = panel(1, 0, w-2, h-roof, "url(#sf-arcade)")
        wall += f'<g transform="translate(0 {fmt(roof)})">{windows}</g>'
        return wall
    if b.style == "california":
        tile = "piers"
    elif b.style == "embarcadero":
        tile, cap = "piers", min(8, cap)
    elif b.style == "rincon":
        tile, cap = "glass", 5
    elif b.style == "millennium":
        tile, cap = "glass", 3
    elif b.top < 45:
        tile, cap = "arcade", min(cap, 3)

    wall = panel(0, cap, w, h-cap)
    if cap:
        if b.style == "embarcadero":
            wall += panel(w*.10, 0, w*.8, cap+.2)
        else:
            wall += panel(w*.19, 0, w*.62, cap+.2)
    if b.style == "california":
        wall += panel(0, cap, w, h-cap, "#785039", .36)
    wall += panel(w*split, cap, w*(1-split), h-cap, shade, .21)
    if b.style == "embarcadero":
        # Paired banks of vertical fins offset from the service core.
        wall += panel(w*.43, 0, w*.14, h, shade, .2)
        wall += panel(0, cap, w*.12, h-cap, shade, .18)
        wall += panel(w*.84, 0, w*.06, h, "#fff5d9", .52)
        wall += panel(w*.13, 0, w*.04, h, "#fff5d9", .36)
    if b.style == "rincon":
        wall += panel(2, 3, w*.5, h-3, "#ffefce", .55)
        wall += panel(w*.56, 0, w*.23, h, "#655f54", .34)
    if b.style == "millennium":
        wall += path(f"M0 3L{w-4} 0L{w-9} {fmt(h)}H0Z", "#f6e4c9", .34)
    contrast = np.interp(b.depth, [3100, 3350, 3650, 4000], [1, .85, .53, .2])
    windows = panel(1, 0, w-2, h-cap-2, f"url(#sf-{tile})", round(contrast, 2))
    wall += f'<g transform="translate(0 {fmt(cap+2)})">{windows}</g>'
    return wall


def ferry_sign():
    """Single-stroke neon letters on the two rooftop frames, in tower coordinates."""
    # Draw the tubes directly so their spacing survives at small sizes without
    # depending on system fonts. Leave the center clear below the clock.
    letters = {
        "P": "M0 8V0H2Q4 0 4 2T2 4H0",
        "O": "M0 2a2 2 0 0 1 4 0v4a2 2 0 0 1-4 0Z",
        "R": "M0 8V0H2Q4 0 4 2T2 4H0M2 4L4 8",
        "T": "M0 0H4M2 0V8",
        "F": "M0 8V0H4M0 4H3",
        "S": "M4 1Q4 0 2 0T0 2Q0 3 2 4T4 6Q4 8 2 8T0 7",
        "A": "M0 8L1.7 0H2.3L4 8M.7 5H3.3",
        "N": "M0 8V0L4 8V0",
        "C": "M4 1Q4 0 2 0T0 2V6Q0 8 2 8T4 7",
        "I": "M1 0V8",
    }
    tubes = []
    frame = []
    for word, start, tracking in (("PORT OF", -55, 3.2), ("SAN FRANCISCO", 11, 1.8)):
        x = start
        for ch in word:
            if ch == " ":
                x += 3
                continue
            tubes.append(f'<path transform="translate({fmt(x)} 0)" d="{letters[ch]}"/>')
            x += (2 if ch == "I" else 4) + tracking
        end = x - tracking
        frame.append(f"M{start-1} 1H{fmt(end+1)}M{start-1} 8H{fmt(end+1)}")
        frame.extend(f"M{post} 1V12" for post in range(start, round(end)+1, 9))
    return ('<g transform="translate(0 46)" fill="none" stroke-linejoin="round" stroke-linecap="round">'
            '<title>PORT OF SAN FRANCISCO</title>'
            f'<defs><g id="ferry-neon">{"".join(tubes)}</g>'
            '<filter id="ferry-glow" x="-10%" y="-70%" width="120%" height="240%">'
            '<feGaussianBlur stdDeviation="1.4"/></filter></defs>'
            f'<path stroke="#5d554c" stroke-width=".8" d="{"".join(frame)}"/>'
            '<use href="#ferry-neon" stroke="#744438" stroke-width="2.5"/>'
            '<use href="#ferry-neon" stroke="#df704f" stroke-width="3" opacity=".48" filter="url(#ferry-glow)"/>'
            '<use href="#ferry-neon" stroke="#b95740" stroke-width="1.8"/>'
            '<use href="#ferry-neon" stroke="#efba8e" stroke-width=".8"/></g>')


def landmark(style, w, h):
    # Profiles in local coordinates. Relative widths come from horizontal
    # sections through the cloud. Scale each elevation to its measured bounds.
    if style == "salesforce":
        body = 'M0 220V142Q0 38 9 1Q19 -1 29 1Q38 38 38 142V220Z'
        svg = path(body, "#797d77")
        svg += path('M9 1Q18 0 20 1Q14 32 15 220H0V142Q0 38 9 1', '#e7dcc3', .68)
        svg += path('M26 1Q33 45 29 220H38V142Q38 38 29 1Z', '#444844', .52)
        svg += path(body, 'url(#sf-glass)')
        svg += path('M9 1Q19 -1 29 1L33 22Q19 24 5 22Z', '#ffdeb0', .6)
        return f'<g transform="scale({w/38:.4f} {h/220:.4f})">{svg}</g>'
    if style == "pyramid":
        body = "M0 190L22 0H23L45 190Z"
        svg = path(body, "#e7d8bb") + path("M22.5 0L45 190H22.5Z", "#806f5d")
        svg += path(body, "url(#sf-ribbon)", .95)
        svg += path("M15.5 60L22 0H23L29.5 60Z", "#d8c8ac")
        svg += path("M22.5 0L29.5 60H22.5Z", "#958770")
        svg += path("M13 88V48L17 43V88ZM28 88V43L32 48V88Z", "#aa9b82")
        return f'<g transform="scale({w/45:.4f} {h/190:.4f})">{svg}</g>'
    if style == "fremont":
        body = "M0 175L5 19L30 10L32 175Z"
        svg = path(body, "#8e8b80") + path(body, "url(#sf-glass)", .65)
        svg += path("M23 13L30 10L32 175H22Z", "#565248", .65)
        svg += ('<path fill="none" stroke="#f3e7d0" stroke-width="1.5" '
                'd="M5 19L23 56L3 102L22 149M23 13L4 56L22 102L1 149M4 56H31M3 102H31"/>'
                '<path stroke="#847c6b" stroke-width="1.5" d="M29 12V0"/>')
        return f'<g transform="scale({w/32:.4f} {h/175:.4f})">{svg}</g>'
    if style == "ferry":
        # The clock tower rises from a long, low arcade. Keep its stone,
        # shadow and lit openings in the same range as the neighboring piers.
        svg = path("M-82 74V61H-32L-28 57H28L32 61H82V74Z", "#918876")
        svg += path("M-82 61L-77 58H-32L-27 55H27L32 58H77L82 61H32L27 58H-27L-32 61Z", "#625e54")
        svg += panel(-82, 62, 164, 2, "#c3b69e")
        arches = "".join(f"M{x} 74v-6a1.6 1.6 0 0 1 3.2 0v6Z" for x in range(-79, 80, 5))
        svg += path(arches, "#57534b")
        svg += path("M-64 71v-4h3v4ZM-24 71v-4h3v4ZM26 71v-4h3v4ZM56 71v-4h3v4Z", "#e2cda2")
        svg += path("M-7 74V32H-8V29H-6V21H-7V19H7V21H6V29H8V32H7V74Z", "#b3a994")
        svg += path("M2 74V32H7V74ZM2 21H6V29H2Z", "#817968")
        svg += path("M-3 74V67A3 3 0 0 1 3 67V74Z", "#504d45")
        svg += path("M-7 19L0 3L7 19ZM-.6 5V0H.6V5Z", "#706a5d")
        svg += path("M-7 19L0 3L1 19Z", "#a59c88")
        svg += path("M-5 29V23H-3V29ZM-1 29V23H1V29ZM3 29V23H5V29ZM-5 58V45H-3V58ZM-1 58V45H1V58Z", "#666055")
        svg += ('<circle cy="38" r="4.4" fill="#e6ddca" stroke="#736c5e" stroke-width=".8"/>'
                '<path stroke="#5c564d" stroke-width=".9" fill="none" d="M0 35V38L2.5 39"/>')
        svg += ferry_sign()
        return f'<g transform="translate({fmt(w/2)} 0) scale({h/74:.4f})">{svg}</g>'


CUSTOM_PROFILES = {"salesforce", "pyramid", "fremont", "ferry"}


def roof_spans(heights):
    """Split a projected street at the strongest roof steps in the scan."""
    # Compare either side of each edge. Enforce a minimum frontage so a
    # chimney or the narrow gap between towers doesn't become a building.
    smooth = ndimage.median_filter(heights, 5)
    edges = np.abs(smooth[4:] - smooth[:-4])
    cuts = [0, len(heights)]
    available = np.ones(len(heights), dtype=bool)
    available[:10] = available[-9:] = False
    for edge in np.argsort(-edges, kind="stable"):
        if edges[edge] < 4:
            break
        x = edge + np.argmax(np.abs(np.diff(smooth[edge:edge+5]))) + 1
        if available[x]:
            cuts.append(x)
            available[x-9:x+10] = False
    # Long stretches without a height change can include several facades.
    cuts.sort()
    for left, right in zip(cuts, cuts[1:]):
        count = max(1, round((right-left)/27))
        bounds = np.linspace(left, right, count+1).round().astype(int)
        yield from zip(bounds, bounds[1:])


def draw_streets(bands, profiles, buildings, x0, shore, project):
    """Give the lower blocks and distant skyline the same treatment as downtown."""
    covered = np.zeros(len(profiles[0]))
    for (depth, cls), heights in zip(bands, profiles):
        # Skip the blocks entirely concealed by a nearer tower.
        for b in buildings:
            if b.depth < depth and b.style not in CUSTOM_PROFILES:
                view = covered[max(0, b.left-x0):b.right-x0]
                np.maximum(view, shore-project(b.depth, b.top-b.setback)-3, out=view)

        walls, shade, trim = [], [], []
        windows = {}
        for left, right in roof_spans(heights):
            roof = heights[left:right]
            h = round(np.percentile(roof, 70))
            x, w = x0 + left, right - left
            y = shore - h
            # Recess the penthouse, keeping isolated high points as a small
            # crown instead of stretching the entire face to their height.
            peak = min(round(np.percentile(roof, 96)) - h, 18)
            if h < 2 or h + peak < covered[left:right].min():
                continue
            high = np.flatnonzero(roof > h + 1)
            if peak > 1 and len(high) >= 3 and high[0] > 0 and high[-1] < w-1:
                half = min(max(len(high) / 2, 3, peak * .38), w / 4)
                center = x + np.clip(np.mean(high), half, w-half)
                # Step back taller crowns and continue the shaded face up.
                tiers = max(1, round(peak / 6))
                for i in range(tiers):
                    base = round(i * peak / tiers)
                    rise = round((i + 1) * peak / tiers) - base
                    radius = half * (1 - i / tiers)
                    top = y - base - rise
                    walls.append(f'M{fmt(center-radius)} {fmt(top)}h{fmt(2*radius)}v{rise}H{fmt(center-radius)}Z')
                    shade.append(f'M{fmt(center)} {fmt(top)}h{fmt(radius)}v{rise}H{fmt(center)}Z')
                    if rise > 3:
                        trim.append(f'M{fmt(center-radius)} {fmt(top+1)}h{fmt(2*radius)}')
            walls.append(f'M{x} {fmt(y)}h{w}v{h}h-{w}Z')
            covered[left:right] = np.maximum(covered[left:right], h)
            if h < 6:
                continue
            side = round(w * (.22 + (x % 5) * .05))
            shade.append(f'M{right+x0-side} {fmt(y)}h{side}v{h}h-{side}Z')
            trim.append(f'M{x} {fmt(y+1)}h{w}')
            tile = "arcade" if h < 17 else ("bays", "piers", "ribbon", "glass")[(x + w + h) % 4]
            windows.setdefault(tile, []).append(f'M{x+1} {fmt(y+3)}h{w-2}v{h-3}h-{w-2}Z')

        if walls:
            fade = np.interp(depth, [2600, 3350, 4050, 4500], [.92, .78, .49, .27])
            faces = path("".join(walls)) + path("".join(shade), "#403b33", round(.23*fade, 2))
            faces += f'<path stroke="#fff4da" opacity="{round(.5*fade, 2)}" d="{"".join(trim)}"/>'
            faces += "".join(path("".join(panes), f"url(#sf-{tile})", round(fade, 2))
                             for tile, panes in windows.items())
            yield depth, f'<g class="{cls}">{faces}</g>'


def draw_buildings(buildings, shore, project):
    # Work front to back to discard fully hidden elevations, then let the
    # caller paint the remaining ones in depth order with the shoreline.
    skyline = np.full(max(b.right for b in buildings), shore)
    for b in buildings:
        d, l, r, z, style, setback = b
        y = project(d, z)
        if y >= skyline[l:r].max() - 1:
            continue
        if style in CUSTOM_PROFILES:
            svg = landmark(style, r-l, shore-y)
        else:
            shade = min(4, max(0, int((d-3000)/205)))
            cap = project(d, z-setback) - y
            svg = f'<g class="sf-{shade}">{block(b, r-l, shore-y, cap)}</g>'
            skyline[l:r] = np.minimum(skyline[l:r], y + max(cap, 5))
        yield d, f'<g transform="translate({l} {fmt(y)})">{svg}</g>'
