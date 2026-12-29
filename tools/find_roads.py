# /// script
# requires-python = "==3.14.*"
# dependencies = [
#     "numpy==2.6.0",
#     "opencv-python-headless==5.0.0.93",
#     "scikit-image==0.26.0",
# ]
# [tool.uv]
# exclude-newer = "2026-12-29T00:00:00Z"
# ///
"""Picture on stdin, the roads in it as one JSON line on stdout. All numbers are picture pixels."""

import json
import math
import os
import signal
import subprocess
import sys
from collections import Counter, defaultdict
from itertools import combinations
from typing import NamedTuple

import cv2
import numpy as np
from skimage.morphology import medial_axis, remove_small_holes

# Road colours of a normal map view: lowest and highest (hue 0-179, saturation, value).
ROUTE_COLOUR = ((118, 150, 90), (132, 255, 255))  # the route line of a map app
ROAD_COLOURS = {  # the main roads
    'yellow': ((15, 45, 205), (35, 210, 255)),
    'grey-blue': ((97, 20, 160), (118, 70, 235)),
}
SMALL = 2048  # px: a picture whose longest side is not larger is worked on at twice its size
# Lengths are pixels of the picture that came in, except SPECK: thin roads must survive it.
FILL = 5  # px: smaller gaps in a road, such as letters and thin lines, are filled
SPECK = 3  # px of the worked picture: smaller spots of a road colour are removed
MIN_LENGTH = 20  # px: a shorter loose end is no road,
MIN_WIDTHS_LONG = 3  # and neither is one shorter than this many times its width
CORNER_REACH = 1.5  # a corner of a road end is about 1.4 half widths from the middle
MAX_WIDTH = 60  # px: wider is a building or a square
TOLERANCE = 1.5  # px: how far the answered line may leave the middle line
LAND_NEAR = 3  # a pixel this near the land colour in blue, green and red is never a road
MIN_MAIN = 60  # px: a loose main road shorter than this is left out
ROUTE_GAP = 60  # px: loose ends of the route line this near are joined, if they point at each other
ROUTE_ASIDE = math.sin(math.radians(45))  # how far to one side of a loose end the other may be, per px of gap
ROUTE_LOOK = 2  # widths: how far back from a loose end its direction is taken
ROUTE_HOLE = 16  # px: a hole in the route line no larger than a square of this side is a dot on it
ROUTE_SIDE = 3  # px: what is this near the route line is its blurred edge, not a second road
MAX_PIXELS = 40_000_000  # the limit of the app; a larger picture needs too much memory
MAX_SECONDS = 120  # the limit of the app


class Piece(NamedTuple):
    """A middle line between two nodes. A node is a road end, a crossing or one pixel of a ring."""

    start: int
    end: int
    path: np.ndarray  # one row for each pixel: x, y, distance to the side of the road


def length_of(piece: Piece) -> float:
    return float(np.hypot(*np.diff(piece.path[:, :2], axis=0).T).sum())


def width_of(piece: Piece) -> float:
    return 2 * float(np.median(piece.path[:, 2]))


# -- Picture to middle lines --


def decode(data: bytes) -> np.ndarray:
    picture = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR) if data else None
    if picture is None:
        raise ValueError('the input is not a picture that can be read')
    if picture.shape[0] * picture.shape[1] > MAX_PIXELS:
        raise ValueError(f'the picture has more than {MAX_PIXELS} pixels')
    return picture


def land_of(picture: np.ndarray) -> np.ndarray:
    """The most common colour, as blue, green and red."""
    counts = cv2.calcHist([picture], [0, 1, 2], None, [256] * 3, [0, 256] * 3)
    return np.array(np.unravel_index(counts.argmax(), counts.shape))


def disc(size: int) -> np.ndarray:
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (size, size))


def cleaned(mask: np.ndarray, scale: int) -> np.ndarray:
    # An even kernel would shift the mask by a pixel, so the size of FILL is made odd.
    for operation, size in ((cv2.MORPH_CLOSE, FILL * scale | 1), (cv2.MORPH_OPEN, SPECK)):
        mask = cv2.morphologyEx(mask, operation, disc(size))
    return mask


