# Map Builder

Status on 2026-12-29: Big Boss approved the map format and the collision way, see "Decided by Big Boss". The editor is built and tested, with one map from straight above. The game does not read a map file yet.

An app that turns a screenshot or a hand drawing into a map file. The game Ride Roam (folder `../buildrideroam`; Three.js, Vite, TypeScript) reads that file and builds the map with 3D assets that Big Boss provides later.

## Web page

- The app is at https://ngnphchung.github.io/map-builder/
- Each push to `master` publishes it, after the tests pass.
- Maps stay in the browser of each machine. Move one with "Save map" and "Open map".
- The web page does not find roads in a picture. Only the local app does, see "Roads from a picture".

## What Big Boss wants

- A map from an image that shows, for example: a road with curves, holes, trees on both sides, walls, a dirt road.
- Two ways to start, one or both:
  - a screenshot of some corner in Google Maps, loaded into the app
  - drawing by hand, in a front-end application built for that
- Built by Big Boss with Python libraries and computer vision, not with an existing AI model.
- "Way 3" for reading the image: colour rules for the road, and a small self-trained classifier for the objects.

## Decided by Big Boss (2026-12-27)

- Two kinds of map, one format: a separate map, and a piece that joins today's road.
- The player always starts in the garage. The file has no other start place: it says where the garage is (2026-12-29), see "The garage".
- The road is a centripetal Catmull-Rom curve through its points.
- Collision belongs to the asset, never to the map file. Each new rock shape has 1 to 4 hidden convex pieces. A crash uses the pieces; riding and walking use their outline.
- The `modeling` session (`../3d-research`) makes 3 kinds of grass x 3 shapes, 5 new kinds of rock x 3 shapes, and small things (stones, ground plant, branch). Grass and small things are not solid. These 33 shapes are final, see "Assets".
- The game work is a story of its own in `../buildrideroam`. Big Boss says when it starts.

### Map file, version 1

```json
{
  "version": 1,
  "id": "corner-1",
  "gates": [],
  "roads": [
    { "id": "r1", "surface": "asphalt", "width": 10.6, "points": [[-160, 0, 3], [-60, 0], [0, 0], [60, 5]] },
    { "id": "r2", "surface": "dirt", "width": 4, "points": [[20, -40, -2], [20, -120, 1.5]], "ownHeight": true }
  ],
  "objects": [{ "id": "o1", "asset": "Rock_Single_A", "x": 40, "z": 14, "turn": 1.57, "scale": 1.1, "seed": 7 }],
  "walls": [{ "id": "w1", "asset": "Wall_Soil", "x": 30, "z": 40, "turn": 0, "pieces": ["Straight_A", "Curve_Left", "Straight_B"] }],
  "holes": [{ "id": "h1", "asset": "Road_Pothole", "x": 25, "z": 1, "turn": 0.4 }],
  "garage": { "id": "garage", "x": -30, "z": 22, "turn": 0 },
  "grass": [{ "asset": "Grass_Field_High_A", "plates": [[10, 5, 0], [11, 5, 3]] }],
  "land": [[30, -20, 1.5], [31, -20, 1], [-12, 8, -0.5]]
}
```

| Field | Rule |
|---|---|
| Units | Metres and radians, axes of the game: x and z on the ground, `turn` around y |
| `id` | Never used again after something is deleted, because a later save holds changes by id |
| `gates` | None: a separate map. Two: a piece that joins the road. Each is `{ id, x, z, height, turn, width }`; `height` is 0 for now. `turn` is the way you ride: into the piece at the first gate of the list, out of it at the second. At `turn` 0 the road runs along +X. Two pieces join when the turns are the same (approved by Big Boss, 2026-12-27) |
| `roads` | `surface` is `asphalt`, `dirt`, `sand` or `wet` (wet dirt), see "Road types". The road may turn back. A point is `[x, z]` or `[x, z, height]`, see "Road heights". `"ownHeight": true` is a road with its own height, no field is a road that follows the land, see "Land heights" |
| `objects` | Places in the world, not along the road. `asset` is the exact shape, so a new shape never changes an old map. `seed` makes the plant for trees and bushes; for grass and rocks it only changes the colour a little |
| `walls` | A row of whole pieces, see "Walls". `x`, `z`, `turn`: the start of the first piece. `pieces`: 1 or more names without the kind, in order, never an end piece |
| `holes` | `Road_Pothole` or `Road_Pothole_Giant`, fully on a road, no scale. The game adds the `_Lid` at the same place and turn |
| `garage` | `{ id, x, z, turn }`, at most one, only in a map without gates. No field means no garage, see "The garage" |
| `grass` | Squares of 4 x 4 m, see "Grass squares". No field means no grass |
| `land` | Heights of corners of the 4 m grid, see "Land heights". No field means flat land at 0 m |

- The curve is the one of `CatmullRomCurve3` in Three.js 0.188: type `centripetal`, not closed, y = 0, end points continued as Three.js does it. The editor and the game must both get the points of one shared test file.
- The editor runs these checks. The game does not load map files yet. When it does, it must run the same checks, because a file can be changed by hand.
- Limits of one file (`LIMITS` in `src/map-file.ts`). The game does not read map files yet. When it does, it must use these limits: 10 gates (a good map has 0 or 2), 100 roads, 10,000 objects, 200 walls, 1,000 holes, 500 points in one road, 5,000 points in all roads, 300,000 m of straight lines between the points of all roads, 100 pieces in one wall, 2,000 pieces in all walls, 20,000 grass squares, road point heights from 0 to 100 m (-100 to 100 m for a road with its own height), 100,000 land corners with heights from -100 to 100 m, every place at most 10,000 km from 0 in x and in z (only a check against broken files), every width at most 50 m.
- Not in version 1: generator seed and version, stable or generated parts.

