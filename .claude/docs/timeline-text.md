# The Timeline and the viewer's text size

Owns: how the shared `Timeline` follows the browser's text size (the row, header and strip heights, the two-line name cells), where the header's Today pill and the group labels sit, the labels a narrow cell shortens, the ghost card of a held row, and the load strip's sticky figure under the left columns. Not here: the component's contract, coordinates and virtualisation (`timeline.md`).

Files: all under `web/src/`: `utils/timelineText.ts`, `hooks/useTimelineTextScale.ts`, `utils/timelineToday.ts`, `utils/timelineScale.ts` (`dayWidthFor`), `hooks/useStripFigureClip.ts` (with `stripFigureClipped` in `utils/timelineLoad.ts`).

## Rules

- A body row is never a literal 36: it is the Timeline's `rowHeight`, one number shared by everything that places a row (below). A new consumer takes it, never `ROW_HEIGHT` (the default, 36).
- The header rows (28 px) and the strip's row (36 px) grow like a body row (`headerRowHeightFor`, `stripHeightFor`; `headerHeight(hasStrip, textScale)` is their sum, 56 px and 92 px at the default size): no literal, the `--timeline-head-row` / `--timeline-strip` variables for the CSS. Text in a Timeline part is `rem`, or a height from those variables, never a fixed px line height.
- The Today pill and the group labels are placed by `placeToday` from the groups and a text measurer, never from the layout.
- `rowHeight` (and `textScale` for `headerHeight`) is a REQUIRED parameter of every production function that does row arithmetic (`rowSlotAt`, `rowSlotWithin`, `buildTimelineGeometry`, `openSpans`, `openRowCount`, `RowDropZoneData`): a forgotten pass is a type error, not a silent 36.
- The text scale has ONE reader per page: the page calls `useTimelineTextScale()` and builds `makeScale(zoom, range, textScale)` (`textScale` REQUIRED; `usePlanScale` does it for the plan pages); the `Timeline` draws at `scale.textScale`, it never reads the root font size itself. The week zoom's day width is `scale.dayWidth` everywhere, never 28.

## Rows and the text size