def road_masks(picture: np.ndarray, scale: int) -> tuple[np.ndarray, np.ndarray]:
    """The route line, and the main roads beside it."""
    land = land_of(picture)
    if scale > 1:
        picture = cv2.resize(picture, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
    hsv = cv2.cvtColor(picture, cv2.COLOR_BGR2HSV)
    route = cleaned(cv2.inRange(hsv, *ROUTE_COLOUR), scale)
    # A dot on the line would else make a ring of its middle line.
    route = remove_small_holes(route > 0, max_size=(ROUTE_HOLE * scale) ** 2)
    main = np.zeros(hsv.shape[:2], np.uint8)
    for low, high in ROAD_COLOURS.values():
        main |= cv2.inRange(hsv, low, high)
    main &= ~cv2.inRange(picture, land - LAND_NEAR, land + LAND_NEAR)  # the land may look like a road
    main = cleaned(main, scale)
    main[cv2.dilate(route.view(np.uint8), disc(2 * ROUTE_SIDE * scale + 1)) > 0] = 0
    # Cutting out the route line leaves slivers at its sides.
    return route, cv2.morphologyEx(main, cv2.MORPH_OPEN, disc(SPECK)) > 0


# -- Middle lines to pieces --


def pixel_links(skeleton: np.ndarray) -> dict[int, list[int]]:
    """The neighbours of each middle pixel. A diagonal counts only if no corner leads to the same pixel."""
    row = skeleton.shape[1]
    flat = skeleton.ravel()  # the empty frame keeps a step from wrapping round
    pixels = np.flatnonzero(flat)
    links = {pixel: [] for pixel in pixels.tolist()}
    for step, corners in ((1, ()), (row, ()), (row + 1, (1, row)), (row - 1, (-1, row))):
        linked = flat[pixels + step]
        for corner in corners:
            linked &= ~flat[pixels + corner]
        for pixel in pixels[linked].tolist():
            links[pixel].append(pixel + step)
            links[pixel + step].append(pixel)
    return links


def nodes_of(links: dict[int, list[int]]) -> dict[int, int]:
    """Gives each pixel of a road end or a crossing its node. Crossing pixels that touch are one node."""
    node_of = {pixel: pixel for pixel, near in links.items() if len(near) == 1}
    for first, near in links.items():
        if len(near) < 3 or first in node_of:
            continue
        node_of[first] = first
        todo = [first]
        while todo:
            for pixel in links[todo.pop()]:
                if len(links[pixel]) > 2 and pixel not in node_of:
                    node_of[pixel] = first
                    todo.append(pixel)
    return node_of


def walk(links: dict[int, list[int]], node_of: dict[int, int], start: int, step: int) -> list[int]:
    path = [start, step]
    while path[-1] not in node_of:
        one, other = links[path[-1]]
        path.append(other if one == path[-2] else one)
    return path


def trace(links: dict[int, list[int]], node_of: dict[int, int]) -> list[list[int]]:
    """The pixel paths from node to node. Adds a node to each ring, which has none."""
    paths, walked = [], set()
    for start in list(node_of):
        for step in links[start]:
            # two nodes that touch would else give their path twice
            seen = step in node_of and (node_of[step] == node_of[start] or step < start)
            if not seen and step not in walked:
                paths.append(walk(links, node_of, start, step))
                walked.update(paths[-1][1:-1])
    for pixel, near in links.items():
        if len(near) == 2 and pixel not in walked:
            node_of[pixel] = pixel
            paths.append(walk(links, node_of, pixel, near[0]))
            walked.update(paths[-1])
    return paths


def pieces_of(skeleton: np.ndarray, distance: np.ndarray, scale: int) -> list[Piece]:
    framed = np.pad(skeleton, 1)
    links = pixel_links(framed)
    node_of = nodes_of(links)
    paths = trace(links, node_of)

    def places(pixels: list[int]) -> tuple[np.ndarray, np.ndarray]:
        ys, xs = np.unravel_index(pixels, framed.shape)
        return xs - 1, ys - 1

    members = defaultdict(list)
    for pixel, node in node_of.items():
        members[node].append(pixel)
    # All roads of a crossing end in the same point, so that there is no gap between them.
    middle = {node: np.mean(places(pixels), axis=1) for node, pixels in members.items()}

    pieces = []
    for path in paths:
        xs, ys = places(path)
        rows = np.column_stack([xs, ys, distance[ys, xs]]).astype(float)
        start, end = node_of[path[0]], node_of[path[-1]]
        rows[0, :2], rows[-1, :2] = middle[start], middle[end]
        # Back to pixels of the picture that came in. Place 0 is the middle of the first pixel.
        pieces.append(Piece(start, end, (rows + [0.5, 0.5, 0]) / scale - [0.5, 0.5, 0]))
    return pieces


# -- Clean the pieces --


def join(pieces: list[Piece]) -> list[Piece]:
    """Two pieces that meet where no third one does are one road."""
    kept = dict(enumerate(pieces))
    at = defaultdict(list)
    for key, piece in kept.items():
        at[piece.start].append(key)
        at[piece.end].append(key)
    for node, keys in at.items():
        if len(keys) != 2 or keys[0] == keys[1]:
            continue
        one, other = kept[keys[0]], kept.pop(keys[1])
        if one.end != node:
            one = Piece(one.end, one.start, one.path[::-1])
        if other.start != node:
            other = Piece(other.end, other.start, other.path[::-1])
        kept[keys[0]] = Piece(one.start, other.end, np.concatenate([one.path, other.path[1:]]))
        at[other.end][at[other.end].index(keys[1])] = keys[0]
    return list(kept.values())


def ends_at(pieces: list[Piece]) -> Counter:
    """How many piece ends meet at each node. A node with one is a loose end."""
    return Counter(node for piece in pieces for node in (piece.start, piece.end))


def tidy(
    pieces: list[Piece], shortest: int, anchored: frozenset[int] = frozenset(), keep_scraps: bool = False
) -> list[Piece]:
    """Removes short loose ends and loops, such as the spurs at the corners of a road end.

    An anchored node is not loose. A scrap is a piece with two loose ends.
    """
    while True:
        pieces = join(pieces)
        ends = ends_at(pieces)
        ends.update(anchored)
        dropped, served, ways = set(), set(), set()
        for key, piece in sorted(enumerate(pieces), key=lambda item: length_of(item[1])):
            is_short = length_of(piece) < max(shortest, MIN_WIDTHS_LONG * width_of(piece))
            # Two short ways between the same two places go round a pinhole in the road: the shortest stays.
            way = frozenset((piece.start, piece.end))
            if is_short and len(way) == 2 and way in ways:
                dropped.add(key)
                continue
            ways.add(way)
            loose = piece.start == piece.end or 1 in (ends[piece.start], ends[piece.end])
            is_kept_scrap = keep_scraps and ends[piece.start] == 1 == ends[piece.end]
            if not loose or is_kept_scrap or not is_short:
                continue
            node, side = (piece.end, -1) if ends[piece.start] == 1 else (piece.start, 0)
            # A spur that stays inside the road of its node is a corner: all of them go at once,
            # or the last one stays as a hook. A longer end goes only if nothing else did at its
            # node in this turn, so that a spur does not take the real end of the road with it.
            is_corner = length_of(piece) <= CORNER_REACH * piece.path[side, 2]
            if is_corner or node not in served:
                dropped.add(key)
                served.add(node)
        if not dropped:
            return pieces
        pieces = [piece for key, piece in enumerate(pieces) if key not in dropped]


# -- Route line and main roads --


def pieces_in(mask: np.ndarray, scale: int) -> list[Piece]:
    if mask.all():  # with no pixel beside the roads there is no distance to measure
        return []
    skeleton, distance = medial_axis(mask, return_distance=True, rng=0)  # same picture, same roads
    return pieces_of(skeleton, distance, scale)


def narrow(pieces: list[Piece]) -> list[Piece]:
    return [piece for piece in pieces if width_of(piece) <= MAX_WIDTH]


def heading(path: np.ndarray, reach: float) -> np.ndarray:
    """The direction in which the path leaves its last pixel, as a unit vector."""
    back = path[::-1, :2]
    along = np.cumsum(np.hypot(*np.diff(back, axis=0).T))
    step = back[0] - back[min(np.searchsorted(along, reach) + 1, len(back) - 1)]
    return step / (np.hypot(*step) or 1)


def points_at(out: np.ndarray, gap: np.ndarray, aside: float) -> bool:
    """The other end is ahead, and the straight way on passes near enough to it."""
    return out @ gap > 0 and abs(out[0] * gap[1] - out[1] * gap[0]) <= aside


def bridge(pieces: list[Piece], line: float) -> list[Piece]:
    """Two loose ends that point at each other get one node, so that they become one road."""
    ends = ends_at(pieces)
    loose = [
        (key, node, path[-1, :2], heading(path, ROUTE_LOOK * width_of(piece)), {piece.start, piece.end})
        for key, piece in enumerate(pieces)
        for node, path in ((piece.start, piece.path[::-1]), (piece.end, piece.path))
        if ends[node] == 1
    ]
    pairs = []
    for one, other in combinations(loose, 2):
        (key, node, place, out, nodes), (other_key, other_node, other_place, other_out, other_nodes) = one, other
        gap = other_place - place
        far = float(np.hypot(*gap))
        # In a short gap the angle says little: an end can sit anywhere across the width of the line.
        aside = max(line, ROUTE_ASIDE * far)
        # Ends of pieces that already meet are no gap: joining them would make a ring.
        if key != other_key and not nodes & other_nodes and far <= ROUTE_GAP:
            if points_at(out, gap, aside) and points_at(other_out, -gap, aside):
                pairs.append((far, node, other_node))
    same, taken = {}, set()
    for _, node, other_node in sorted(pairs):  # the nearest first, and each end only once
        if not taken & {node, other_node}:
            taken |= {node, other_node}
            same[other_node] = node

    def node_of(node: int) -> int:
        return same.get(node, node)

    return join([piece._replace(start=node_of(piece.start), end=node_of(piece.end)) for piece in pieces])


def route_pieces(mask: np.ndarray, scale: int) -> list[Piece]:
    # The ends are cleaned first. A scrap between two signs stays until the gaps are joined.
    pieces = narrow(tidy(pieces_in(mask, scale), MIN_LENGTH, keep_scraps=True))
    if not pieces:
        return []
    line = width_of(max(pieces, key=length_of))
    ends = ends_at(pieces)

    def is_mark(piece: Piece) -> bool:
        # A scrap far thinner than the line is a letter or an icon in its colour: it would take the place of a real end.
        return ends[piece.start] == 1 == ends[piece.end] and width_of(piece) < line / 2

    pieces = [piece for piece in pieces if not is_mark(piece)]
    # A loose piece must be long for a line of this width, or it is a spur round a dot or a sign.
    return tidy(bridge(pieces, line), max(MIN_LENGTH, MIN_WIDTHS_LONG * line))


def places_on_route(pieces: list[Piece], route: list[Piece]) -> dict[int, np.ndarray]:
    """For each loose end at the side of the route line: the place on the middle of the route."""
    if not route:
        return {}
    middle = np.concatenate([piece.path for piece in route])
    ends = ends_at(pieces)
    places = {}
    for piece in pieces:
        for node, end in ((piece.start, piece.path[0]), (piece.end, piece.path[-1])):
            away = np.hypot(*(middle[:, :2] - end[:2]).T)
            nearest = away.argmin()
            # A road that stops at the side is up to about its width short of the edge of the route line.
            if ends[node] == 1 and away[nearest] - middle[nearest, 2] <= ROUTE_SIDE + width_of(piece):
                places[node] = middle[nearest, :2]
    return places


def reaching(piece: Piece, places: dict[int, np.ndarray]) -> Piece:
    path = piece.path
    if piece.start in places:
        path = np.vstack([[*places[piece.start], path[0, 2]], path])
    if piece.end in places:
        path = np.vstack([path, [*places[piece.end], path[-1, 2]]])
    return piece._replace(path=path)


def main_pieces(mask: np.ndarray, scale: int, route: list[Piece]) -> list[Piece]:
    pieces = narrow(tidy(pieces_in(mask, scale), MIN_LENGTH))
    places = places_on_route(pieces, route)
    return [reaching(piece, places) for piece in tidy(pieces, MIN_MAIN, anchored=frozenset(places))]


# -- Pieces to the answer --


def line_of(path: np.ndarray) -> list[list[float]]:
    points = cv2.approxPolyDP(path[:, :2].astype(np.float32), TOLERANCE, False)[:, 0]
    # OpenCV counts from the middle of the first pixel, the browser from the corner of the picture.
    return [[round(float(x) + 0.5, 1), round(float(y) + 0.5, 1)] for x, y in points]


def road_of(piece: Piece, is_route: bool) -> dict:
    if piece.start == piece.end:  # in one call a ring shrinks to its start point
        half = len(piece.path) // 2
        points = line_of(piece.path[: half + 1]) + line_of(piece.path[half:])[1:]
    else:
        points = line_of(piece.path)
    return {'route': is_route, 'width': round(width_of(piece), 1), 'points': points}


def find_roads(data: bytes) -> dict:
    picture = decode(data)
    height, width = picture.shape[:2]
    scale = 2 if max(height, width) <= SMALL else 1
    route_mask, main_mask = road_masks(picture, scale)
    route = route_pieces(route_mask, scale)
    main = main_pieces(main_mask, scale, route)
    roads = [
        road_of(piece, is_route)
        for is_route, group in ((True, route), (False, main))
        for piece in sorted(group, key=length_of, reverse=True)
    ]
    return {'width': width, 'height': height, 'roads': roads}


def run() -> None:
    # The server's own timer is gone when the server is stopped, so a hung run ends itself.
    signal.alarm(MAX_SECONDS)
    # OpenCV, libpng and libjpeg write to stderr themselves. Only our one line may get there.
    errors = os.fdopen(os.dup(2), 'w')
    os.dup2(os.open(os.devnull, os.O_WRONLY), 2)
    try:
        print(json.dumps(find_roads(sys.stdin.buffer.read()), allow_nan=False))
    except Exception as error:
        print(f'find_roads: {" ".join(str(error).split()) or type(error).__name__}', file=errors, flush=True)
        sys.exit(1)


# -- Check --

LAND, WHITE, YELLOW, GREY_BLUE = (233, 233, 233), (255, 255, 255), (147, 226, 253), (201, 185, 170)
ROUTE = (250, 13, 68)
BLUE_LAND = (225, 212, 200)  # a land that is itself in the grey-blue range


def drawn(size: tuple[int, int], draw=lambda picture: None, land=LAND) -> dict:
    width, height = size
    picture = np.full((height, width, 3), land, np.uint8)
    draw(picture)
    return find_roads(cv2.imencode('.png', picture)[1].tobytes())


def distance_to_segment(point, start, end) -> float:
    (x, y), (ax, ay), (bx, by) = point, start, end
    along = ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)
    along = min(1, max(0, along))
    return math.hypot(x - ax - along * (bx - ax), y - ay - along * (by - ay))


