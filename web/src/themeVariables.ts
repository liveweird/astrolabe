import { darken, type CSSVariablesResolver } from "@mantine/core";
import { teamColourVariables } from "./utils/teamColours";

/**
 * The colour tokens Astrolabe owns outside Mantine's defaults (Lettuce's v3.3.0 pass, ported) — every value here
 * is chosen for WCAG AA (≥ 4.5:1) on the surface it sits on, in BOTH schemes, and
 * `theme.test.ts` guards the ratios. Mantine 9.5's stock light-variant ink in the LIGHT scheme
 * is the hue's 9-shade over the solid 1-shade tint (orange 3.6:1, green 3.8, teal 4.3, yellow
 * 2.7 — see `get-css-color-variables.mjs`), and its `dimmed` is gray-6 (3.3:1) — the reason
 * the axe colour-contrast rule used to be waived. In the DARK scheme Mantine paints the
 * 0-shade over a 50%-darkened 9-shade, which clears 8:1 for every hue, so only the light
 * inks are overridden below.
 *
 * Callers: never hand a shade-suffixed colour (`"orange.8"`) to a `variant="light"` Badge or
 * Alert — the tint comes from the hue, the ink comes from this map.
 * @public the contrast tests read it (`theme.test.ts`); knip's production run sees no importer.
 */
export const LIGHT_TOKENS = {
  text: "#1f2328",
  dimmed: "#5f6b76",
  // Input placeholders (Mantine's gray-5 painted 2.07:1): the dimmed ink, 5.6:1 on white inputs and 5.0:1 on the canvas.
  placeholder: "#5f6b76",
  // A faint cool cast (not Lettuce's neutral #f8f9fb) — dimmed ink stays 5.0:1 on it.
  canvas: "#f5f7fb",
  border: "#dee2e6",
  // The table row-hover tint (Mantine's gray-1): 1.11:1 against the white row, every table ink >= 4.9:1 on it (the minimum is the dimmed ink, 4.90:1; theme.test.ts).
  tableHover: "#f1f3f5",
  error: "#c92a2a",
  inkError: "#c92a2a",
  // The hover/focus tint of a destructive menu item (DestructiveMenuItem): a quiet red over the white dropdown (1.14:1), inkError stays 4.8:1 on it.
  destructiveHover: "#ffecec",
  // The brand hue where it must be PERCEIVED against the canvas (nav marker, hover underline,
  // focus) — the light primary (shade 8, 5.2:1 on the canvas) here, the 4-shade in the dark scheme (see theme.ts).
  accentInk: "#0b7285",
} as const;

/**
 * The dark scheme's counterparts of the `LIGHT_TOKENS` entries.
 * @public the contrast tests read it (`theme.test.ts`); knip's production run sees no importer.
 */
export const DARK_TOKENS = {
  text: "#e6e6e6",
  dimmed: "#a3a3a3",
  // Mantine's dark-3 painted 2.47:1 on the input (dark-6); the dimmed ink is >= 5.9:1 there.
  placeholder: "#a3a3a3",
  canvas: "#1f1f1f",
  border: "#424242",
  // dark-6, NOT Mantine's dark-5 (#3b3b3b: dimmed 4.44:1): 1.14:1 against the dark-7 row, dimmed 5.38:1 on it, the minimum.
  tableHover: "#2e2e2e",
  error: "#ff8787",
  inkError: "#ff8787",
  // The same tint over the dark dropdown (dark-6): 1.09:1 against it, inkError stays >= 4.5:1 on it. Mantine's own item hover (dark-4) leaves 4.3:1.
  destructiveHover: "#473131",
  accentInk: "#3bc9db",
} as const;

/** Light-scheme inks for `variant="light"` surfaces, per hue — each replaces the stock 9-shade
 *  ink on the hue's solid 1-shade tint. The dark scheme keeps Mantine's own values (the
 *  0-shade over a 50%-darkened 9-shade, ≥ 8:1 for every hue — guarded in theme.test.ts).
 * @public the contrast tests read it (`theme.test.ts`); knip's production run sees no importer.
 */
export const LIGHT_VARIANT_INKS = {
  astrolabe: "#095c6b",
  green: "#236b34",
  orange: "#b23a0a",
  red: "#b91c1c",
  yellow: "#8a4800",
  gray: "#495057",
  blue: "#1864ab",
  grape: "#862e9c",
  indigo: "#364fc7",
  violet: "#5f3dc4",
  pink: "#a61e4d",
} as const;

/**
 * The dark scheme's ORANGE light-variant surface (an orange Alert or Badge). Mantine's own is `darken(orange-9, .5)`, a brown at 17 degrees of hue that reads as red
 * beside a red one (the overview proposal's "Not settled" note), while the vocabulary says orange is the soft warning and red the hard stop. The 5-shade darkened keeps
 * the same depth at 29 degrees, an amber-brown that stays on the orange side; the 0-shade ink stays far above AA on it, but the dimmed text token does NOT (about 4.0:1): no dimmed text on
 * an orange surface (`theme.test.ts` pins all three).
 * @public the contrast tests read it (`theme.test.ts`); knip's production run sees no importer.
 */
export const DARK_ORANGE_TINT = { surface: 0.62, hover: 0.5, shade: 5 } as const;

function schemeVariables(tokens: typeof LIGHT_TOKENS | typeof DARK_TOKENS): Record<string, string> {
  return {
    "--mantine-color-text": tokens.text,
    "--mantine-color-dimmed": tokens.dimmed,
    "--mantine-color-placeholder": tokens.placeholder,
    "--astrolabe-canvas": tokens.canvas,
    "--astrolabe-table-hover": tokens.tableHover,
    "--mantine-color-default-border": tokens.border,
    "--mantine-color-error": tokens.error,
    "--astrolabe-ink-error": tokens.inkError,
    "--astrolabe-destructive-hover": tokens.destructiveHover,
    "--astrolabe-accent-ink": tokens.accentInk,
  };
}

export const cssVariablesResolver: CSSVariablesResolver = (theme) => ({
  variables: {},
  light: {
    ...schemeVariables(LIGHT_TOKENS),
    ...teamColourVariables("light", theme.colors),
    ...Object.fromEntries(
      Object.entries(LIGHT_VARIANT_INKS).map(([hue, ink]) => [`--mantine-color-${hue}-light-color`, ink]),
    ),
  },
  dark: {
    ...schemeVariables(DARK_TOKENS),
    ...teamColourVariables("dark", theme.colors),
    "--mantine-color-orange-light": darken(theme.colors.orange[DARK_ORANGE_TINT.shade], DARK_ORANGE_TINT.surface),
    "--mantine-color-orange-light-hover": darken(theme.colors.orange[DARK_ORANGE_TINT.shade], DARK_ORANGE_TINT.hover),
  },
});
