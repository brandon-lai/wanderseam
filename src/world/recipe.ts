import { RAMPS, SHADOWS, type RampName, type Step } from "../palette.gen.ts";
import { asin, atan2, cos, sin, PI } from "./dmath.ts";
import { createRng } from "./rng.ts";

// A recipe is data: everything PRD p.11 says a recipe controls (palette and accent colour,
// time of day, sky and cloud shapes, terrain type, water bodies, flora mix and density,
// landmark props, ambient life, brush strength, ambient sound bed), plus its shadow colour
// and grade. The seed then varies terrain shape, prop placement, flora clustering, the
// accent choice and a time-of-day nudge of up to an hour (resolveRecipe, and generate.ts).
//
// Phase 1 fills in and tunes Lone Tree Meadow only. Fields this phase cannot draw yet
// (water, ambient life, sound, weather variants) are typed and carried, never faked: the
// generator and engine read only what they can honour, and resolveRecipe says which
// fields are carried for later.

export type Rgb = [number, number, number];

export const lin = (ramp: RampName, step: Step): Rgb => [...RAMPS[ramp][step].linear] as Rgb;
export const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const scaleRgb = (a: Rgb, s: number): Rgb => [a[0] * s, a[1] * s, a[2] * s];

/** Every colour the painter mixes for one recipe, as linear sRGB palette steps. */
export type Palette = {
  sun: Rgb;
  /** The colour cream-50 takes in shade: every shadow is this multiplied into albedo. */
  shadow: Rgb;
  /** Light the shadowed side still gets from the sky, as a share of the sun. */
  skyFill: number;
  skyZenith: Rgb;
  skyMid: Rgb;
  skyHorizon: Rgb;
  haze: Rgb;
  hazeDistance: number;
  cloudLit: Rgb;
  cloudShade: Rgb;
  grassLit: Rgb[];
  grassDeep: Rgb[];
  grassTip: Rgb;
  /** Blue-green for the meadow's cooler patches. */
  grassCool: Rgb;
  /** Straw-green the drier clumps turn toward, toward their tips. */
  grassDry: Rgb;
  /** Worn earth on the path. */
  earth: Rgb;
  leaf: Rgb[];
  leafLight: Rgb;
  wood: Rgb;
  woodShade: Rgb;
  /** Weathered, silvered timber: the bench and the field gate. */
  timber: Rgb;
  stone: Rgb;
  flowers: Rgb[];
  shirt: Rgb;
  trousers: Rgb;
  straw: Rgb;
  /** The rolled sleeping mat strapped to the rucksack. */
  mat: Rgb;
  skin: Rgb;
  hair: Rgb;
  /** Bare primed canvas, where the painting runs out at the world's edge. */
  canvas: Rgb;
  /** The blue-pencil underdrawing under the paint at the edge (DESIGN.md: pencil-blue). */
  pencil: Rgb;
};

/**
 * Per-recipe grade: saturation and contrast in display space, and the floor, the share of
 * the shadow colour every pixel is lifted by, so nothing reaches black and the darkest
 * pixels keep the shadow's hue.
 */
export type Grade = { saturation: number; contrast: number; floor: number };

/** The one warm accent. The seed picks a colour from `colors` and a point of interest from `near`. */
export type AccentSpec = { object: "rucksack"; colors: Rgb[]; near: PoiKind[] };

/**
 * Time of day: a nominal hour, nudged by the seed up to `nudgeHours` either way, turned into
 * a sun direction by a simple solar model at the given latitude and declination. North sits
 * at `northAzimuth` (the world's atan2(z, x)), chosen so the nominal hour gives the sun
 * Phase 0 tuned the look against.
 */
export type TimeSpec = { label: string; hour: number; nudgeHours: number; latitude: number; declination: number; northAzimuth: number };

export type CloudShape = "cumulus" | "cirrus" | "stratus" | "clear";
export type SkySpec = {
  clouds: { shape: CloudShape; banks: number; high: number; hero: boolean };
  /** Share of the ground under cloud shadow at any moment, 0 to 1. */
  cover: number;
};