def check_crossing() -> None:
    def draw(picture):
        cv2.line(picture, (50, 100), (750, 100), GREY_BLUE, 12)
        cv2.line(picture, (400, 100), (400, 550), YELLOW, 20)

    found = drawn((800, 600), draw)
    roads = found['roads']
    assert (found['width'], found['height']) == (800, 600), found
    assert len(roads) == 3, roads
    assert not any(road['route'] for road in roads), roads

    # cv2.line rounds its ends, so each drawn road is half its width longer at both ends.
    # The middle of pixel (x, y) is at (x + 0.5, y + 0.5).
    middles = [((44.5, 100.5), (756.5, 100.5)), ((400.5, 90.5), (400.5, 560.5))]
    for road in roads:
        for point in road['points']:
            assert min(distance_to_segment(point, *middle) for middle in middles) <= 2, (point, roads)

    widths = sorted(road['width'] for road in roads)
    assert all(abs(width - wanted) <= 2 for width, wanted in zip(widths, [12, 12, 20])), widths

    ends = [{tuple(road['points'][0]), tuple(road['points'][-1])} for road in roads]
    assert len(set.intersection(*ends)) == 1, f'the roads do not meet: {ends}'


def check_ring() -> None:
    found = drawn((400, 400), lambda picture: cv2.circle(picture, (200, 200), 100, GREY_BLUE, 14))
    assert len(found['roads']) == 1, found
    road = found['roads'][0]
    assert road['points'][0] == road['points'][-1], f'the ring is open: {road}'
    assert len(road['points']) > 8, road
    assert all(abs(math.dist(point, (200.5, 200.5)) - 100) <= 2 for point in road['points']), road
    assert abs(road['width'] - 14) <= 2, road


