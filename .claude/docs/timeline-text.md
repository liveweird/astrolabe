# The Timeline and the viewer's text size

Owns: how the shared `Timeline` follows the browser's text size (the row, header and strip heights, the two-line name cells), where the header's Today pill and the group labels sit, the labels a narrow cell shortens, the ghost card of a held row, and the load strip's sticky figure under the left columns. Not here: the component's contract, coordinates and virtualisation (`timeline.md`).

Files: all under `web/src/`: `utils/timelineText.ts`, `hooks/useTimelineTextScale.ts`, `utils/timelineToday.ts`, `hooks/useStripFigureClip.ts` (with `stripFigureClipped` in `utils/timelineLoad.ts`).

## Rules

- A body row is never a literal 36: it is the Timeline's `rowHeight`, one number shared by everything that places a row (below). A new consumer takes it, never `ROW_HEIGHT` (the default, 36).
- The header rows (28 px) and the strip's row (36 px) grow like a body row (`headerRowHeightFor`, `stripHeightFor`; `headerHeight(hasStrip, textScale)` is their sum, 56 px and 92 px at the default size): no literal, the `--timeline-head-row` / `--timeline-strip` variables for the CSS. Text in a Timeline part is `rem`, or a height from those variables, never a fixed px line height.
- The Today pill and the group labels are placed by `placeToday` from the groups and a text measurer, never from the layout.
- `rowHeight` (and `textScale` for `headerHeight`) is a REQUIRED parameter of every production function that does row arithmetic (`rowSlotAt`, `rowSlotWithin`, `buildTimelineGeometry`, `openSpans`, `openRowCount`, `RowDropZoneData`): a forgotten pass is a type error, not a silent 36.

## Rows and the text size