export type TerrainType = "meadow" | "valley" | "lakeshore" | "marsh";
export type TerrainSpec = {
  type: TerrainType;
  /** Metres of relief in the long swells, and their wavelength. */
  swell: number;
  swellScale: number;
  /** Metres of shorter undulation, and its wavelength. */
  undulation: number;
  undulationScale: number;
  /** A broad fall across the whole core, in metres from one side to the other. */
  tilt: number;
};

/** The painted horizon band beyond the walkable core: visual only. */
export type HorizonSpec = {
  hills: { from: number; height: number };
  ranges: { from: number; height: number };
  mountains: { from: number; height: number };
  /** Woods on the far hills (cards), as a share of the band they may cover. */
  woods: number;
};

export type WaterBody = { kind: "lake" | "stream" | "pond" | "sea" | "marsh-pools"; share: number };

export type FloraSpec = {
  grass: { height: [number, number]; lushness: number };
  /** Wildflowers per square metre in a full drift, and their mix (palette.flowers indices with weights). */
  flowers: { perM2: number; mix: [number, number][]; drift: number; scatter: number };
  shrubs: null;
  trees: "landmark-only";
};

export type PoiKind = "lone-tree" | "boulder" | "bench" | "cairn" | "gate" | "outcrop";
export type LandmarkSpec = { kind: PoiKind };
export type PoiSpec = { min: number; max: number; pool: PoiKind[] };
export type PathSpec = { width: number; wear: number };

export type LifeSpec = { kind: "fireflies" | "koi" | "birds" | "cat" | "petals"; count: number };
export type SoundSpec = { bed: "wind-in-grass" | "water-lapping" | "cicadas" | "crickets-frogs" | "sea-gulls" | "crossing-bell"; music: { key: string; tempo: number } };
export type WeatherKind = "clear" | "morning-mist" | "after-rain";

export type Recipe = {
  id: string;
  name: string;
  palette: Palette;
  accent: AccentSpec;
  time: TimeSpec;
  sky: SkySpec;
  terrain: TerrainSpec;
  horizon: HorizonSpec;
  water: WaterBody[];
  flora: FloraSpec;
  /** Always placed. */
  landmarks: LandmarkSpec[];
  /** Points of interest in total, landmarks included, and the pool the rest come from. */
  pois: PoiSpec;
  path: PathSpec | null;
  life: LifeSpec[];
  /** Kuwahara strength, 0 (gouache) to 1 (impasto). */
  brush: number;
  sound: SoundSpec;
  grade: Grade;
  weather: WeatherKind[];
};

/** What the painter reads: the palette with the seed's accent and sun resolved. */
export type Look = Palette & {
  id: string;
  name: string;
  brush: number;
  /** Direction toward the sun, world space, unit length. */
  sunDir: [number, number, number];
  accent: Rgb;
  grade: Grade;
};

/** Sun direction (atan2(z, x) azimuth, elevation) for an hour of the day. */
export function sunAt(time: TimeSpec, hour: number): { dir: [number, number, number]; azimuth: number; elevation: number } {
  const lat = (time.latitude * PI) / 180;
  const dec = (time.declination * PI) / 180;
  const h = ((hour - 12) * 15 * PI) / 180;
  const sinEl = sin(lat) * sin(dec) + cos(lat) * cos(dec) * cos(h);
  const el = asin(sinEl);
  // Compass azimuth from north, clockwise (east = +π/2).
  const az = atan2(-cos(dec) * sin(h), sin(dec) * cos(lat) - cos(dec) * sin(lat) * cos(h));
  // The world's compass: north at northAzimuth, east a quarter turn on, so clockwise from
  // above (+y) is increasing atan2(z, x) in three.js's right-handed frame.
  const world = time.northAzimuth + az;
  const ce = cos(el);
  return { dir: [ce * cos(world), sin(el), ce * sin(world)], azimuth: world, elevation: el };
}