def check_no_roads() -> None:
    assert drawn((800, 600))['roads'] == []
    assert drawn((800, 600), lambda picture: picture.fill(255))['roads'] == [], 'an all white picture has no road'
    assert drawn((800, 600), land=ROUTE)['roads'] == [], 'an all route colour picture has no road'


def check_thin_road() -> None:
    def draw(picture):
        picture[149:152, 50:351] = GREY_BLUE  # cv2.line draws 5 px when asked for 3

    found = drawn((400, 300), draw)
    assert (found['width'], found['height']) == (400, 300), 'the answer is not in the size that came in'
    assert len(found['roads']) == 1, found
    road = found['roads'][0]
    assert all(distance_to_segment(point, (50.0, 150.5), (351.0, 150.5)) <= 1.5 for point in road['points']), road
    assert abs(road['width'] - 3) <= 1.5, road


def check_poor_picture() -> None:
    picture = np.full((300, 400, 3), LAND, np.uint8)
    picture[47:53, 25:376] = GREY_BLUE  # exactly 6 px
    picture[50:276, 195:205] = YELLOW  # exactly 10 px
    blurred = cv2.GaussianBlur(picture, (3, 3), 0)
    found = find_roads(cv2.imencode('.jpg', blurred, [cv2.IMWRITE_JPEG_QUALITY, 50])[1].tobytes())
    assert len(found['roads']) == 3, found


