# Emerald City

A cinematic open-world driving slice of Seattle that runs in the browser: the Space Needle,
the downtown skyline, Elliott Bay and Mount Rainier, at any time of day, in clear weather or rain.

You play Pudding, a small round dragon with wings that are not up to the job. Walk, drive, fly a floatplane or
jump out of it.

Most of the world is generated in code at start-up (terrain, streets, buildings, sky, lighting, sound); the hero,
the cars, the houses and the Space Needle are modelled in Blender by scripts in this repository.

## Play

- **No build needed:** open `dist/emerald-city.html` in Chrome, Edge, Safari or Firefox (WebGL2).
- **From source:** `npm install`, then `npm run dev` and open http://localhost:5173/

The interface is in Chinese. **开始游戏** (Start) puts you on foot on the waterfront with your car beside you and the
first objective a few steps away. Walk, drive, fly the floatplane or skydive, and switch between them at any time
from the pause menu.

One control scheme works in every mode. Click the game to capture the mouse; moving it turns the camera (if the
browser will not capture the cursor, drag instead). A prompt at the bottom of the screen always shows what you can
do right now, for example `F 上车` (get in) or `空格 开伞` (open the parachute). The full table is under
**操作说明** (Controls) on the title screen and in the pause menu.

| | Keyboard + mouse | Gamepad |
| --- | --- | --- |
| Move / steer | `W A S D` | left stick |
| Look | mouse | right stick |
| Accelerate / brake (car), throttle (plane) | `W` / `S` | `RT` / `LT` |
| Jump, handbrake, open parachute | `Space` (hold to glide on foot) | `A` |
| Sprint / nitro | `Shift` | `X` |
| Get in / out of the car | `F` or `E` | `Y` |
| Floatplane / skydive | `G` / `J` | pause menu / `RB` |
| Pause menu | `Esc` | `Menu` |
| Map and fast travel | `M` or `Tab` | `View` |
| Time of day / rain | `T` / `N` | d-pad up / right |
| Horn / roar | `B` | `B` |
| Camera | `C`, mouse wheel on foot | `LB` |

On a phone or tablet: drag anywhere on the left to walk or steer (a stick appears under your thumb), drag on the
right to look; the buttons on the right change with what you are doing (跳 jump, 手刹 handbrake, 开伞 parachute, 上车 get in).

| Other keys | |
| --- | --- |
| `Z` | Slow motion, for the clip |
| `P` | Photo mode: free camera (`WASD`, `Q`/`E`, mouse to look, wheel to zoom, `Shift` to go fast) |
| `H` | Show or tuck away the controls card for the current mode |
| `U` / `O` | Hide the HUD / frame-rate readout |
| `1`–`5` | Fast travel (driving, on foot) or start points (flying, skydiving) |

Things to try:

- Follow *Pudding's Big Day*, the six objectives shown under the district name: a walk to the café, a delivery by
  car, a flight over the Needle, a parachute into Seattle Center, a glide to the bullseye, and the summit of Rainier.

- Run bubble tea. A gold beam marks a shop with an order waiting; get it to the green beam before the ice melts.
  The radar points the way, and it works by car or on foot.
- Race the clock. Three time trials start at the white chequered beams (Belltown, Kerry Park, Pioneer Square):
  drive in, then through the rings. Best times are kept on your device.
- Walk into the shops on the waterfront promenade: Pudding's Boba (just north of Pike Street), Emerald Books
  further south and Rainier Records up toward Belltown. They are real rooms: counter, shelves, tables.
- Find the twelve golden pearls. Each sits under a thin gold beam: on rooftops, on top of the Space Needle, at the
  summit of Rainier. Some you can only reach by parachute or by gliding.
- Land a parachute on a roof or on the Space Needle, then walk to the edge, jump and glide down.
- Step in front of traffic. Dragons bounce.
- Hit an orange ramp at speed. In the air, throttle and brake flip the car and steering spins it; the landing is scored.
  The ramp at the foot of Stewart St throws you into Elliott Bay.
- Trade paint with traffic and the police take an interest; they keep to the street grid until they can see
  you. Lose them, or stop and be cited.
- After dark a flying saucer inspects the Space Needle. Park in its beam. By day it keeps to Mount Rainier and leaves
  if an aircraft comes close. ("Flying saucer" was coined after a 1947 sighting beside Rainier.)