### Assets

| Group | Names | Scale |
|---|---|---|
| Rocks, solid | `Rock_Single`, `Rock_Stack`, `Rock_Moss`, `Rock_Red`, `Rock_Basalt`, each with `_A`, `_B`, `_C` | 0.6 to 1.5 |
| Grass and small things, not solid | `Grass_Short`, `Grass_Tall`, `Grass_Plume`, `Stones`, `Plant_Low`, `Branch`, each with `_A`, `_B`, `_C` | 0.8 to 1.25 |
| Holes | `Road_Pothole`, `Road_Pothole_Giant` | none |

Scale ranges of the game's kit (`src/assets.ts`), the same in the game:

| Names | Scale |
|---|---|
| `Tree_Pine`, `Tree_Coconut`, `Tree_Dalat`, `Tree_Almond`, `Tree_Banana` | 0.6 to 1.3 |
| `Tree_Banyan` | 0.7 to 1.3 |
| `Tree_Bamboo` | 0.85 to 1.3 |
| `Tree_Flame` | 0.95 to 1.3 |
| `Bush_Green`, `Bush_Reed`, `Bush_Bougainvillea` | 0.8 to 1.1 |
| `Rock_Boulder`, `Rock_Slabs`, `Rock_Karst`, `Rock_Pile` | 0.6 to 1.1 |

Sizes are in `../3d-research/nature/nature-spec.md` and `../3d-research/road/road-spec.md`. The nodes `<name>_Hull_1` to `_Hull_4` are for collision only: never drawn, never in the editor or the map file. The game's own trees, bushes and rocks are in its kit.

### Walls (approved by Big Boss, 2026-12-27)

- Six kinds: `Wall_Upright`, `Wall_Stone`, `Wall_Slope` with the piece `Straight`; `Wall_Soil`, `Wall_Dirt`, `Wall_Rock` with `Straight_A` and `Straight_B`. All have `Curve_Left` and `Curve_Right`. The asset of a piece is `<kind>_<piece>`.
- At `turn` 0 a row runs along +X, the road is on the -Z side and the hill on the +Z side. No scale.
- Walls placed by hand may overlap other walls. Random walls never do.
- Each piece starts where the one before it ends. The steps are in `../3d-research/wall/wall-spec.md`.
- The game always adds both ends: `<kind>_End_Start` at the start of the row, `<kind>_End_Finish` where the next piece would start. They are not in the file.
- The hill goes 8.4 to about 14 m behind the wall. A road, a solid object or the garage (house and keep-free zone) in the area of the row, with its ends, is an error.

### Road types (`sand` and `wet` approved by Big Boss, 2026-12-28; the game has only the look of asphalt)

- `sand` and `wet` act like `dirt` in the editor: 4 m wide at first (an estimate), no middle line, no bridge.
- `wet` is always wet. It does not depend on rain.
- The editor shows the road colours of `modeling` (`../3d-research/dirt/dirt.ts`), on the map and on the cards.
- `sand` and `wet` give less grip than `dirt` (decided by Big Boss, 2026-12-28; not built yet). The game takes the grip from the type of the road, so the map file needs no field for it.

### Road heights (approved by Big Boss, 2026-12-27; the game has no heights yet)

- The third number of a road point is its height in metres. On a road that follows the land (the default) it is the height above the land, 0 to 100. On a road with "Own height" it is measured from 0 m, -100 to 100. Missing means 0, so older files stay valid. Any road may have heights, also one that is not asphalt.
- The line in x and z does not change: it is still calculated with y = 0. The height is a second curve over the distance `s` along that line, measured as for the bridges below.
- That curve is a monotone cubic through `(s_i, h_i)`: it goes through every height and never past it. With `d_i = (h_{i+1} - h_i) / (s_{i+1} - s_i)`, the slope `m` is 0 at both ends of the road. At a point between, with `l` and `r` the lengths before and after it, and `a` and `b` the values of `d` before and after it: `m = 0` if `a b <= 0`, else `m = 3 (l + r) / ((2 r + l) / a + (r + 2 l) / b)`. A part shorter than 0.000001 m has `d = 0`.
- Between two points, with `L` the length and `t` from 0 to 1: `h_i (1 + 2 t) (1 - t)^2 + m_i L t (1 - t)^2 + h_{i+1} t^2 (3 - 2 t) + m_{i+1} L t^2 (t - 1)`. The editor and the game share the test file `test/road-heights.json`.
- Between two flat points the steepest place is 1.5 times the average climb. Only a warning: more than 12 % on asphalt or 18 % on the other types at the steepest place. The numbers for asphalt and dirt come from the road research of `modeling` and are not tested in the game; 18 % for `sand` and `wet` is an estimate.
- Only a warning: two roads that meet or cross at the same level with more than 0.1 m between their heights, a road that is not at height 0 at a gate, and a gate on land that is not at 0. The editor stops after 100 warnings about two roads that meet, and after 100 warnings about a step in the land between two roads. The gate `height` stays 0 for now. The steep road and hill top warnings use the whole height, with the land.
- Only a warning, one for each road: a hill top so sharp that the bike leaves the ground below its top speed of 161 km/h. The speed is `sqrt(9.81 / -h'')` in m/s, with `h''` the second derivative of the height over `s`; the lowest one counts. Between two flat points it is `L sqrt(9.81 / (6 H))`, with `H` the height between them: a 100 m long climb may be about 8 m high. Not tested in the game.
- Open, for the plan of the Ride Roam session: what is beside a road that its points lift above the land, and what may stand there. Such a road has upright sides in the editor. An earth slope made by the game is only good for a few metres: at 100 m height it would be 150 m wide on each side. Hills are written in the file, see "Land heights". The editor does not check what stands beside a raised road.