def check_light_land() -> None:
    def draw(picture):
        cv2.line(picture, (50, 100), (750, 100), GREY_BLUE, 12)
        cv2.line(picture, (400, 100), (400, 550), GREY_BLUE, 20)

    roads = drawn((800, 600), draw, land=BLUE_LAND)['roads']
    assert len(roads) == 3, roads
    middles = [((44.5, 100.5), (756.5, 100.5)), ((400.5, 90.5), (400.5, 560.5))]
    for road in roads:
        for point in road['points']:
            assert min(distance_to_segment(point, *middle) for middle in middles) <= 2, (point, roads)


def check_large_picture() -> None:
    found = drawn((2100, 400), lambda picture: cv2.line(picture, (50, 200), (2050, 200), GREY_BLUE, 12))
    assert (found['width'], found['height']) == (2100, 400) and len(found['roads']) == 1, found
    road = found['roads'][0]
    assert all(distance_to_segment(point, (44.5, 200.5), (2056.5, 200.5)) <= 2 for point in road['points']), road
    assert abs(road['width'] - 12) <= 2, road


def check_white_road() -> None:
    roads = drawn((800, 600), lambda picture: cv2.line(picture, (50, 100), (750, 100), WHITE, 12))['roads']
    assert roads == [], roads


def check_short_main_road() -> None:
    def draw(picture):
        picture[100:106, 100:140] = GREY_BLUE  # 40 px
        picture[200:206, 100:180] = GREY_BLUE  # 80 px
        picture[400:410, 100:601] = YELLOW

    roads = drawn((800, 600), draw)['roads']
    assert len(roads) == 2, roads
    assert all(y > 190 for road in roads for _, y in road['points']), roads