/** The world azimuth of north that puts the sun at `azimuth` at the nominal hour. */
function northFor(time: Omit<TimeSpec, "northAzimuth">, azimuth: number): number {
  const probe = sunAt({ ...time, northAzimuth: 0 }, time.hour);
  return azimuth - probe.azimuth;
}

export type Resolved = {
  recipe: Recipe;
  look: Look;
  /** Hours added to the recipe's nominal hour, within ±nudgeHours. */
  nudge: number;
  hour: number;
  sun: { azimuth: number; elevation: number };
  accentColor: number;
  weather: WeatherKind;
  /** Fields this phase carries but does not draw yet, and the phase that draws them. */
  carried: string[];
};

/**
 * Applies the seed's choices that are pure palette and light: the time nudge and the accent
 * colour. Where the accent sits is the generator's (generate.ts), since it needs the land.
 */
export function resolveRecipe(recipe: Recipe, seed: number): Resolved {
  const rng = createRng(seed).fork("recipe");
  const nudge = rng.range(-recipe.time.nudgeHours, recipe.time.nudgeHours);
  const hour = recipe.time.hour + nudge;
  const sun = sunAt(recipe.time, hour);
  const accentColor = rng.int(0, recipe.accent.colors.length - 1);
  const carried: string[] = [];
  if (recipe.water.length) carried.push("water (Phase 4)");
  if (recipe.life.length) carried.push("ambient life (Phase 4)");
  carried.push("sound bed and music (Phase 4)");
  if (recipe.weather.length > 1) carried.push("weather variants (Phase 4; every world is clear until then)");
  const look = lookAt(recipe, hour, accentColor);
  return { recipe, look, nudge, hour, sun: { azimuth: sun.azimuth, elevation: sun.elevation }, accentColor, weather: "clear", carried };
}

/** The painter's look for a recipe at an hour, with one of its accent colours. */
export function lookAt(recipe: Recipe, hour: number, accentColor: number): Look {
  return {
    ...recipe.palette,
    id: recipe.id,
    name: recipe.name,
    brush: recipe.brush,
    sunDir: sunAt(recipe.time, hour).dir,
    accent: recipe.accent.colors[accentColor],
    grade: recipe.grade,
  };
}

const LTM_TIME = { label: "late morning", hour: 10.5, nudgeHours: 1, latitude: 47, declination: 8.5 };