### Land heights (approved on 2026-12-29; built in the editor, not in the game)

The land is flat at 0 m until it is painted with the Land tool.

**In the file**

- `land`: `[[column, row, height]]`, an optional field. One entry is a corner of the 4 m grass grid: x = `column * 4`, z = `row * 4`. The height is in metres, in steps of 0.1, from -100 to 100.
- Corners at 0 are not written, and no corner is there twice. Without a painted corner there is no field, so a flat map is the same file as before.
- At most 100,000 corners, about 1.6 km² of hills. Every corner is at most 10,000 km from 0 in x and in z.
- Between corners the height goes straight, over two triangles for each square. The diagonal goes from corner `[column, row]` to `[column + 1, row + 1]`.
- `"ownHeight": true` on a road: the land does not move the road, and the land bends to it. No field means "Follow the land".

**Exact heights** (the editor and the game must get the same numbers; all numbers are estimates)

1. Smoothing at `s` metres along the middle line of a road with length `L`, measured as for the road heights: the plain mean of the painted land at 41 places, evenly from `s - w` to `s + w`, with `w = min(20, s, L - s)`. So an end of a road has exactly the land under it, and two ends at one place have the same height, also on a closed ring.
2. Meetings (a crossing, or an end on another road), for roads that follow the land: both roads are level for 10 m along their line on each side of the meeting, at one shared height `H`. `H` is the height of the road with "Own height" there, else the smoothed height of the road that comes first in `roads`. From 10 to 50 m the road goes from `H` to its smoothed height with `t * t * (3 - 2 * t)`. Two meetings on one road whose level parts are less than 80 m apart: the road goes from one `H` to the next with the same formula. When level parts overlap on a road, those meetings are one group with one `H`. A group can go on over more than one road. Its `H` is that of its first meeting with a road of "Own height", else that of its first meeting. "First": look at the roads that follow the land in the order of `roads`; on the first one that has a meeting of the group, take the meeting nearest to its start; at the same place (less than 0.000001 m apart), the one with the other road that comes first in `roads`, and with the same other road a crossing before an end. A closed ring (its first and last point have exactly the same x and z) goes on over its join: a meeting near one end also counts from the other end, so both ends have the same height. "First" counts from the start of the ring, without these copies. The heights of the road points are added after that.
3. Land beside roads, at each corner of the grid. `d` = distance to the nearest place of the middle line, `h` = the height there without the point heights of a road that follows the land. Level part: `d` up to `max(9.5, width / 2 + 6)`, so that every triangle under a road is level. Past it, the land may differ from `h` by at most 1 m for each 1.5 m.
4. Who wins: each road limits the land in turn. The order goes by the distance past the level part (`d` minus its half width, 0 inside it), the farthest first and the nearest last. When that is the same, for example inside two level parts, it goes by `d`, and then the road that comes first in `roads` is last. So a level part always wins over a bank. Two near roads with a large difference have a step between them. A warning says so where, at one corner, the heights that the two roads allow are more than 0.5 m apart.
5. The garage wins over everything: the land under it stays at 0. These are the corners of every square of the grid under its flat zone (house, door zone and drive, see "The garage"); a square that only touches the zone does not count. `land` corners of the file there count as 0 from the start, also for the smoothing in rule 1. For a garage at x 8, z 21.5 with `turn` 0 they are columns 0 to 4 and rows 1 to 8.
6. Steep roads: more than 12 % on asphalt and 18 % on the other types, with the land in them.

- `test/land-heights.json` holds cases that the editor and the game share: a map, the land at some places and the height of some road places.
- The game draws the 4 m grid of the file for painted maps. A painted map holds hills up to 100 m, never a mountain of the game (up to 2 km).
- Known limit: because of the 4 m triangles, the land can stand up to about 11 cm above a road in steep valleys and bends, and near a road end on hills. The editor paints hills under the roads, so it does not show this. A road that crosses itself on a hill gets no warning when its two passes are at different heights there.
- Not there yet: bridges on hills, and heights in the game.

### Grass squares (approved by Big Boss, 2026-12-27; built in the editor, not in the game yet)

- One entry for each plate name, with a list of `[column, row, turn]`. The middle of a square is at x = `column * 4 + 2`, z = `row * 4 + 2`. `turn` is 0 to 3 quarter turns, positive as in Three.js. No scale. A square has one plate.
- Names: `Grass_Field_High` and `Grass_Field_Low` with `_A`, `_B`; `Grass_Field_Mix`, `Grass_Plate_High`, `Grass_Plate_Low` and `Grass_Plate_Mix` with `_A`, `_B`, `_C`. The names with `_Far` and the light grass (`Grass_Little_*`) are for the game only, never in the file. Sizes and rules: `../3d-research/grass/grass-spec.md`.
- `Grass_Field_Mix_A` is the border between high and normal grass. Its high side for turn 0, 1, 2, 3 is -Z, -X, +Z, +X.
- The editor chooses the plate and the turn, so the game needs no rule for them.
- A painted High field takes `Grass_Field_High_B`, the dark one, for about 1 of 3 squares.
- A square may touch or cross a road. The game leaves out the blades nearer than 0.4 m to the road edge and the ground part of such a plate. "Nearer" counts from the foot of a blade. `modeling` tested this on the game road with this grid (2026-12-27): it works, also in bends; high blades can hang over the road edge a little. Not tested: junctions, dirt roads, raised roads. Without this cut the game would leave out the whole square, and about 3 m beside the road would stay bare. The file is the same.
- Grass stands on the land, also on painted hills: a square of grass is one square of the same 4 m grid. The game today leaves out squares where the ground is not at height 0, so it needs a new rule when it gets heights. The editor gives no warning.
- A file with an unknown plate name, a square that is not in whole numbers or a square more than 10,000 km from 0 is not opened.