def check_short_link() -> None:
    def draw(picture):
        picture[50:551, 300:308] = GREY_BLUE
        picture[50:551, 348:356] = GREY_BLUE
        picture[300:308, 300:356] = GREY_BLUE  # 48 px from crossing to crossing

    roads = drawn((800, 600), draw)['roads']
    assert len(roads) == 5, f'a short road between two crossings is missing: {roads}'


def drawn_route(*spans: tuple[int, int], extra=lambda picture: None) -> list[dict]:
    """A route line 18 px wide with its middle at y = 300, from x to x of each span."""

    def draw(picture):
        for left, right in spans:
            picture[291:309, left:right] = ROUTE
        extra(picture)

    return drawn((800, 600), draw)['roads']


def assert_one_route(roads: list[dict]) -> None:
    assert len(roads) == 1 and roads[0]['route'], roads
    points = roads[0]['points']
    assert all(abs(y - 300) <= 2 for _, y in points), roads
    assert min(x for x, _ in points) < 70 and max(x for x, _ in points) > 730, roads


def check_route_hole() -> None:
    assert_one_route(drawn_route((50, 380), (420, 751)))  # 40 px
    assert len(drawn_route((50, 355), (445, 751))) == 2, 'a hole of 90 px is too wide to join'


def check_route_scrap() -> None:
    # A label leaves a piece that is shorter than a road, with a hole on each side.
    assert_one_route(drawn_route((50, 300), (330, 370), (400, 751)))


def check_route_dot() -> None:
    assert_one_route(drawn_route((50, 751), extra=lambda picture: cv2.circle(picture, (400, 300), 5, WHITE, -1)))


def check_routes_side_by_side() -> None:
    def draw(picture):
        picture[91:109, 100:601] = ROUTE
        picture[125:143, 100:601] = ROUTE

    roads = drawn((800, 600), draw)['roads']
    assert len(roads) == 2 and all(road['route'] for road in roads), roads