- Land a parachute on the ferry, the giant rubber duck, the saucer, a rooftop, the Space Needle, the bullseye at
  Seattle Center or the summit cairn.
- Put the floatplane back down on the bay, or fly it up the glaciers.

Append `?view=car` (or `hero`, `plane`, `diver`, `chute`, `tree`, `fir`, `sedan`, `suv`, `needle`, `houses`) to the URL for a model viewer.

## Assets

The Space Needle, the hero, the hero car, the traffic cars, the Queen Anne
houses, downtown's low-rise brick buildings and the street-level bays of the towers are modelled in Blender by
scripts in `blender/` (run with Blender's Python module, `bpy`), reviewed with Cycles renders, exported to `assets/*.glb`
and embedded in the bundle by `build.mjs`. If an asset is missing the game falls back to its procedural version.

## How the picture is made

The budget goes to light, atmosphere and materials rather than to feature count.

| Layer | Technique |
| --- | --- |
| Sky | One analytic sky function (gradient, sun glow, belt of Venus, two cloud layers, stars, moon) keyed to sun elevation. The same function feeds the sky dome, the image-based lighting (PMREM, rebuilt when the sky changes) and the water reflections, so everything agrees. |
| Air | Analytic exponential height fog with sun in-scattering on every material. It is what makes Rainier float above its own haze. |
| City | A massing generator (podiums, towers, setbacks, slanted crowns, signature towers) and a single facade shader: curtain wall, ribbon, punched masonry, brick, fins and houses. Each pane gets interior mapping (a parallax room behind the glass), random blinds, lit rooms at night, slightly tilted glazing, and a fake reflected skyline. |
| Streets | The whole grid is drawn in the terrain shader: asphalt, wheel tracks, lane paint, zebra crossings, stop lines, manholes, kerbs and paving joints. Wetness adds puddles; street lamps are mirrored in the wet road analytically by intersecting the reflection ray with the lamp lattice. |
| Space Needle | A Blender model built to the real dimensions (184.4 m; waist at 113.7 m; 42 m halo): three pairs of triangular-tube legs, the braced core, SkyLine level, sunburst underside, open halo on struts, restaurant glazing, the outward-leaning deck glass and benches of the 2018 renovation, finned roof, crow's nest, spire and beacon; gold elevator cabs ride the core; baked ambient occlusion in vertex colours. |
| Mount Rainier | A displaced mesh with glaciers, cleavers and a snow line, plus the Olympics and Cascades as layered ranges. |
| Water | Wave-gradient normals, Fresnel sky reflection, sun glitter path, night shore reflections. |
| Cars | Dense lofted bodies (coupe, sedan, SUV). Glazing, lamps, grilles, shut lines, handles and trim are drawn by the skin shader in the body's own coordinates, so edges stay crisp; clear-coat metallic paint; modelled wheels, discs and calipers. |
| Floatplane | Lofted fuselage, aerofoil wing and tail, radial engine, three-blade propeller, twin floats and struts, livery and panel lines in the shader. Flight model with lift, induced drag, stall, trim, ground effect and float hydrodynamics. |
| Skydiver | Articulated jumper posed by blending limb directions (box, track, arch, canopy, flare, standing), a nine-cell ram-air canopy with suspension lines that deforms with the brakes, and freefall / canopy / landing physics. |
| Trees | Real trunks and limbs with crowns of alpha-tested cards carrying painted leaf clusters and fir fronds. |
| Street level | Hydrants, bins, benches, bus shelters, planters, pay stations, bollards, park lamps, utility poles with sagging wires, street-name blades with the real street names, entrances, awnings, cornices, balconies, fire escapes, rooftop plant and helipads. |
| Surfaces | One tileable micro-detail texture generated at start-up (asphalt aggregate, cast concrete, grass blades, mineral grain), mip-mapped and anisotropically filtered, with analytic slopes for lighting. Kerbs, joints and lane paint are anti-aliased analytically in the shader. |
| Reflections | A small reflection probe travels with the hero car, one cube face per frame, so its paint, glass and chrome mirror the street it is actually in. |
| Neighbourhood | Queen Anne lots get picket fences, cedar board fences, paths, patios, sheds, raised beds and flowering shrubs; pickets and board gaps are cut out analytically in the shader. Shops have fitted interiors behind the glass (shelves, counters, tiled floors) by interior mapping. |
| Traffic | Mid-detail Blender cars near the camera, light stand-ins farther away, nothing at all beyond sight; instances are re-packed every frame. The streets have no pedestrians: the city's only people-shaped resident is the dragon. |
| Indirect light | A height map of the whole city is sampled by every lit material (six directions, three distances) to estimate how much sky a point sees. Open ground keeps its sky light; street canyons lose it and gain warm light bounced from sunlit walls. |
| Screen space | Ambient occlusion from the depth buffer at half resolution (a 4x4 rotation pattern averaged out by a 4x4 box, so no blur pass), and ray-marched reflections with hit refinement on whatever asks for them through the alpha channel: wet asphalt, puddles, the bay. |
| Shadows | Two cascades from the sun: a tight, fine map around the action and a wide one behind it, blended in the lighting loop. |
| Lens | 4x MSAA HDR target, contrast-adaptive sharpening, restrained bloom, screen-space light shafts, ACES tone mapping, colour grade, a light vignette, rain beads. Every detail level renders at the display's own resolution; lower levels give up shadows and anti-aliasing, never sharpness. |

## Layout

The world uses downtown's own street grid: avenues run along +Z (toward Rainier), the waterfront is the −X edge,
First Hill rises toward +X and Queen Anne sits at −Z. Distances are compressed, and Rainier is drawn larger and
closer than life, the way a long lens shows it from Kerry Park.

```
src/
  main.js         boot, game loop, input, title cinematics, quality scaling
  atmosphere.js   sky + fog GLSL, time of day, sun/moon light, shared material patch
  world.js        street grid, terrain height function, districts, colliders
  ground.js       terrain mesh + street shader
  buildings.js    city generator + facade shader
  needle.js       the Space Needle
  mountains.js    Rainier and the distant ranges
  water.js        Elliott Bay
  props.js        lamps, signals, trees, monorail, piers, great wheel, cranes, ferry, rain, light sprites
  car.js          parametric car bodies, skin shader and materials
  aircraft.js     the floatplane: model, flight model, flight camera
  skydiver.js     jumper, canopy, skydive simulation, dive camera
  foliage.js      card-based trees
  furniture.js    street furniture, signs, wires
  hero.js         the dragon: model assembly, animation, on-foot controller and camera
  detail.js       the shared micro-detail texture
  glb.js          minimal GLB reader for the Blender assets
  houses.js       Queen Anne houses (instanced Blender models)
  police.js, fun.js   the law; ramps, saucer, rubber duck, gulls
  yards.js        fences, paths, sheds, beds and shrubs for the residential lots
  errands.js      the bubble-tea delivery loop
  blocks.js       low-rise street buildings (instanced Blender models)
  basekit.js      street-level bays along the foot of every tower
  shopatlas.js    painted shop interiors and fascia signs
  skyvis.js       city height map for sky visibility and bounce light
  particles.js    tyre smoke, spray, dust, splashes
  cafe.js         the walk-in shops on the promenade
  story.js        Pudding's Big Day, the guided objective chain
  race.js         time trials
  collect.js      golden pearls
  probe.js        moving reflection probe for the hero car
  viewer.js       model viewer (?view=...)
  vehicle.js      player handling, collisions, camera rig
  traffic.js      traffic with signals and car following, parked cars
  post.js         post-processing chain
  hud.js          speedometer, clock, area name, stats, radar
  ui.js           gamepad, touch stick, map and fast travel, controls reference, context prompts
  audio.js        synthesized engine, wind, rain, impacts
```

`npm run build` writes `dist/game.js`, the self-contained `dist/emerald-city.html`, and a body-only
`dist/artifact.html` for hosting next to `game.js`.

## Tests

`node tests/playthrough.mjs` (needs Playwright) plays *Pudding's Big Day* from start to finish with real key input:
walks round the car into the café, fast-travels and gets in the car, flies over the Needle, jumps, spirals down
under canopy into Seattle Center, walks to the bullseye and finally lands on Rainier. It uses `?norender=1`, which
runs the game without drawing, so it finishes in about a minute on a machine with no GPU.

## Limits

This is a vertical slice, not a full game: three small interiors, a six-step guided chain and three small activities, traffic keeps to straight lanes,
and the city is an impression of Seattle rather than a survey of it. Detail steps down automatically if the frame
rate drops; pick a level by hand on the title screen to stop that.