### Bridges (asked for by Big Boss, 2026-12-27; built in the editor, not in the game)

When two asphalt roads cross, one goes over the other by itself. The numbers are first estimates and are not tested in the game.

```json
"bridges": [{ "road": "r2", "from": 129.4, "to": 150.6, "ramp": 109.5, "height": 6.2 }]
```

- The road later in `roads` goes over. A crossing means that both middle lines cross and both roads go on past the other one. A road that only ends at another road is a junction: it stays flat.
- `from` and `to`: the flat top, in metres along the middle line of `road` from its first point. Measured as the sum of straight lines between samples of the curve, taken as in `lineOf` (`src/curve.ts`): the part between two points gets as many samples as its straight length / 0.5 m, rounded up, but at least 16. One length has one height over the full width of the road. `ramp`: the length of the ramp before `from` and after `to`. `height`: the top of the road above the ground. All other parts of a road have the height of its points.
- Height in a ramp, `d` metres from its foot, with `b` = 32 and `g` = `height / (ramp - b)`: up to `b` it is `g d^2 / (2 b)`; then `g (d - b / 2)`; in the last `b` metres `height - g (ramp - d)^2 / (2 b)`. So `g` is the steepest slope, and the foot and the top are round.
- The slope is always 8 %, so a ramp is 109.5 m. The upper road needs about 120 m on each side of the middle of the crossing, 240 m in all. With `b` = 32 about half of the weight stays on the tyres at the top speed of 161 km/h (calculated). A slope of 12 % needs `b` = 48 for the same, and saves only 10 m.
- Under the flat top the road is open: the deck is 1.2 m thick, so 5 m stay free. A ramp is solid down to the ground, its sides stop the bike and the feet. Solid objects and walls on or under a raised road are already errors, because no solid object or wall may touch any road.
- Crossings near each other on one road get one long bridge.
- No bridge, only a warning, and the crossing stays flat: the road is too short for the ramps, another road touches a ramp, another road touches the flat top without going under it or ends on it, the road itself comes back to within one road width of its own raised part, one of the roads is not at height 0 there, or the land under the crossing or its ramps is not at 0, also where a road lifts it. Bridges on hills are a later step. There is never a bridge over a bridge.
- One crossing gives a flat top with room only for the lower road itself. Any other road next to it, of any type, touches a ramp, so there is no bridge. There is room for more roads only between two crossings that share one long bridge.
- Only asphalt makes a bridge. The other road types may pass under the flat top. A road that crosses itself stays flat.
- A hole belongs to the highest road that it is fully on.
- The editor works out `bridges` from the roads and the land on every save and does not use the ones in a file it opens. It does this in a web worker, so the page never stops (Big Boss, 2026-12-27): a normal file at the limits takes up to about 1.5 s when it is opened. 100 roads on top of each other took 3 s, with different heights 21 s. A save waits for the result. The game only reads them. No field means no bridge.
- The models `Bridge_Over` and `Bridge_Over_Ramp` (`../3d-research/tunnel/tunnel-spec.md`) do not fit these bridges: they are straight, only for a right angle, their ramps are 77.75 m without rounding, and nothing can ride on them. So the game makes the deck and the ramps in code, along the curve.
- Open: pillars, rails and the look of the deck (`modeling`). The game has no heights yet. Big Boss decided on 2026-12-27 to add road heights to the game; the Ride Roam session makes a plan first. Until it is built, the game keeps every road flat. In a tight bend the inner edge of a ramp is steeper: 1.04 times at a radius of 150 m, 1.36 times at 20 m.

### The garage (approved by Big Boss, 2026-12-29; built in the editor, not in the game)

The garage is the start point of a separate map: the house with its garage, the door zone in front of the door, and the drive.

- In the file: `"garage": { "id": "garage", "x": 8, "z": 21.5, "turn": 0 }`. No field means no garage. A new map has none. A map has at most one.
- It can stand at any place and at any angle. `turn` is in radians, in the same direction as the `turn` of a wall. At `turn` 0 the door looks to -z.
- Sizes in metres, from `x`, `z` along the own axes of the garage (at `turn` 0 they are the axes of the map):

| Zone | x | z |
|---|---|---|
| House (outer walls) | -7.05 to 7.05 | -8.3 to 8 |
| Door zone (keep-free zone) | -7 to 7 | -13.5 to -8.3 |
| Flat zone (house, door zone and drive) | -7.05 to 7.05 | -16.2 to 8 |

- The player starts in the house, at x -0.4, z -2.3 in these axes.
- The door zone is calculated from the door numbers in `../buildrideroam/src/house-plan.ts`, not tested: the door swings over x -6 to 6, z -12.7 to -8.3.
- Errors: a solid object or a wall in the house or the door zone, a road that crosses the house, and a file with a garage and gates ("a map with gates has no garage"). Such a file still opens, and the garage or the gates can be deleted.
- Warnings: "no garage and no gate: the player has no start place", "the painted land under the garage is not used" and "grass is under the garage".
- No check that a road reaches the garage, and none for the height of that road: the bike can ride on the grass to a road (Big Boss, "no strict").
- The land under the flat zone is always at 0, and the Land tool does not paint there. Painted land that was there before stays in the file, is not used, and comes back when the garage moves away.
- Grass, Brush, Row and Random leave the house and the door zone free. Grass that was there before is not removed.
- In the editor: the card "Garage" is beside "Gate". A click puts the garage there, another click moves it and keeps its turn. A selected garage can be dragged, turned (its round handle or "Turn (degrees)") and deleted, not copied; each is one undo step. A road or a thing that lies on it is chosen first. In a map with gates the Garage tool says "A map with gates has no garage". In a map with a garage the Gate tool says "Delete the garage first: a map with gates has no garage". The outline of the door zone shows while something is added.
- The game still has its own fixed house (`../buildrideroam/src/house-plan.ts:15`) and reads no map files. So the garage of a map has no effect in the game yet.

