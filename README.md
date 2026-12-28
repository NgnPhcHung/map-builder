# Map Builder

Status on 2026-12-28: Big Boss approved the map format and the collision way, see "Decided by Big Boss". Big Boss chose canvas for the editor. All 14 tasks of the "Build plan of the editor" are built and tested. The game does not read a map file yet.

An app that turns a screenshot or a hand drawing into a map file. The game Ride Roam (folder `../buildrideroam`; Three.js, Vite, TypeScript) reads that file and builds the map with 3D assets that Big Boss provides later.

## Web page

- The app is at https://ngnphchung.github.io/map-builder/
- Each push to `master` publishes it, after the tests pass.
- Maps stay in the browser of each machine. Move one with "Save map" and "Open map".

## What Big Boss wants

- A map from an image that shows, for example: a road with curves, holes, trees on both sides, walls, a dirt road.
- Two ways to start, one or both:
  - a screenshot of some corner in Google Maps, loaded into the app
  - drawing by hand, in a front-end application built for that
- Built by Big Boss with Python libraries and computer vision, not with an existing AI model.
- "Way 3" for reading the image: colour rules for the road, and a small self-trained classifier for the objects.

## Decided by Big Boss (2026-12-27)

- Two kinds of map, one format: a separate map, and a piece that joins today's road.
- The player always starts in the garage. So the file has no start place.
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
  "roads": [{ "id": "r1", "surface": "asphalt", "width": 10.6, "points": [[-160, 0, 3], [-60, 0], [0, 0], [60, 5]] }],
  "objects": [{ "id": "o1", "asset": "Rock_Single_A", "x": 40, "z": 14, "turn": 1.57, "scale": 1.1, "seed": 7 }],
  "walls": [{ "id": "w1", "asset": "Wall_Soil", "x": 30, "z": 40, "turn": 0, "pieces": ["Straight_A", "Curve_Left", "Straight_B"] }],
  "holes": [{ "id": "h1", "asset": "Road_Pothole", "x": 25, "z": 1, "turn": 0.4 }],
  "grass": [{ "asset": "Grass_Field_High_A", "plates": [[10, 5, 0], [11, 5, 3]] }]
}
```

| Field | Rule |
|---|---|
| Units | Metres and radians, axes of the game: x and z on the ground, `turn` around y |
| `id` | Never used again after something is deleted, because a later save holds changes by id |
| `gates` | None: a separate map. Two: a piece that joins the road. Each is `{ id, x, z, height, turn, width }`; `height` is 0 for now. `turn` is the way you ride: into the piece at the first gate of the list, out of it at the second. At `turn` 0 the road runs along +X. Two pieces join when the turns are the same (approved by Big Boss, 2026-12-27) |
| `roads` | `surface` is `asphalt`, `dirt`, `sand` or `wet` (wet dirt), see "Road types". The road may turn back. A point is `[x, z]` or `[x, z, height]`, see "Road heights" |
| `objects` | Places in the world, not along the road. `asset` is the exact shape, so a new shape never changes an old map. `seed` makes the plant for trees and bushes; for grass and rocks it only changes the colour a little |
| `walls` | A row of whole pieces, see "Walls". `x`, `z`, `turn`: the start of the first piece. `pieces`: 1 or more names without the kind, in order, never an end piece |
| `holes` | `Road_Pothole` or `Road_Pothole_Giant`, fully on a road, no scale. The game adds the `_Lid` at the same place and turn |
| `grass` | Squares of 4 x 4 m, see "Grass squares". No field means no grass |

- The curve is the one of `CatmullRomCurve3` in Three.js 0.188: type `centripetal`, not closed, y = 0, end points continued as Three.js does it. The editor and the game must both get the points of one shared test file.
- The same checks run in the editor and when the game loads a file, because a file can be changed by hand.
- Limits of one file (`LIMITS` in `src/map-file.ts`), the same in the game: 10 gates (a good map has 0 or 2), 100 roads, 10,000 objects, 200 walls, 1,000 holes, 500 points in one road, 5,000 points in all roads, 50,000 m of straight lines between the points of all roads, 100 pieces in one wall, 2,000 pieces in all walls, 20,000 grass squares, road heights from 0 to 100 m, every place at most 2,000 m from 0 in x and in z, every width at most 50 m.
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
- The editor uses its own clear colours, because wet dirt and asphalt are both dark on a small map. The colours in the game are the ones of `modeling` (`../3d-research/dirt/dirt.ts`).
- Open, for the plan of the game: if `sand` and `wet` give less grip.

### Road heights (approved by Big Boss, 2026-12-27; the game has no heights yet)

- The third number of a road point is its height in metres, 0 to 100. Missing means 0, so older files stay valid. Any road may have heights, also one that is not asphalt.
- The line in x and z does not change: it is still calculated with y = 0. The height is a second curve over the distance `s` along that line, measured as for the bridges below.
- That curve is a monotone cubic through `(s_i, h_i)`: it goes through every height and never past it. With `d_i = (h_{i+1} - h_i) / (s_{i+1} - s_i)`, the slope `m` is 0 at both ends of the road. At a point between, with `l` and `r` the lengths before and after it, and `a` and `b` the values of `d` before and after it: `m = 0` if `a b <= 0`, else `m = 3 (l + r) / ((2 r + l) / a + (r + 2 l) / b)`. A part shorter than 0.000001 m has `d = 0`.
- Between two points, with `L` the length and `t` from 0 to 1: `h_i (1 + 2 t) (1 - t)^2 + m_i L t (1 - t)^2 + h_{i+1} t^2 (3 - 2 t) + m_{i+1} L t^2 (t - 1)`. The editor and the game share the test file `test/road-heights.json`.
- Between two flat points the steepest place is 1.5 times the average climb. Only a warning: more than 12 % on asphalt or 18 % on the other types at the steepest place. The numbers for asphalt and dirt come from the road research of `modeling` and are not tested in the game; 18 % for `sand` and `wet` is an estimate.
- Only a warning: two roads that meet or cross at the same level with more than 0.1 m between their heights, and a road that is not at height 0 at a gate. The editor stops after 100 warnings about two roads. The gate `height` stays 0 for now.
- Only a warning, for a map without gates: the road at the garage is more than 0.1 m high. It counts at the road place whose edge is nearest to the garage exit, the middle of the front edge of the keep-free zone, at any distance. The bike starts there at height 0. The ramps of the bridges below are not checked here.
- Only a warning, one for each road: a hill top so sharp that the bike leaves the ground below its top speed of 161 km/h. The speed is `sqrt(9.81 / -h'')` in m/s, with `h''` the second derivative of the height over `s`; the lowest one counts. Between two flat points it is `L sqrt(9.81 / (6 H))`, with `H` the height between them: a 100 m long climb may be about 8 m high. Not tested in the game.
- Open, for the plan of the Ride Roam session: what is beside a raised road and what may stand on it. An earth slope made by the game is only good for a few metres: at 100 m height it would be 150 m wide on each side. For hills the land between the roads must rise too, calculated from the roads or written in the file. Big Boss decides with that plan. The editor does not check any of this yet.

### Grass squares (approved by Big Boss, 2026-12-27; built in the editor, not in the game yet)

- One entry for each plate name, with a list of `[column, row, turn]`. The middle of a square is at x = `column * 4 + 2`, z = `row * 4 + 2`. `turn` is 0 to 3 quarter turns, positive as in Three.js. No scale. A square has one plate.
- Names: `Grass_Field_High` and `Grass_Field_Low` with `_A`, `_B`; `Grass_Field_Mix`, `Grass_Plate_High`, `Grass_Plate_Low` and `Grass_Plate_Mix` with `_A`, `_B`, `_C`. The two names with `_Far` are for the game only, never in the file. Sizes and rules: `../3d-research/grass/grass-spec.md`.
- `Grass_Field_Mix_A` is the border between high and normal grass. Its high side for turn 0, 1, 2, 3 is -Z, -X, +Z, +X.
- The editor chooses the plate and the turn, so the game needs no rule for them.
- A square may touch or cross a road. The game leaves out the blades nearer than 0.4 m to the road edge and the ground part of such a plate. "Nearer" counts from the foot of a blade. `modeling` tested this on the game road with this grid (2026-12-27): it works, also in bends; high blades can hang over the road edge a little. Not tested: junctions, dirt roads, raised roads. Without this cut the game would leave out the whole square, and about 3 m beside the road would stay bare. The file is the same.
- Grass is only for flat ground: the game leaves out squares where the ground is not at height 0. The editor can paint there too and gives no warning.
- A file with an unknown plate name, a square that is not in whole numbers or a square more than 2,000 m from 0 is not opened.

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
- No bridge, only a warning, and the crossing stays flat: the road is too short for the ramps, another road touches a ramp, another road touches the flat top without going under it or ends on it, the road itself comes back to within one road width of its own raised part, or one of the roads is not at height 0 there. Bridges on hills are a later step. There is never a bridge over a bridge.
- One crossing gives a flat top with room only for the lower road itself. Any other road next to it, of any type, touches a ramp, so there is no bridge. There is room for more roads only between two crossings that share one long bridge.
- Only asphalt makes a bridge. The other road types may pass under the flat top. A road that crosses itself stays flat.
- A hole belongs to the highest road that it is fully on.
- The editor works out `bridges` from the roads on every save and does not use the ones in a file it opens. It does this in a web worker, so the page never stops (Big Boss, 2026-12-27): a normal file at the limits takes up to about 1.5 s when it is opened. 100 roads on top of each other took 3 s, with different heights 21 s. A save waits for the result. The game only reads them. No field means no bridge.
- The models `Bridge_Over` and `Bridge_Over_Ramp` (`../3d-research/tunnel/tunnel-spec.md`) do not fit these bridges: they are straight, only for a right angle, their ramps are 77.75 m without rounding, and nothing can ride on them. So the game makes the deck and the ramps in code, along the curve.
- Open: pillars, rails and the look of the deck (`modeling`). The game has no heights yet. Big Boss decided on 2026-12-27 to add road heights to the game; the Ride Roam session makes a plan first. Until it is built, the game keeps every road flat. In a tight bend the inner edge of a ramp is steeper: 1.04 times at a radius of 150 m, 1.36 times at 20 m.

### Garage in a separate map (approved by Big Boss)

The game has the house at a fixed place (`../buildrideroam/src/house-plan.ts:15`). So every separate map is drawn around it, and the file does not name it.

- Outer walls: x 0.95 to 15.05, z 13.2 to 29.5. The door looks to -z, where today's road passes at z = 0.
- The player starts at x 7.6, z 19.2.
- Keep-free zone, approved. Calculated from the door numbers in `house-plan.ts`, not tested: the door swings over x 2 to 14, z 8.8 to 13.2. So x 1 to 15, z 8 to 13.2 stays free: a solid object or a wall there is an error. No free way from there to a road is only a warning. A way that gets 200 m from the keep-free zone also counts as free.

## The editor

Big Boss chose Canvas 2D for the map (2026-12-27), not SVG or Three.js. The details below are the design shown to Big Boss.

- Two views of one map: the flat map (2D) and the 3D view. The tools work in both, with the same undo, see "3D view".
- The tools are in a tray at the bottom, with the tabs Select, Roads, Nature, Walls, Grass, Holes and gates and Screenshot. The map ends where the tray starts, so the tray hides nothing. A tab takes the tool of its last card. "Hide" folds the tray to its tabs. It is off while "Set scale" is on, because the distance is typed in the tray.
- A card shows a picture, a name and the size in metres. A road card shows a colour and the width, the gate a line and no size. In "Nature", "One" places one thing of one card, "Brush" paints the ticked cards of one group and "Row" puts them along a line. In "One", another group takes its first card. In "Brush" and "Row", the last ticked card stays. A click on a card in "One", Grass, Walls or Holes turns Random off.
- The panel at the top left has the files and the notices. Files of the tray: `src/Tray.tsx`, `src/Card.tsx`, `src/tabs.ts` (which tab belongs to a tool).
- The bar between the map and the tray has Undo and Redo, and for the selected road or thing its fields and the buttons Copy, Extend start, Extend end, Delete and Done, each only where it works. For several chosen objects it has their number ("12 objects"), Copy, Delete and Done. Its height is always the same, so the map does not move when something is selected. There are no keys for Copy and Extend. Files: `src/SelectionBar.tsx`, `src/handles.ts` (where the handles are).
- Turn: a selected object, hole, gate or wall has a round handle. Drag it around the thing, with Shift in steps of 15 degrees. A wall turns around its start. One drag is one undo step.
- Copy: the copy of an object or a wall stands beside the first one, 0.5 m away toward +X, or toward -X at the limit of the map. The copy of a hole goes along its road to the first free place, forward and then back, up to 20 m. The copy is selected, so more clicks make a row. Not for roads and gates.
- Extend: the (+) at an end of the selected road, or the buttons "Extend start" and "Extend end". Click to add points. Enter, a double click or "Done" ends it as one undo step, Escape changes nothing, Backspace takes the last new point. The new points have the height of that end. Surface and width stay. Undo in the middle drops the new points and ends it.
- Screenshot: click two points and type the real distance, then move and turn the picture under the locked garage. It is never saved in the map file. Its fields are in the tab Screenshot, which also opens when a picture is pasted or dropped.
- Road: click to add points, drag to correct them. Wall: click to place the start, then add pieces with buttons. The road curve comes from Three.js, same version as the game.
- Brush: fills a painted area with mixed trees, rocks or grass, with random shape, turn and size, none on a road.
- Row: hold and drag a line, and the ticked cards stand along it at an equal distance, the field "Distance (m)", 1 to 50 m, first 5 m. A number outside it gives a notice and the last good one stays. The things show while you pull, and release keeps them as one undo step. Escape takes them back. A click without a drag places one. Shape, turn, size and mix are random as with the brush, and each thing keeps its look when the line changes. Nothing stands on a road, a wall, another trunk or, in a map without gates, the garage, the same as with the brush: that place stays empty, and the others do not move up. The row ends at the 2,000 m limit of the map and at the limit of objects.
- Several objects: in Select, Shift + drag draws a box, also when it starts on a thing or a road (a handle comes first). The objects with their foot inside the box are chosen, each with a blue ring. A new box replaces the old choice, a box with one object selects it as a click does, an empty box ends the choice. Only objects: no roads, walls, holes or gates.
  - A drag on one of them moves all by the same metres. At the 2,000 m limit all stop together, so the distances stay.
  - "Copy" puts a copy of the whole group beside it, its width plus 0.5 m toward +X, or toward -X, and chooses the copy. Without room on both sides, or at the limit of objects, nothing is copied and a notice says why.
  - "Delete", Delete and Backspace remove all of them. Each move, copy and delete is one undo step. After undo or redo the objects that are still there stay chosen.
  - "Done", Escape, a click on empty ground, another tool or a click on a thing that is not chosen ends the choice. A click on a chosen object keeps it.
- Grass: paints squares of high, normal or mixed grass, as a field or as single plates. Painting over a square replaces it, Alt + paint removes grass. It leaves out wall areas and, in a map without gates, the garage. The pieces between high and mixed grass are chosen and turned by themselves.
- With a card of One, a hole, the gate or a wall, a half clear picture hangs at the mouse, in both views. It shows what the next click places, with the same place, turn and size, and there is none where a click would be refused. The next object is rolled before the click. There is no picture with a finger or a pen, while a mouse button is held, or during a ride. With Random on only the gate has one, as Random does not change a gate.
- A card stays taken after a click. "Done" (at the right of the tabs) or Escape goes back to Select. Escape first drops a road that is being drawn.
- Random (a switch beside the cards of One, Brush, Row, Grass, Holes and Walls): one click or stroke picks the number, types and radius by itself. For Row it picks the mix only: the distance stays the one in the field.
- A random wall needs a road within 30 m. It runs along that road and faces it.
- Problems: errors are shown live and block Save. A tight bend is only a warning: this is not built, because the smallest bend radius is still an open question.
- Autosave in the browser.
- The flat map shows trees, bushes, rocks and small things as pictures from above, turned and sized as in the map. A small one stays a shape: with a picture 8 pixels wide or less, and in a map with more than 2000 objects 16 pixels or less. Trees are a little see-through, so that a hole, a gate or a wall under them can be seen. The blue and red marks of those three, and a selected hole, gate or wall, are drawn over the trees.
- A click on the leaves of a tree selects the tree, also where they lie over a road. Each kind of tree has one circle for its leaves; between two trees the one with the nearer circle middle wins. A road point or another thing at the click comes first. To work on the road under a tree, click beside the leaves. A drag that starts on the leaves moves the tree; Space + drag still moves the map.
- Two parts come from Big Boss's project dotto (https://github.com/NgnPhcHung/dotto): the camera (`camera.ts`, without the pixel rounding and fixed zoom steps) and the autosave (`indexeddb-store.adapter.ts`). The editor state lives outside React, as in dotto. Each undo step keeps the whole map.
- Not in the first version: "Find road", online saving.

### 3D view (approved by Big Boss, 2026-12-28)

The button "3D" shows the map with the real models, and "2D" goes back to the flat map. You can edit in both. The panel, the bar, the tray (without the tab Screenshot), the list of problems and undo work the same, on the same map. The selected thing, the tool and the place on the map stay the same when the view changes. A click on a problem moves the camera there. A map with errors opens too, to find the mistake.

| Input in 3D | What it does |
|---|---|
| Left click or drag | The chosen tool, as in 2D. Select on empty ground moves the map, as in 2D |
| Right drag, or Ctrl or Cmd + drag | Turns the camera |
| Shift + drag, with Select | The box, as in 2D: the objects whose foot you see inside it are chosen, also a foot behind the house, not one behind the camera |
| Middle drag, or Space + drag | Moves the map |
| Wheel, pinch | Zoom |
| Click on a tree, rock or wall | Selects what is seen under the mouse, not the ground behind it |
| Road point | The selected road has a ball at the height of each point (on a bridge the road can be higher than its ball). Drag a ball to move the point. An arrow above the chosen ball: drag up or down for the height, 0 to 100 m, one undo step |
| Turn handle, (+) at the ends of a road | As in 2D. The turn follows the mouse on the level of the foot of the thing |
| Brush, Grass | The circle lies on the ground. Alt still erases |
| Undo, redo, Delete, Enter, Escape | As in 2D. Escape does not close 3D, the button "2D" does |

- Objects, walls, roads, Brush, Row and Grass are placed where the mouse meets the ground, also under a raised road. A hole goes on the road that you see, but not on a road that is under another one: the editor then says so and places nothing. A new gate takes its place from the road that you see and stands on the ground, also under a raised road. Where roads lie over each other, its turn and width can be those of the other road.
- While a raised road gets longer, a click lands on the level of that end, not on the ground.
- A dragged thing keeps its distance to the mouse, so it does not jump. A road point and a gate keep their height. A hole moves at the height where you took it: if you drag it off a raised road to a lower place, it is no longer under the mouse. A click on the sky does nothing.
- While you drag a road point, the grass beside the road is not cut again. It follows when you release the button, so the drag stays quick.
- The blue and red marks are drawn on top of everything. So the mark of a thing behind the house can be seen, but the thing itself is hidden: turn the camera.
- Only in 2D: the screenshot, with "Set scale" and "Move picture", and the scale bar.
- It opens above the place that the flat map showed, but never nearer than 50 m.
- "Ride" goes along the selected road; without one, along the road nearest to the garage exit. A ride is only for looking: the panel, the problems and the keys are off, and the bar and the tray are gone. The eye is 1.5 m above the road, 60 km/h, on the right side. "Stop" stands still, drag turns the head, the slider jumps to a place, "From above" goes back to editing at that place. On a hill or a bridge the free view then stays at that height or above it, until "From above" is pressed at a lower place or the 3D view is opened again.
- If the browser has no WebGL or a model file is missing, a note says so and the flat map stays.
- An unknown name in the map is a red box of 1 m.
- Different from the game, or not decided there yet: a hole is a dark patch, a raised road has plain sides down to the ground, a bridge has no pillars or rails, a gate is a plain frame 5 m high, the land is flat at height 0, the garage and house stand 5 mm higher, and the seed of rocks and grass changes nothing.
- Grass: full shape up to 45 m from the camera, simple shape up to 200 m, then only the colour of the ground. Single plates have no simple shape: they keep the full one up to 200 m. Known limits: a third road at a junction cuts no blades, a very narrow bend keeps a few blades on its inner tip, a few blades can stand on the last 3 m of a road, and grass is also cut under a bridge.
- Files: `src/View3d.tsx` (camera and buttons, loaded only when "3D" is pressed), `src/tools3d.ts` (the mouse), `src/marks.ts` (balls, arrow, handles and lines), `src/scene.ts` and `src/scene-grass.ts` (map to Three.js scene), `src/pick.ts` (what is under the mouse), `src/mark-lines.ts` (where the lines lie), `src/models.ts` (reads the model files), `src/road-shape.ts` (heights and shape of a road, without Three.js).

The models and the tree code are copies. When `modeling` or the game changes them, copy them again from this folder and run `npm test`:

```sh
cp ../3d-research/{nature/nature,grass/grass,wall/wall,road/road,house/house,garage/garage}.glb public/models/
cp ../buildrideroam/public/kit.glb public/models/
```

- Not `../3d-research/map/kit.glb`: that is another version.
- `src/plant.ts` is `../buildrideroam/src/plant.ts` with two changes to keep: `recipeNames` with its helper `recipesOf`, and `randomOf` from the game's `layout.ts` inside the file instead of an import.

The pictures are made from the models, into `public/pictures/top.webp` (the flat map) and `cards.webp` (the things from the front, on the cards of the tray). Make them again when a model, `src/plant.ts` or the list of assets changes:

1. `npm run dev`, then open http://localhost:5175/pictures.html. This page is not part of the build.
2. Save both files with the two links into `public/pictures/`.
3. Copy the three tables from the page into `topMetres`, `cardMetres` and `LEAVES` in `src/pictures.ts`.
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

## Reading the image (proposal)

| Step | Algorithm | Library |
|---|---|---|
| 1. Find the road and dirt road | Colour ranges in HSV, one mask (black and white picture) per type | OpenCV `inRange` |
| 2. Clean the masks | Morphology: remove dots, close small gaps | OpenCV `morphologyEx` |
| 3. Road middle line and width | Skeleton and distance transform | scikit-image `medial_axis` |
| 4. Smooth curve | Order the pixels as a graph, then fit a spline | NetworkX, SciPy `splprep` |
| 5. Trees and holes | Connected components find each blob, the trained classifier names it | OpenCV `connectedComponentsWithStats`, PyTorch |
| 6. Walls | Simplify the outline to straight lines | OpenCV `approxPolyDP` |
| 7. Pixels to metres | One known length in the image | NumPy |

Known limits:

- It needs a top view. A photo from the road does not fit.
- Normal map view: labels and icons can cut the road line. Trees, walls and holes are not in the image.
- Satellite view: colour rules are weak, because roofs, soil and shadows look like road. The road may need a trained model too. Walls are hard to find and holes are too small to see.
- Trees that cover the road break its line. Crossings need extra rules. A flat image has no hill heights.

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

Vite, TypeScript, React for the panels, one Canvas 2D without a canvas library, Three.js 0.188.0 only for the curve. Tests with `node --test`. One task at a time:

1. Done: map file, its checks, and the shared test file for the curve (`test/curve-points.json`).
2. Done: canvas base with zoom, move, grid, locked garage and keep-free zone. Start it with `npm run dev`, port 5175.
3. Done: roads, undo and redo.
4. Done: objects, holes and gates.
5. Done: brush, smooth with 3,000 objects.
6. Done: open, save, autosave and the list of problems.
7. Done: screenshot (scale, move and turn). It is kept only in the browser, until "Remove screenshot".
8. Done: walls, the new format in the checks and the wall tool.
9. Done: bridges, calculated in a web worker, with two buttons on a selected asphalt road: "Over other roads" and "Under other roads". They move the road to the end or the start of `roads`. The drawing shows the flat top with a dark edge and the ramps with a light edge.
10. Done: road heights.
11. Done: grass squares.
12. Done: road types `sand` and `wet`.
13. Done: warnings for a road at the garage that is not at height 0, and for a sharp hill top.
14. Done: 3D view.

## Build order of the whole project (proposal)

1. The check of the map file, with the shared test file for the curve.
2. The editor, with a screenshot as background. Already usable without computer vision.
3. In the game: a road that can turn freely, and the collision of the rocks.
4. The game loads a separate map.
5. The game loads a piece that joins today's road.
6. "Find road" with OpenCV, then the trained classifier for the objects.

Step 6 can be tested early with a throwaway script on one or two real screenshots.

## Google Maps terms (checked on 2026-12-27, not legal advice)

- The [terms for normal users](https://www.google.com/help/terms_maps/) have no rule about tracing roads. They do forbid making "a new product or service based on Google Maps". They do not say if a free online game counts, so a small risk stays.
- The clear ban on tracing roads is for [Maps Platform API customers](https://cloud.google.com/maps-platform/terms). That page was only partly read.
- Proposal: keep the screenshots out of the game and out of git.
- Other source: OpenStreetMap gives roads as points, often with the surface, and asks for a credit line. This is from memory, its licence was not checked.

## Open questions for Big Boss

1. Normal map view, satellite view, or both? This decides how much must be trained.
2. The smallest bend radius. The architect of the game proposed 150 m for today's road. Many real corners are tighter, and nobody has tested one in the game.

## Start of the next chat

1. Read this file, then `../buildrideroam/CLAUDE.md` and `../buildrideroam/docs/handoff.md`.
2. The game session keeps its notes on this format in `../buildrideroam/docs/superpowers/specs/2026-12-27-map-generation-idea.md`. The pothole sizes are in `../3d-research/road/road-spec.md`.
3. Go on with the next open task of "Build plan of the editor".