// Lone Tree Meadow, PRD p.12: late morning; rolling grassy hills; tall grass and scattered
// wildflowers; one huge tree and a boulder; impasto. Every colour is a palette step from
// DESIGN.md, never a value sampled from the mood board.
export const LONE_TREE_MEADOW: Recipe = {
  id: "lone-tree-meadow",
  name: "Lone Tree Meadow",
  palette: {
    sun: lin("ochre", 50),
    shadow: [...SHADOWS["lone-tree-meadow"].linear] as Rgb,
    skyFill: 0.0,
    skyZenith: mixRgb(lin("ultramarine", 600), lin("cobalt", 700), 0.45),
    skyMid: mixRgb(lin("cobalt", 400), lin("cobalt", 500), 0.55),
    skyHorizon: mixRgb(lin("cobalt", 200), lin("cream", 50), 0.3),
    haze: mixRgb(lin("cobalt", 300), lin("cobalt", 200), 0.45),
    hazeDistance: 3400,
    cloudLit: lin("cream", 50),
    cloudShade: mixRgb(lin("ultramarine", 300), lin("cobalt", 300), 0.4),
    grassLit: [lin("sap", 400), lin("sap", 500), mixRgb(lin("sap", 300), lin("sap", 400), 0.5)],
    grassDeep: [lin("emerald", 700), lin("emerald", 800), lin("sap", 700)],
    grassTip: lin("sap", 200),
    grassCool: mixRgb(lin("emerald", 500), lin("sap", 500), 0.45),
    grassDry: mixRgb(lin("sap", 300), lin("ochre", 200), 0.45),
    // A worn footpath: pale ochre earth, a little green left in it.
    earth: mixRgb(mixRgb(lin("ochre", 300), lin("cream", 300), 0.45), lin("sap", 400), 0.12),
    leaf: [lin("emerald", 700), lin("emerald", 800), lin("sap", 700)],
    leafLight: mixRgb(lin("sap", 400), lin("sap", 300), 0.3),
    // Warm ochre bark, greyed a little. The shade albedo is deliberately red-heavy: the
    // recipe's cyan shadow multiplies most of the red out, so vermilion here lands on a warm
    // umber in shade (an ultramarine mix landed on lavender).
    wood: mixRgb(lin("ochre", 500), lin("cream", 400), 0.35),
    woodShade: mixRgb(lin("vermilion", 500), lin("ochre", 600), 0.3),
    timber: mixRgb(lin("cream", 400), lin("ochre", 400), 0.35),
    stone: mixRgb(lin("cream", 300), lin("ochre", 200), 0.15),
    // Wildflowers: cream-white, cobalt, pale ochre-yellow and a pale ultramarine. Never the
    // accent's vermilion, so the frame keeps exactly one warm accent.
    flowers: [lin("cream", 100), lin("cobalt", 300), lin("cream", 100), lin("ochre", 200), lin("ultramarine", 200)],
    shirt: lin("cream", 50),
    trousers: lin("ultramarine", 900),
    straw: lin("ochre", 200),
    mat: lin("cream", 200),
    // A sun-browned tan, darker than the shirt so hands and neck read as skin at a distance.
    skin: scaleRgb(mixRgb(mixRgb(lin("ochre", 300), lin("cream", 400), 0.3), lin("vermilion", 300), 0.25), 0.78),
    hair: lin("ochre", 900),
    canvas: mixRgb(lin("cream", 100), lin("ochre", 100), 0.25),
    pencil: lin("cobalt", 600),
  },
  // Three warm accents of the same rucksack: vermilion, a deeper madder, and a red-orange.
  accent: {
    object: "rucksack",
    colors: [lin("vermilion", 500), lin("vermilion", 600), mixRgb(lin("vermilion", 500), lin("ochre", 500), 0.3)],
    near: ["lone-tree", "boulder", "bench", "cairn", "gate", "outcrop"],
  },
  time: { ...LTM_TIME, northAzimuth: northFor(LTM_TIME, (155 * PI) / 180) },
  // Fair-weather cumulus: about a fifth of the ground in cloud shadow at any moment.
  sky: { clouds: { shape: "cumulus", banks: 8, high: 10, hero: true }, cover: 0.22 },
  terrain: { type: "meadow", swell: 15, swellScale: 320, undulation: 3.2, undulationScale: 75, tilt: 18 },
  horizon: {
    hills: { from: 700, height: 70 },
    ranges: { from: 1500, height: 240 },
    mountains: { from: 3300, height: 560 },
    woods: 0.45,
  },
  water: [],
  flora: {
    grass: { height: [0.42, 0.95], lushness: 1 },
    flowers: { perM2: 6, mix: [[0, 0.55], [3, 0.2], [1, 0.15], [4, 0.1]], drift: 23, scatter: 0.12 },
    shrubs: null,
    trees: "landmark-only",
  },
  landmarks: [{ kind: "lone-tree" }, { kind: "boulder" }],
  // At least four: a kilometre of open meadow needs somewhere to walk to in every quarter.
  pois: { min: 4, max: 6, pool: ["bench", "cairn", "gate", "outcrop", "outcrop"] },
  path: { width: 1.1, wear: 0.8 },
  life: [],
  brush: 1,
  sound: { bed: "wind-in-grass", music: { key: "D major", tempo: 64 } },
  grade: { saturation: 1.16, contrast: 1.08, floor: 0.075 },
  weather: ["clear", "morning-mist", "after-rain"],
};

export const RECIPES: Record<string, Recipe> = { [LONE_TREE_MEADOW.id]: LONE_TREE_MEADOW };