## The editor

The map was Canvas 2D at first (2026-12-27). On 2026-12-29 Big Boss chose one 3D map in place of the flat map and the 3D view. The same day Big Boss chose the top view only, as in the reel: a plain white board, no background and no ride. The flat map, the ride and the drawn sky are deleted; they are in the git history.

- One map with the 3D models, seen only from straight above, see "The map".
- The tools are in a tray at the bottom, with the tabs Select, Roads, Nature, Walls, Grass, Land, Holes and gates and Screenshot. The map ends where the tray starts, so the tray hides nothing. A tab takes the tool of its last card. "Hide" folds the tray to its tabs. It is off while "Set scale" is on, because the distance is typed in the tray.
- A card shows a picture, a name and the size in metres. A road card shows a colour and the width, the gate a line, the garage and a Land card a colour; these three have no size. In "Nature", "One" places one thing of one card, "Brush" paints the ticked cards of one group and "Row" puts them along a line. In "One", another group takes its first card. In "Brush" and "Row", the last ticked card stays. A click on a card in "One", Grass, Walls or Holes turns Random off.
- The panel at the top left has the files and the notices. Files of the tray: `src/Tray.tsx`, `src/Card.tsx`, `src/tabs.ts` (which tab belongs to a tool).
- The bar between the map and the tray has Undo and Redo, and for the selected road or thing its fields and the buttons Copy, Extend start, Extend end, Delete and Done, each only where it works. A selected road also has "Follow the land" and "Own height" (see "The Land tool"), the height of the chosen point, and "Steepest" of the whole height with the land. For several chosen objects it has their number ("12 objects"), Copy, Delete and Done. Its height is always the same, so the map does not move when something is selected. There are no keys for Copy and Extend. Files: `src/SelectionBar.tsx`, `src/handles.ts` (where the handles are).
- Turn: a selected object, hole, gate, wall or the garage has a round handle. Drag it around the thing, with Shift in steps of 15 degrees. A wall turns around its start. One drag is one undo step.
- Copy: the copy of an object or a wall stands beside the first one, 0.5 m away toward +X, or toward -X at the limit of the map. The copy of a hole goes along its road to the first free place, forward and then back, up to 20 m. The copy is selected, so more clicks make a row. Not for roads, gates and the garage.
- Extend: the (+) at an end of the selected road, or the buttons "Extend start" and "Extend end". Click to add points, or hold and drag to draw; the drag can start on the (+). Enter, a double click, "Done" or the release after a drag ends it as one undo step, Escape changes nothing, Backspace takes the last new point. The new points have the height of that end. Surface and width stay. Undo in the middle drops the new points and ends it.
- Screenshot: click two points and type the real distance, then move and turn the picture. It lies on the ground, under the grass, the roads and all things. It is never saved in the map file. Its fields are in the tab Screenshot, which also opens when a picture is pasted or dropped. Its size on the map and the roads in it: see "Roads from a picture".
- Road: click to add points, or hold and drag to draw. Enter, a double click or the release after a drag ends it, Escape cancels, Backspace removes the last point. During a drag the road itself shows, with its width and colour. A drawn road keeps few points, with extra ones on both sides of a sharp corner, so it stays within about 3 m or 6 pixels of the mouse line, the larger one (est.). Escape or a lost pointer during a drag takes away only what the drag has drawn. Drag a point to correct it. Wall: click to place the start, then add pieces with buttons. The road curve comes from Three.js, same version as the game.
- Brush: fills a painted area with mixed trees, rocks or grass, with random shape, turn and size, none on a road.
- Row: hold and drag a line, and the ticked cards stand along it at an equal distance, the field "Distance (m)", 1 to 50 m, first 5 m. A number outside it gives a notice and the last good one stays. The things show while you pull, and release keeps them as one undo step. Escape takes them back. A click without a drag places one. Shape, turn, size and mix are random as with the brush, and each thing keeps its look when the line changes. Nothing stands on a road, a wall, another trunk or the garage, the same as with the brush: that place stays empty, and the others do not move up. The row ends at the limit of the map and at the limit of objects.
- Several objects: in Select, Shift + drag draws a box, also when it starts on a thing or a road (a handle comes first). The objects with their foot inside the box are chosen, each with a blue ring. A new box replaces the old choice, a box with one object selects it as a click does, an empty box ends the choice. Only objects: no roads, walls, holes, gates or garage.
  - A drag on one of them moves all by the same metres. At the limit of the map all stop together, so the distances stay.
  - "Copy" puts a copy of the whole group beside it, its width plus 0.5 m toward +X, or toward -X, and chooses the copy. Without room on both sides, or at the limit of objects, nothing is copied and a notice says why.
  - "Delete", Delete and Backspace remove all of them. Each move, copy and delete is one undo step. After undo or redo the objects that are still there stay chosen.
  - "Done", Escape, a click on empty ground, another tool or a click on a thing that is not chosen ends the choice. A click on a chosen object keeps it.
