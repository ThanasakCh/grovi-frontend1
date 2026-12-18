# Area interpretation v2: new look, re-run guided by answers, shape editing, accuracy check (2026-12-19)

The owner approved building everything the research recommended, in four parts. Build it on local commits only. **No deploy** until the owner says so.

Research behind this document (local): D:\Temp\claude\crop\research\
- display_colors.md
- guided_method.md
- aux_layers.md
- accuracy_reporting.md

Mockups (real data from the job "เทส"): D:\Grovi\_progress\crop\design\ (index.html with #result #popup #swipe #change #smooth, plus PNGs).

## Why
Area mode is meant to save effort on real survey jobs: the AI maps an area, a person answers a few plots, and the map gets better. The owner found the current result hard to read. They liked the ONLB (สคทช.) land-verification map: soft fills, smooth edges, an area table with confidence. The owner uses this alone, so licence questions do not block anything.

## Part 1: new look of the area result (frontend + engine smoothing)
- **Colours.** Use the LDD land-use colour families (display_colors.md), not town-planning (ผังเมือง) colours. Each class gets its own shade inside its group colour, as in the mockup; LDD codes come from the display_colors.md table. M1 for uncultivated and A401 for other orchard are unverified; mark them so in code comments.
- **Map.**
  - The basemap is greyscale while results are shown; a layer card switches between greyscale, colour and "ภาพที่ AI ใช้".
  - Result fill 0.55 by default, with sliders for photo opacity and result opacity.
- **The three levels, without hatching.**
  - Class: fill 0.55 plus a darker outline.
  - Group only: a paler tint plus an outline.
  - Unsure: no fill, dashed white line with a dark edge.
  - Toggle "แสดงคำเดาของ AI ในแปลงที่ไม่แน่ใจ", default off.
- **Boundary.** The drawn boundary is a mint dashed line on a dark edge, with handles only at real corners. Results are clipped to the boundary (engine).
- **Panel.**
  - Totals per level.
  - A class table that doubles as the legend: dot, Thai name, LDD code, rai, AI confidence %, and a level-split bar. Sorted by area, no wrapping.
  - A note that confidence is not accuracy, with a link to the accuracy tab.
- **Popup on click.** Class + LDD code, level, rai (ha), confidence, second guess, ปีภาพ, the person's answer if any, and the buttons "ตอบแปลงนี้" / "ซูมไป". For answered plots in pass 2, show "ตามคำตอบคน" instead of a %.
- **Phone.** Bottom sheet with chips, the table and the re-run button. At low zoom show only the badges of answered plots.
- **Engine smoothing** (`area_polygons`), as prototyped in D:\Temp\claude\crop\design\smooth.py:
  1. Rebuild a valid coverage with shared edges.
  2. Merge specks under 0.1 ha.
  3. `coverage_simplify` at tolerance 20.
  4. Chaikin ×3 on the shared edges, with junction points fixed.
  5. Clip to the boundary.
  6. Recompute rai.
  - Must hold: no gaps, no overlaps, nothing outside the boundary (tested).

## Part 2: "ประมวลผลใหม่ด้วยคำตอบ" (engine + backend + worker + frontend)
- The button is available at any number of answers (e.g. 3/13). It sends the job's answers (polygons, points, and later edited shapes) to the worker as a new job type. The worker runs `engine/guide.py`:
  - plot cleaning, a per-plot cap, calibrated τ, boost cap, β chosen by leave-one-plot-out;
  - fallback to the first pass when there is no gain;
  - back-off when too much area changes.
- The result is stored as round 2, 3, … of the same area job, with the report: β, LOPO before/after, changed rai, fallback flag.
- Views:
  - รอบแรก / รอบล่าสุด;
  - swipe compare;
  - "ที่เปลี่ยน": unchanged plots dimmed, changed plots outlined white (solid = group changed, dashed = only the crop changed), plus a from → to rai table.
  - The panel states plainly when the engine fell back.
- **"ตอบแปลงถัดไป" / suggestions.** `guide.suggest()` picks typical, diverse plots, not "most unsure".
- **OSM water.** Rivers, canals and water polygons from a cached Geofabrik Thailand extract become borders before segmentation, plus a water rule (aux_layers.md, first pick). Open Buildings and the other layers come later, only if the simulation shows a gain.
- **Validation.** Simulation on held-out LDD truth blocks (guided_method.md section 4). Report the numbers honestly in docs/DESIGN.md of the engine and in the accuracy tab.

## Part 3: editing shapes and point answers (frontend + backend)
- In an area job, a person can:
  - drag vertices;
  - add or delete vertices;
  - split a plot with a line;
  - merge neighbouring plots;
  - draw a new plot;
  - delete a plot;
  - tap a point and give its crop (a point answer).
- Edited shapes and point answers are saved per job with who and when, and the first-pass geometry is kept.
- Guidance uses edited shapes exactly as drawn: people's shapes are never re-segmented.
- Reuse the drawing/editing code the projects map already has where it fits.

## Part 4: accuracy check for clients (backend + frontend)
- Follow accuracy_reporting.md: Olofsson 2014 / CEOS 2025.
- "ตรวจความแม่น" on an area job draws a stratified random sample of points from the delivered map. The strata are the map classes plus group-only, unsure and non-agriculture. Default about 30–40 per stratum (standard); quick and thorough options are also offered.
- Points are answered blind: the AI's answer is hidden, as in sets with "ห้ามใช้ AI". After submission the answers are locked.
- Check answers never feed guidance; the server enforces this. Guidance plot choice must not use check points.
- Report:
  - error matrix in area proportions;
  - overall / user's / producer's accuracy;
  - error-adjusted rai per class with a 95 % CI;
  - group-level accuracy;
  - unsure share.
  - Thai client wording and caveats from section 5. Export to CSV.
- Re-assessment after a guided run uses the same check points (Stehman estimator); a paired before/after is shown.

## Non-goals
- Retraining the national model.
- Paid layers or layers that need an account.
- Deploying.

## Rules
- Every user-visible change updates docs/FEATURES.md (section 13 and a changelog row) and HANDOVER where affected.
- Tests: full suites for backend and frontend; jest/tsc/build; screenshots on desktop, phone and iPad.
- Commits are local, on the existing branches: backend `feat/crop-interpretation`, frontend `feat/crop-interpretation`, engine `main`. Never push.
