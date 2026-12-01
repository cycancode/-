# Emerald City

A cinematic open-world driving slice of Seattle that runs in the browser: the Space Needle,
the downtown skyline, Elliott Bay and Mount Rainier, at any time of day, in clear weather or rain.

Everything is procedural. There are no models, textures or audio files in this repository;
geometry, materials, sky, lighting and sound are all generated in code at start-up.

## Play

- **No build needed:** open `dist/emerald-city.html` in Chrome, Edge, Safari or Firefox (WebGL2).
- **From source:** `npm install`, then `npm run dev` and open http://localhost:5173/

| Key | Action |
| --- | --- |
| `W A S D` / arrows | Drive |
| `Space` | Handbrake (drift) |
| `C` | Chase / hood / wide camera (drag the mouse to orbit) |
| `T` | Next time of day: golden hour, dusk, night, midday, morning |
| `N` | Toggle rain |
| `P` | Photo mode: free camera (`WASD`, `Q`/`E`, drag to look, wheel to zoom, `Shift` to go fast) |
| `1`–`5` | Fast travel: Kerry Park, Seattle Center, Downtown, Waterfront, Pioneer Square |
| `R` | Put the car back on the nearest avenue |
| `H` / `M` / `F` | Hide HUD / mute / fullscreen |
| `Esc` | Back to the title screen |

Touch devices get on-screen steering, gas and brake.

## How the picture is made

The budget goes to light, atmosphere and materials rather than to feature count.

| Layer | Technique |
| --- | --- |
| Sky | One analytic sky function (gradient, sun glow, belt of Venus, two cloud layers, stars, moon) keyed to sun elevation. The same function feeds the sky dome, the image-based lighting (PMREM, rebuilt when the sky changes) and the water reflections, so everything agrees. |
| Air | Analytic exponential height fog with sun in-scattering on every material. It is what makes Rainier float above its own haze. |
| City | A massing generator (podiums, towers, setbacks, slanted crowns, signature towers) and a single facade shader: curtain wall, ribbon, punched masonry, brick, fins and houses. Each pane gets interior mapping (a parallax room behind the glass), random blinds, lit rooms at night, slightly tilted glazing, and a fake reflected skyline. |
| Streets | The whole grid is drawn in the terrain shader: asphalt, wheel tracks, lane paint, zebra crossings, stop lines, manholes, kerbs and paving joints. Wetness adds puddles; street lamps are mirrored in the wet road analytically by intersecting the reflection ray with the lamp lattice. |
| Space Needle | Built from its real proportions (184 m): three pairs of hourglass legs, hex core, SkyLine level, saucer with sunburst fins, halo, spire, moving elevators, floodlighting. |
| Mount Rainier | A displaced mesh with glaciers, cleavers and a snow line, plus the Olympics and Cascades as layered ranges. |
| Water | Wave-gradient normals, Fresnel sky reflection, sun glitter path, night shore reflections. |
| Cars | Lofted parametric bodies (coupe, sedan, SUV) split into paint, glazing, light bars and trim; clear-coat paint. |
| Lens | 4x MSAA HDR target, bloom, screen-space light shafts, ACES tone mapping, colour grade, vignette, chromatic aberration, grain, rain beads. |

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
  car.js          parametric car bodies and materials
  vehicle.js      player handling, collisions, camera rig
  traffic.js      traffic with signals and car following, parked cars
  post.js         post-processing chain
  hud.js          speedometer, clock, district toast, radar
  audio.js        synthesized engine, wind, rain, impacts
```

`npm run build` writes `dist/game.js`, the self-contained `dist/emerald-city.html`, and a body-only
`dist/artifact.html` for hosting next to `game.js`.

## Limits

This is a vertical slice, not a full game: no pedestrians, missions or on-foot play, traffic keeps to straight lanes,
and the city is an impression of Seattle rather than a survey of it. Detail steps down automatically if the frame
rate drops; pick a level by hand on the title screen to stop that.