- Grass: paints squares of high, normal or mixed grass, as a field or as single plates. Painting over a square replaces it, Alt + paint removes grass. It leaves out wall areas and the garage. The pieces between high and mixed grass are chosen and turned by themselves.
- The Land tool (tab "Land"): Raise, Lower and Clear change the height of the land under the circle. "Radius (m)" is 1 to 50 and "Step (m)" is 0.1 to 10, first 0.5.
  - One press is one step: each corner changes once, also when the mouse goes over it again. The next press adds one more step. Clear brings the land back to 0.
  - Between two neighbour corners the brush never makes the land steeper than 1 m up on 1.5 m: the land around goes along. Under the garage and its drive the land stays at 0.
  - One press is one undo step, and Escape during a stroke takes it back. The height of the land at the mouse stands beside the scale bar.
  - Each road has a choice. "Follow the land" (the default): the road takes the height of the land under its middle line, smoothed, and the land beside it is level with it. "Own height": the height is measured from 0 m, and the land bends to the road, up or down.
  - Changing the choice keeps each point of that road where it is, inside the height limits and rounded to 0.1 m; another road that meets it can move up or down. Back to "Follow the land", a point below the land goes up to the land. One undo step.
  - Files: `src/land.ts` (one stroke), `src/ground.ts` (the height of the land and of the roads on it), `src/meetings.ts` (where roads meet), `src/scene-land.ts` (the board and the hills).
- With a card of One, a hole, the gate, the garage or a wall, a half clear picture hangs at the mouse. It shows what the next click places, with the same place, turn and size, and there is none where a click would be refused. The next object is rolled before the click. There is no picture with a finger or a pen, or while a mouse button is held. With Random on only the gate and the garage have one, as Random does not change them.
- A card stays taken after a click. "Done" (at the right of the tabs) or Escape goes back to Select. Escape first drops a road that is being drawn.
- Random (a switch beside the cards of One, Brush, Row, Grass, Holes and Walls): one click or stroke picks the number, types and radius by itself. For Row it picks the mix only: the distance stays the one in the field.
- A random wall needs a road within 30 m. It runs along that road and faces it.
- Problems: errors are shown live and block Save. A tight bend is only a warning: this is not built, because the smallest bend radius is still an open question.
- Autosave in the browser.
- A click selects the thing that is seen under the mouse, so a click on the leaves of a tree selects the tree, also over a road. To work on the road under a tree, click beside the leaves. A drag that starts on the leaves moves the tree; Space + drag moves the map.
- Two parts come from Big Boss's project dotto (https://github.com/NgnPhcHung/dotto): the camera of the first flat map (replaced by `src/top-view.ts` on 2026-12-29) and the autosave (`indexeddb-store.adapter.ts`). The editor state lives outside React, as in dotto. Each undo step keeps the whole map.
- Not in the first version: online saving. There is no "Find road" button: the search starts by itself.

### The size of the map (asked for by Big Boss, 2026-12-29)

- The map starts with 200 km from the middle to each side: up, down, left and right.
- When something comes within 10 km of a side, that side gets 200 km more. The other sides stay.
- This counts for roads, objects, walls, gates, holes, the garage, grass, painted land and the screenshot.
- When the far thing is deleted, the side goes back. The size is not saved in the map file.
- A click past a side places the thing there, and the board grows round it.
- Far out, things can shake a little, because the graphics card is less exact there.

### Roads from a picture (asked for by Big Boss, 2026-12-29)

**How to use it**

- Upload, paste or drop a picture of a normal map view. The search starts by itself.
- The camera shows the whole picture. The found roads come as normal asphalt roads that you can edit.
- One undo takes all of them away.
- It finds the blue route line of a map app, and the main roads (yellow and grey-blue). It finds no white streets.
- The route line becomes 12 m wide, a main road 8 m.

**What it needs**