WCAG 1.4.4: text is `rem`, so at a 200 % text size a two-line name cell outgrew the fixed 36 px row and lost its second line. The body row now follows the root font size.
- `utils/timelineText.ts` (pure): `textScaleOf(rootFontPx) = max(1, px / 16)` (a smaller text keeps the default look), `rowHeightFor(scale) = ceil(36 × scale / 4) × 4` (36 at the default, 48 at 125 %, 56 at 150 %, 72 at 200 %); the header row (28 px) and the strip (36 px) use the same rule on their own base (`headerRowHeightFor`: 28, 36 at 125 %, 56 at 200 %; `stripHeightFor` = a body row). A bar keeps its 24 px, centred (`barInsetFor`: 6 px at the default).
- `hooks/useTimelineTextScale.ts` returns the scale: it reads the root font size on mount, on a window resize and when a `ResizeObserver` on a hidden 1rem probe fires (a text size change resizes only that; the hook puts the probe in the body itself and removes it on unmount).
- Followed by: the grid's `--timeline-head-row` (the header rows' `height` and the header cells' `line-height`; the group row's and the cell row's tracks), `--timeline-strip` (the strip row), `--timeline-head` (their sum, every sticky consumer), `--timeline-row` (the row's `height`, the bar's and the baseline shadow's `top`, with 36 px fallbacks; the Jira marker's `top: 1px` is unchanged), the body height, the virtualiser's estimate and each row's `top`,
  `buildTimelineGeometry(…, rowHeight)` (the overlay's `rowTop`, `rowHeight`, `barRect`), the row drop zone's `data.rowHeight` (`rowSlotAt`, `rowSlotWithin`), `TimelineRowDropIndicator` and `openRowsFor(rowHeight)` (the rows the first screen shows).

**Two-line names** (`TwoLineName`, `components/PlanProjectCells.tsx`) spread their lines by what the row leaves: a `row-gap` of `TWO_LINE_GAP_CSS` = row − 3 px − 1.95 rem (the 3 px: the row's rule and 1 px above and below for the focus ring; 1.95 rem: 1.2 × (0.875 + 0.75)), so both lines always fit.
**One link per name cell (2.3.2, WCAG 2.5.8).** Only the FIRST line is a link; the second (the owner, the program, "(closed)") is plain secondary text (`SecondLine`, the dimmed ink), because two links 17 px apart (centre to centre, all a 36 px row holds) fail the 24 px target spacing, and no hit area fixes that without a taller row.
  The way to what the second line names is the row menu: the Roadmap project row's "Open program", the overview's node and project rows' "Open person" (`OpenEntityItem`). A chevron node's name stays a link, the pointer's (`secondary`, out of the tab order). The padding and gap still spread the two lines over the row.
Tests: `utils/timelineText.test.ts`, `components/Timeline.textSize.test.tsx` (the header and strip variables at 100 % / 125 % / 200 %, the stylesheet's pins), the slot tests in `utils/timelineDrag.test.ts` and `timelineDragTracking.test.ts`, `utils/timelineOpen.test.ts`, `components/TwoLineName.test.tsx`.

## The Today pill and the group labels

The pill is centred on today in the group row, whose labels ("W49 2026", Polish "T49 2026", "2026-12") are left-aligned in their cells, so it covered a label's start or end. `placeToday` returns where each goes:
- Widths are MEASURED once per text size (`headerMeasure`: a canvas context with the header's font, cached per font and text); where nothing can measure (a test DOM) the estimate stands, 0.65 em a glyph about a digit's width. The pill is its word plus 8 px and the clear space (4 px) grows with the text.
- A label the pill would meet (or come within 4 px of), its own cell's or the next one's, gets left padding (`paddingInlineStart`) so it starts right of the pill, inside its cell.
- Only where no label can move (a cell cut narrow by the range's edge) the PILL moves, the least that clears, and the labels settle again around it.
- **A group label sticks beside the left columns** (any text size). The group cell that straddles the visible left edge (measured: Roadmap Quarter at 200 %, "2026-Q4" starting 32 px under the columns; project Month at 100 %) hid its label under them, so only its last glyph showed.
  The group row's label is an inner span (`.timelineHeadLabel`, `data-timeline-group-label`) with `position: sticky; left: leftWidth + 4 px` (inline, the header's own `leftWidth`, so hidden columns and the windowed header follow): the track follows the sticky columns in the one horizontal scroller, so that is the scrollport's visible track start, and the cell's own end pushes the label out.
  CSS only, no listener or render: the group cell (`.timelineHeadGroup`) and its track (`.timelineGroupTrack`) use `overflow: clip`, not `hidden`, which would make them the scroll container the sticky binds to. The cell row's cells are unchanged.
  `placeToday` still shifts a label by its cell's start, so where the pill and a STUCK label meet (today scrolled to within a label's width of the columns; a Gantt opens with today 25 % in, away from it) the pill, later in the DOM, paints over the label until it is scrolled on. Nothing moves either; no JS fix is built.
- `TimelineHeader` and `placeToday` read `scale.textScale` (no separate prop or parameter, so a scale and its header cannot disagree). Tests: `utils/timelineToday.test.ts` (every day at every zoom, scales made at 1 and 2, the estimate and a wide measurer), `components/TimelineHeader.test.tsx` (the sticky label's structure and `left`), `components/Timeline.columns.test.tsx` (`left` after hiding columns), `components/Timeline.textSize.test.tsx` (the stylesheet's `clip` and `sticky`).

## What a large text size would clip

- **Header rows and strip**: heights above; the header cells' `line-height` is `--timeline-head-row`, the strip figure's 0.875 rem (14 px at the default) and the WIP chip's text 0.625 / 0.75 rem (10 / 12 px). The strip's column stays 24 px of load (data, not text).
- **The Today pill** is 1 rem tall (`line-height`) and centred in the group row: `top: (--timeline-head-row − 1 rem) / 2` (6 px at the default).
- **The ghost card** of a held row (`.timelineRowGhost`) is drawn in the drag overlay, OUTSIDE the grid, so `--timeline-row` does not reach it: its 220 × 28 px and -4 px margin are `rem` (13.75 / 1.75 / -0.25 rem).
- **Month, quarter and week labels** ("2027-02", "2027-Q1", and a week CELL "W39" at month zoom, 7 x 8 = 56 px; Polish "T39": the week letter is the language's, `utils/weekCode.ts`) have a shorter form ("02", "Q1", "39": `HeaderCell.short`). `shownLabel(cell, cellWidthPx, textScale)` (`utils/timelineToday.ts`) picks the whole label where `glyph widths (em, a table of Inter's advances) × 12 px × textScale + 9 px` (padding and border) fits the cell, else the short one.
  ONE rule for both users: `TimelineHeader` renders its pick (the whole label is then the `title`) and `placeToday` sizes a label by it, so the pill never pushes "02" out of a narrow cell. Pure arithmetic from the state `textScale`, nothing measured at render, no CSS twin to drift. A cell cut by the range's edge shortens too.
  Measured in Inter: "W" 0.985 em, "T" 0.646 em (Polish labels are never wider than English ones), the widest week label "W04" 2.262 em, so "W39" fits its 56 px up to a 170 % text size and shows "39" above it; the week GROUP ("W49 2026", 5.014 em at the widest, 7 days = 196 px or more) always fits and has no short form.
- **Day cells** (week zoom) have no shorter form, so the DAY COLUMN grows and the text never shrinks: `dayWidthFor(zoom, textScale)` (`utils/timelineScale.ts`, `makeScale` calls it) = `max(28, ceil(need / 4) × 4)`.
  `need` (`dayCellNeedPx`, `utils/timelineToday.ts`) is the 5 px before a cell's text (1 px border, 4 px padding) plus the widest day number "1".."31" by the SAME glyph table as `shownLabel` ("24", 1.286 em with the slack) x 12 px x `textScale`, plus a 2 px gap before the next cell's border.
  So 28 px at 100 % and 125 % (nothing moves there), 32 at 150 %, 36 at 175 %, 40 at 200 %. The other zooms keep `DAY_WIDTH` (their cells shorten instead).
  A text size change at week zoom changes the day width and does not re-anchor the scroll position (only a zoom change does: `useTimelineZoomAnchor`).
Tests: `components/TimelineHeader.test.tsx` (day cells 40 px at 200 %, week cells' short form), `utils/timelineToday.test.ts` (`shownLabel`, `dayCellNeedPx`), `utils/timelineScale.test.ts` (`short`, `dayWidthFor`, `makeScale` with a text scale), `hooks/useTimelineTextScale.test.tsx` (no probe left in the body), `components/Timeline.textSize.test.tsx` (the day column and the grid's width at 100 % / 200 %, live).

## The strip's sticky figure

The load strip's figure is sticky at the left columns' edge and held inside its cell (`timeline.md` "The load strip"), so a week the columns have nearly covered slid its figure under them and left its last digit alone at the strip's edge.
`stripFigureClipped` says a figure is hidden once less of the week is left than the figure is wide (plus its 5 px of edge room); `useStripFigureClip` sets `data-clipped` (CSS `visibility: hidden`) from the scroller's `scroll` event: an attribute toggle, no render.
The widths are measured when the weeks or the scale's zoom or range change (the effect depends on those fields, never on the `scale` object a page rebuilds every render) and when a `ResizeObserver` on the figures fires (a text size change fires no window event), never on a scroll. The cell's `title` keeps the figures; a week no column has reached keeps its figure however narrow. Tests: `utils/timelineLoad.test.ts`, `components/TimelineLoadStrip.test.tsx`.