WCAG 1.4.4: text is `rem`, so at a 200 % text size a two-line name cell outgrew the fixed 36 px row and lost its second line. The body row now follows the root font size.
- `utils/timelineText.ts` (pure): `textScaleOf(rootFontPx) = max(1, px / 16)` (a smaller text keeps the default look), `rowHeightFor(scale) = ceil(36 × scale / 4) × 4` (36 at the default, 48 at 125 %, 56 at 150 %, 72 at 200 %); the header row (28 px) and the strip (36 px) use the same rule on their own base (`headerRowHeightFor`: 28, 36 at 125 %, 56 at 200 %; `stripHeightFor` = a body row). A bar keeps its 24 px, centred (`barInsetFor`: 6 px at the default).
- `hooks/useTimelineTextScale.ts` reads the root font size on mount, on a window resize and when a `ResizeObserver` on a hidden 1rem probe fires (a text size change resizes only that).
- Followed by: the grid's `--timeline-head-row` (the header rows' `height` and the header cells' `line-height`; the group row's and the cell row's tracks), `--timeline-strip` (the strip row), `--timeline-head` (their sum, every sticky consumer), `--timeline-row` (the row's `height`, the bar's and the baseline shadow's `top`, with 36 px fallbacks; the Jira marker's `top: 1px` is unchanged), the body height, the virtualiser's estimate and each row's `top`,
  `buildTimelineGeometry(…, rowHeight)` (the overlay's `rowTop`, `rowHeight`, `barRect`), the row drop zone's `data.rowHeight` (`rowSlotAt`, `rowSlotWithin`), `TimelineRowDropIndicator` and `openRowsFor(rowHeight)` (the rows the first screen shows).

**Two-line names** (`TwoLineName`, `components/PlanProjectCells.tsx`) spread their lines by what the row leaves: a `row-gap` of `TWO_LINE_GAP_CSS` = row − 3 px − 1.95 rem (the 3 px: the row's rule and 1 px above and below for the focus ring; 1.95 rem: 1.2 × (0.875 + 0.75)), so both lines always fit.
**One link per name cell (2.3.2, WCAG 2.5.8).** Only the FIRST line is a link; the second (the owner, the program, "(closed)") is plain secondary text (`SecondLine`, the dimmed ink), because two links 17 px apart (centre to centre, all a 36 px row holds) fail the 24 px target spacing, and no hit area fixes that without a taller row.
  The way to what the second line names is the row menu: the Roadmap project row's "Open program", the overview's node and project rows' "Open person" (`OpenEntityItem`). A chevron node's name stays a link, the pointer's (`secondary`, out of the tab order). The padding and gap still spread the two lines over the row.
Tests: `utils/timelineText.test.ts`, `components/Timeline.textSize.test.tsx` (the header and strip variables at 100 % / 125 % / 200 %, the stylesheet's pins), the slot tests in `utils/timelineDrag.test.ts` and `timelineDragTracking.test.ts`, `utils/timelineOpen.test.ts`, `components/TwoLineName.test.tsx`.

## The Today pill and the group labels

The pill is centred on today in the group row, whose labels ("W49 2026", "2026-12") are left-aligned in their cells, so it covered a label's start or end. `placeToday` returns where each goes:
- Widths are MEASURED once per text size (`headerMeasure`: a canvas context with the header's font, cached per font and text); where nothing can measure (a test DOM) the estimate stands, 0.65 em a glyph about a digit's width. The pill is its word plus 8 px and the clear space (4 px) grows with the text.
- A label the pill would meet (or come within 4 px of), its own cell's or the next one's, gets left padding (`paddingInlineStart`) so it starts right of the pill, inside its cell.
- Only where no label can move (a cell cut narrow by the range's edge) the PILL moves, the least that clears, and the labels settle again around it.
- `TimelineHeader` takes `textScale` from the Timeline (REQUIRED prop). Tests: `utils/timelineToday.test.ts` (every day at every zoom, scale 1 and 2, the estimate and a wide measurer), `components/TimelineHeader.test.tsx`.

## What a large text size would clip

- **Header rows and strip**: heights above; the header cells' `line-height` is `--timeline-head-row`, the strip figure's 0.875 rem (14 px at the default) and the WIP chip's text 0.625 / 0.75 rem (10 / 12 px). The strip's column stays 24 px of load (data, not text).
- **The Today pill** is 1 rem tall (`line-height`) and centred in the group row: `top: (--timeline-head-row − 1 rem) / 2` (6 px at the default).
- **The ghost card** of a held row (`.timelineRowGhost`) is drawn in the drag overlay, OUTSIDE the grid, so `--timeline-row` does not reach it: its 220 × 28 px and -4 px margin are `rem` (13.75 / 1.75 / -0.25 rem).
- **Month and quarter labels** ("2027-02", "2027-Q1") have a shorter form ("02", "Q1": `HeaderCell.short`). `shownLabel(cell, cellWidthPx, textScale)` (`utils/timelineToday.ts`) picks the whole label where `glyph widths (em, a table of Inter's advances) × 12 px × textScale + 9 px` (padding and border) fits the cell, else the short one.
  ONE rule for both users: `TimelineHeader` renders its pick (the whole label is then the `title`) and `placeToday` sizes a label by it, so the pill never pushes "02" out of a narrow cell. Pure arithmetic from the state `textScale`, nothing measured at render, no CSS twin to drift. A cell cut by the range's edge shortens too.
  Day cells (week zoom, 28 px) have no shorter form: at 200 % their number can still clip.
Tests: `components/TimelineHeader.test.tsx`, `utils/timelineToday.test.ts` (`shownLabel`), `utils/timelineScale.test.ts` (`short`).

## The strip's sticky figure

The load strip's figure is sticky at the left columns' edge and held inside its cell (`timeline.md` "The load strip"), so a week the columns have nearly covered slid its figure under them and left its last digit alone at the strip's edge.
`stripFigureClipped` says a figure is hidden once less of the week is left than the figure is wide (plus its 5 px of edge room); `useStripFigureClip` sets `data-clipped` (CSS `visibility: hidden`) from the scroller's `scroll` event: an attribute toggle, no render.
The widths are measured when the weeks or the scale's zoom or range change (the effect depends on those fields, never on the `scale` object a page rebuilds every render) and when a `ResizeObserver` on the figures fires (a text size change fires no window event), never on a scroll. The cell's `title` keeps the figures; a week no column has reached keeps its figure however narrow. Tests: `utils/timelineLoad.test.ts`, `components/TimelineLoadStrip.test.tsx`.