def check_route_crossing() -> None:
    def cross(picture):
        cv2.line(picture, (250, 100), (550, 500), GREY_BLUE, 8)
        picture[291:309, 50:751] = ROUTE  # over the road, as in a map app

    route, *mains = drawn((800, 600), cross)['roads']
    assert_one_route([route])
    assert len(mains) == 2 and not any(road['route'] for road in mains), mains
    for road in mains:
        ends = (road['points'][0], road['points'][-1])
        assert min(abs(y - 300) for _, y in ends) <= 1.5, f'the road does not end on the route: {road}'


def check_road_under_route() -> None:
    def draw(picture):
        picture[287:313, 50:751] = GREY_BLUE  # 4 px of it shows at each side of the route
        picture[291:309, 50:751] = ROUTE

    assert_one_route(drawn((800, 600), draw)['roads'])


def check_pinhole() -> None:
    def draw(picture) -> None:
        picture[280:320, 50:751] = GREY_BLUE
        cv2.circle(picture, (400, 300), 4, LAND, -1)

    roads = drawn((800, 600), draw)['roads']  # the two short ways round the hole are one way
    assert len(roads) == 1, roads


def check_route_word() -> None:
    def mark(picture) -> None:
        picture[302:334, 386:390] = ROUTE  # a thin mark in the gap: a letter, not the line

    assert_one_route(drawn_route((50, 380), (420, 751), extra=mark))


def check_route_spur() -> None:
    def spur(picture) -> None:
        picture[256:292, 400:406] = ROUTE  # thinner than the line, as beside a dot on it

    assert_one_route(drawn_route((50, 751), extra=spur))


def check_bridge() -> None:
    def piece(start: int, end: int, *corners: tuple[int, int]) -> Piece:
        along = np.linspace(0, len(corners) - 1, 100 * len(corners))
        xs, ys = (np.interp(along, range(len(corners)), axis) for axis in zip(*corners))
        return Piece(start, end, np.column_stack([xs, ys, np.full(len(along), 9.0)]))

    # A slanted cut leaves the ends of a short gap to one side: less than the line is wide is still the same line.
    left = piece(1, 2, (0, 0), (100, 0))
    assert len(bridge([left, piece(3, 4, (110, 14), (210, 14))], 18)) == 1
    assert len(bridge([left, piece(3, 4, (110, 30), (210, 30))], 18)) == 2
    # Two ways from one fork are not a gap, however near their ends are.
    fork = [piece(1, 2, (0, 0), (20, -30), (100, -4)), piece(1, 3, (0, 0), (20, 30), (100, 4))]
    fork.append(piece(1, 4, (0, 0), (-100, 0)))
    assert len(bridge(fork, 18)) == 3


def check_order() -> None:
    def draw(picture):
        picture[50:56, 20:781] = GREY_BLUE  # longer than each route line
        picture[121:139, 100:301] = ROUTE
        picture[201:219, 100:601] = ROUTE
        picture[300:310, 100:251] = YELLOW

    roads = drawn((800, 600), draw)['roads']
    assert [road['route'] for road in roads] == [True, True, False, False], roads
    spans = [math.dist(road['points'][0], road['points'][-1]) for road in roads]
    assert spans[0] > spans[1] and spans[2] > spans[3], spans


def check_no_picture() -> None:
    png = cv2.imencode('.png', np.zeros((200, 300, 3), np.uint8))[1].tobytes()
    damaged = bytearray(png)
    damaged[png.index(b'IDAT') + 6] ^= 0xFF  # libpng prints its own line for this one
    for data in (b'', b'no picture', png[:60], bytes(damaged)):
        result = subprocess.run([sys.executable, __file__], input=data, capture_output=True)
        assert result.returncode == 1, result
        assert result.stdout == b'', result
        assert len(result.stderr.splitlines()) == 1 and b'Traceback' not in result.stderr, result


def check() -> None:
    check_crossing()
    check_ring()
    check_no_roads()
    check_thin_road()
    check_poor_picture()
    check_light_land()
    check_large_picture()
    check_white_road()
    check_short_main_road()
    check_short_link()
    check_route_hole()
    check_route_scrap()
    check_route_dot()
    check_routes_side_by_side()
    check_route_crossing()
    check_road_under_route()
    check_pinhole()
    check_route_word()
    check_route_spur()
    check_bridge()
    check_order()
    check_no_picture()
    print('ok')


if __name__ == '__main__':
    check() if sys.argv[1:] == ['--check'] else run()
