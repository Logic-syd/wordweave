/** Bundled palettes only. No user-supplied CSS, URLs or custom properties. */
export const themes = [
  {
    id: "sakura",
    name: "樱花粉",
    swatch: "#f2a8c1",
    ink: "#914562",
    hover: "#eb96b4",
    onAccent: "#60243d",
    tint: "#fbedf2",
  },
  {
    id: "mist",
    name: "雾蓝",
    swatch: "#a8ccf8",
    ink: "#275f97",
    hover: "#91bdf3",
    onAccent: "#123962",
    tint: "#eaf3ff",
  },
  {
    id: "pine",
    name: "松叶绿",
    swatch: "#abd7bd",
    ink: "#2c7250",
    hover: "#94caae",
    onAccent: "#193e30",
    tint: "#e7f5ed",
  },
  {
    id: "graphite",
    name: "石墨灰",
    swatch: "#cbd0d9",
    ink: "#505966",
    hover: "#b9c1cd",
    onAccent: "#242936",
    tint: "#eceff4",
  },
] as const;
export type ThemeId = (typeof themes)[number]["id"];
export type AppearanceMode = "system" | "light" | "dark";
export type Appearance = { theme: ThemeId; mode: AppearanceMode };
export const APPEARANCE_KEY = "wordweave.appearance";
export const DEFAULT_APPEARANCE: Appearance = {
  theme: "sakura",
  mode: "system",
};

export function themeById(id: ThemeId) {
  return themes.find((theme) => theme.id === id) ?? themes[0];
}

function validTheme(id: unknown): id is ThemeId {
  return themes.some((theme) => theme.id === id);
}

function validMode(mode: unknown): mode is AppearanceMode {
  return mode === "system" || mode === "light" || mode === "dark";
}

/** Repair individual invalid fields from old installations. */
export function readAppearance(value: unknown): Appearance {
  const saved =
    value && typeof value === "object" ? (value as Partial<Appearance>) : {};
  return {
    theme: validTheme(saved.theme) ? saved.theme : DEFAULT_APPEARANCE.theme,
    mode: validMode(saved.mode) ? saved.mode : DEFAULT_APPEARANCE.mode,
  };
}

export function validAppearancePatch(
  value: unknown,
): value is Partial<Appearance> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const entries = Object.entries(value);
  return (
    entries.length > 0 &&
    entries.every(
      ([key, item]) =>
        (key === "theme" && validTheme(item)) ||
        (key === "mode" && validMode(item)),
    )
  );
}

const light = {
  bg: "#fbfaf9",
  surface: "#ffffff",
  subtle: "#f6f5f7",
  text: "#302d34",
  muted: "#706a76",
  line: "#e6e3e8",
  danger: "#a42842",
  "danger-bg": "#fff0f2",
  success: "#326848",
  shadow: "#2717351a",
};
const dark = {
  bg: "#191a20",
  surface: "#24252c",
  subtle: "#303139",
  text: "#f7f6f8",
  muted: "#c0bfc9",
  line: "#484851",
  danger: "#ffabb7",
  "danger-bg": "#442731",
  success: "#94dfb2",
  shadow: "#00000059",
};

export function appearanceColors(value: Appearance, systemDark: boolean) {
  const theme = themeById(value.theme);
  const night = value.mode === "system" ? systemDark : value.mode === "dark";
  return {
    ...(night ? dark : light),
    scheme: night ? "dark" : "light",
    accent: theme.swatch,
    "accent-hover": theme.hover,
    "on-accent": theme.onAccent,
    strong: night ? theme.swatch : theme.ink,
    "on-strong": night ? theme.onAccent : "#fff",
    tint: night
      ? "color-mix(in srgb, " + theme.swatch + " 14%, " + dark.surface + ")"
      : theme.tint,
  };
}

/** Target only the extension document or our own shadow host, never the website root. */
export function bindAppearance(target: HTMLElement) {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  let current = DEFAULT_APPEARANCE;
  function paint() {
    const colors = appearanceColors(current, media.matches);
    target.dataset.wwTheme = current.theme;
    target.dataset.wwScheme = colors.scheme;
    for (const [name, color] of Object.entries(colors))
      target.style.setProperty("--ww-" + name, color);
    target.style.setProperty("color-scheme", colors.scheme, "important");
  }
  media.addEventListener("change", () => {
    if (current.mode === "system") paint();
  });
  paint();
  return (value: Appearance) => {
    if (current.theme === value.theme && current.mode === value.mode) return;
    current = value;
    paint();
  };
}