- It runs only in `npm run dev`, never in the built app or on the web page. The picture goes only to your own computer.
- [`uv`](https://docs.astral.sh/uv/) must be installed. It runs `tools/find_roads.py`.
- The first search needs internet and is slow, because `uv` gets Python and the libraries.
- A search stops after 120 s. A message says why a search failed. Drawing by hand still works.

**Map size**

- The field `Map size 1 : [x]` sets how large the picture and its found roads are on the map.
- `1 : 5` means that 5 m in real life are 1 m on the map.
- The first value is 5. The range is 1 to 1,000.
- The last value is used again for the next picture, until the page is opened again without a kept picture.
- The long side of a new picture counts as 250 km in real life. "Set scale" corrects it: type the real distance, and the map gets that distance divided by x.
- The picture and its found roads change together. They also move and turn together. Roads made by hand do not change. Potholes and objects on a found road do not move with it.
- The widths of the roads do not change with x.
- A change that breaks a limit of the map is refused with a text.
- After an undo the roads go back, but the picture does not. Use redo, or change the picture again: then the roads lie on it again.
- "Remove screenshot" keeps the roads.

**Limits**

- A map holds at most 100 roads and 300 km of roads together, also the ones drawn by hand. The point limits of the map file count too.
- Roads that do not fit are left out. The route line goes on the map first, then the longest main roads. A message says how many were left out.
- Roads that were left out do not come back with a larger x. Load the picture again, after one undo.
- Satellite pictures are weak.
- Yellow road signs can give a few short wrong roads. Delete them by hand.

Files: `src/find-roads.ts`, `src/picture.ts`, `src/picture-store.ts`, `src/PictureFields.tsx`, `tools/find-roads-server.ts`, `tools/find_roads.py`. Check the script with `uv run tools/find_roads.py --check`.

### The map (3D view approved by Big Boss on 2026-12-28, the only map since 2026-12-29)

The map shows the real models from straight above, with north (-Z) at the top. The camera does not tilt or turn (Big Boss, 2026-12-29), and there is no perspective: one metre has the same size everywhere on the screen, also on a raised road. The map opens on the garage with 100 m of ground from top to bottom, as "Fit to garage" does. Without a garage it opens on x 0, z 0, and that button is off. A map with errors opens too, to find the mistake.

| Input | What it does |
|---|---|
| Left click or drag | The chosen tool. A road tool adds a point with a click and draws the road with a drag, until the release. Select on empty ground moves the map |
| Shift + drag, with Select | The box: the objects whose foot you see inside it are chosen, also a foot under a roof or a tree |
| Right or middle drag, or Space + drag | Moves the map |
| Wheel, pinch, + and - | Zoom, from 4 m to 500 km of ground from top to bottom. The wheel goes to the mouse |
| Click on a tree, rock or wall | Selects what is seen under the mouse, not the ground under it |
| Road point | The selected road has a ball at each point. Drag a ball to move the point. Above the chosen ball on the screen stands an arrow: drag it up or down on the screen for the height, 0.1 m for a pixel at each zoom, 0 to 100 m above the land, or -100 to 100 m on a road with "Own height", one undo step |
| Turn handle, (+) at the ends of a road | See "The editor". |
| Brush, Grass, Land | The circle lies on the ground. Alt still erases with Brush and Grass |
| Undo, redo, Delete, Enter, Escape | See "The editor" |

- Objects, walls, roads, Brush, Row, Grass and Land are placed where the mouse meets the ground, also under a raised road. A hole goes on the road that you see, but not on a road that is under another one: the editor then says so and places nothing. A new gate takes its place from the road that you see and stands on the ground, also under a raised road. Where roads lie over each other, its turn and width can be those of the other road.
- A dragged thing keeps its distance to the mouse, so it does not jump. A road point and a gate keep their height.
- An arrow in each gate shows the way of riding.
- A road has edge lines where it is above the land beside it. Where the land is at 0, that is where its points or a bridge lift it. On hills it is more than 0.2 m. The lines stop before a junction at the same height. A road surface has one colour at every slope.
- The blue and red marks are drawn on top of everything, so the mark of a thing under a roof or a tree can be seen.
- If the browser has no WebGL, or a model file is missing, a message says so in the middle of the map, with the button "Try again". The files, undo and the autosave still work, so no work is lost.
- An unknown name in the map is a red box of 1 m.
- Different from the game, or not decided there yet: a hole is a dark patch, a raised road has plain sides down to the ground, a bridge has no pillars or rails, a gate is a plain frame 5 m high, the garage and house stand 5 mm higher, and the seed of rocks and grass changes nothing.
- Hills are a topographic map seen from above: colour by height (0 m white; up blue-green, green, yellow, brown; down blue), a thin line every 0.5 m and a stronger one every 5 m. Lines nearer than about 6 pixels to each other go away. Hills cast no shadow and hide nothing.
- Painted grass is a flat colour, as in the reel: dark green for high, middle green for mixed, light green for normal grass. It lies under the roads and over the screenshot. The map does not show the blades of the game.
- The board (Big Boss, 2026-12-29, "top view like reel"): plain white with small dots. It has no frame and no drawn end: outside it the colour is the same, only the dots stop. The dots stand at whole metres; their distance changes with the zoom, so they never get dense. How it grows: see "The size of the map". There are no shadows.
- Files: `src/View3d.tsx` (the scene in the page, loaded after the page), `src/top-view.ts` (the camera from above), `src/tools3d.ts` (the mouse), `src/freehand.ts` (few points for a road drawn by hand), `src/marks.ts` (balls, arrow, handles and lines), `src/scene.ts` (map to Three.js scene), `src/pick.ts` (what is under the mouse), `src/mark-lines.ts` (where the lines lie), `src/models.ts` (reads the model files), `src/road-shape.ts` (heights and shape of a road, without Three.js).

The models and the tree code are copies. When `modeling` or the game changes them, copy them again from this folder and run `npm test`:

```sh
cp ../3d-research/{nature/nature,grass/grass,wall/wall,road/road,house/house,garage/garage}.glb public/models/
cp ../buildrideroam/public/kit.glb public/models/
```

- Not `../3d-research/map/kit.glb`: that is another version.
- `src/plant.ts` is `../buildrideroam/src/plant.ts` with two changes to keep: `recipeNames` with its helper `recipesOf`, and `randomOf` from the game's `layout.ts` inside the file instead of an import.

The pictures on the cards of the tray are made from the models, into `public/pictures/cards.webp`. Make them again when a model, `src/plant.ts` or the list of assets changes:

1. `npm run dev`, then open http://localhost:5175/pictures.html. This page is not part of the build.
2. Save the file with the link into `public/pictures/`.
3. Copy the table from the page into `cardMetres` in `src/pictures.ts`.
4. `npm test`.

First sketch and data flow:

```
+-----------------------------------------------+
| [Load screenshot]  [Find road]  [Save map]    |
+----------+------------------------------------+
| Road     |   screenshot or empty page         |
| Dirt road|        o----o                      |
| Tree     |   T   /   T  \    T                |
| Wall     |  o---o        o-----o   (hole)     |
| Hole     |   =====wall=====                   |
| Scale    |                                    |
+----------+------------------------------------+
```

```mermaid
flowchart LR
  SHOT["Screenshot"] --> SCALE["Set the scale"] --> FIND["Find road and objects<br/>(Python, computer vision)"] --> EDIT["Editor: correct and add"]
  HAND["Empty page"] --> EDIT
  EDIT --> FILE["Map file (JSON)"] --> GAME["Ride Roam places the assets"]
```

- Hand drawing needs no computer vision: the app already knows every point.
- The image is read once, before the game runs. The game only reads the map file.
- Code checks the file and rejects bad data, such as a tree on the road.

## Reading the image

Built for the roads of a normal map view (`tools/find_roads.py`), see "Roads from a picture".

| Step | Algorithm | Library |
|---|---|---|
| 1. Find the route line and the main roads | Colour ranges in HSV. The most common colour is the land, never a main road | OpenCV `inRange` |
| 2. Clean the masks | Morphology: close small gaps, remove dots | OpenCV `morphologyEx` |
| 3. Road middle line and width | Skeleton and distance transform | scikit-image `medial_axis` |
| 4. Roads | Cut at crossings, join short gaps in the route line, drop short pieces | own code |
| 5. Fewer points | Simplify each line | OpenCV `approxPolyDP` |
| 6. Pixels to metres | In the browser, with `Map size` or "Set scale" | own code |

A picture up to 2048 px on its longest side is made 2x larger before the search.

Not built (proposal):

| Step | Algorithm | Library |
|---|---|---|
| Dirt roads | Colour ranges in HSV | OpenCV `inRange` |
| Trees and holes | Connected components find each blob, the trained classifier names it | OpenCV `connectedComponentsWithStats`, PyTorch |
| Walls | Simplify the outline to straight lines | OpenCV `approxPolyDP` |

Known limits:

- It needs a top view. A photo from the road does not fit.
- Normal map view: labels and icons can cut the road line. Trees, walls and holes are not in the image.
- Satellite view: colour rules are weak, because roofs, soil and shadows look like road. The road may need a trained model too. Walls are hard to find and holes are too small to see.
- Trees that cover the road break its line. A flat image has no hill heights.

## What the game needs first

From reading the code of `../buildrideroam` on 2026-12-27.

| Need | Game today |
|---|---|
| A road that can turn back or cross itself | One `z` for each `x`, bends repeat every 2.4 km: `onRoad` in `src/road.ts:32` |
| A list of objects for the whole map | The same objects in every 80 m: `src/layout.ts:15` to `108` |
| Holes | The ground height is never below 0, it only rises for rocks: `groundHeight` in `src/layout.ts:347` |
| Dirt, sand and wet roads | One road surface, asphalt: `ROAD_BANDS` in `src/world.ts:50` |
| Walls | Solid today: trees, boulders, rails, house: `hardAt` in `src/layout.ts:320` |

Many game files use `onRoad` and the lists in `layout.ts`, so the free road is a large change. Hills are a separate, expensive step: the bike is always at height 0 (`src/main.ts:145`).

## Build plan of the editor (approved by Big Boss, 2026-12-27)

Vite, TypeScript, React for the panels, Three.js 0.188.0 for the map and the curve. Tests with `node --test`. One task at a time:

1. Done: map file, its checks, and the shared test file for the curve (`test/curve-points.json`).
2. Done: canvas base with zoom, move, grid, garage and keep-free zone (at a fixed place until step 19). Start it with `npm run dev`, port 5175.
3. Done: roads, undo and redo.
4. Done: objects, holes and gates.
5. Done: brush, smooth with 3,000 objects.
6. Done: open, save, autosave and the list of problems.
7. Done: screenshot (scale, move and turn). It is kept only in the browser, until "Remove screenshot".
8. Done: walls, the new format in the checks and the wall tool.
9. Done: bridges, calculated in a web worker, with two buttons on a selected asphalt road: "Over other roads" and "Under other roads". They move the road to the end or the start of `roads`. The map shows the flat top with a dark edge and the ramps with a lighter edge.
10. Done: road heights.
11. Done: grass squares.
12. Done: road types `sand` and `wet`.
13. Done: warning for a sharp hill top.
14. Done: 3D view.
15. Done: one map from straight above on a white board, in place of the flat map and the 3D view.
16. Done: land heights with a brush, and for each road the choice "Follow the land" or "Own height".
17. Done: no 2,000 m limit and no frame: the map grows.
18. Done: roads from a picture, and the `Map size` field.
19. Done: free garage, see "The garage".

## Build order of the whole project (proposal)

1. The check of the map file, with the shared test file for the curve.
2. The editor, with a screenshot as background. Already usable without computer vision.
3. In the game: a road that can turn freely, and the collision of the rocks.
4. The game loads a separate map.
5. The game loads a piece that joins today's road.
6. "Find road" with OpenCV, then the trained classifier for the objects.

The road part of step 6 is done, see "Roads from a picture". The classifier for the objects is not started.

## Google Maps terms (checked on 2026-12-27, not legal advice)

- The [terms for normal users](https://www.google.com/help/terms_maps/) have no rule about tracing roads. They do forbid making "a new product or service based on Google Maps". They do not say if a free online game counts, so a small risk stays.
- The clear ban on tracing roads is for [Maps Platform API customers](https://cloud.google.com/maps-platform/terms). That page was only partly read.
- Proposal: keep the screenshots out of the game and out of git.
- Other source: OpenStreetMap gives roads as points, often with the surface, and asks for a credit line. This is from memory, its licence was not checked.

## Open questions for Big Boss

1. Is the satellite view needed too? The road search is built for the normal map view. Satellite pictures are weak and may need training.
2. The smallest bend radius. The architect of the game proposed 150 m for today's road. Many real corners are tighter, and nobody has tested one in the game.

## Start of the next chat

1. Read this file, then `../buildrideroam/CLAUDE.md` and `../buildrideroam/docs/handoff.md`.
2. The game session keeps its notes on this format in `../buildrideroam/docs/superpowers/specs/2026-12-27-map-generation-idea.md`. The pothole sizes are in `../3d-research/road/road-spec.md`.
3. Go on with the next open task of "Build plan of the editor".
