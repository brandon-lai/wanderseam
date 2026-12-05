import { RAMPS, SHADOWS, type RampName, type Step } from "../palette.gen";

// Lone Tree Meadow, PRD p.12: late morning; rolling grassy hills; tall grass and
// scattered wildflowers; one huge tree and a boulder; impasto. Every colour is a palette
// step from DESIGN.md, never a value sampled from the mood board.

export type Rgb = [number, number, number];

export const lin = (ramp: RampName, step: Step): Rgb => [...RAMPS[ramp][step].linear] as Rgb;
export const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
export const scaleRgb = (a: Rgb, s: number): Rgb => [a[0] * s, a[1] * s, a[2] * s];

export type Recipe = {
  id: string;
  name: string;
  brush: number;
  /** Direction toward the sun, world space (normalized at use). */
  sunDir: [number, number, number];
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
  leaf: Rgb[];
  leafLight: Rgb;
  wood: Rgb;
  woodShade: Rgb;
  stone: Rgb;
  flowers: Rgb[];
  accent: Rgb;
  shirt: Rgb;
  trousers: Rgb;
  straw: Rgb;
  /** The rolled sleeping mat strapped to the rucksack. */
  mat: Rgb;
  skin: Rgb;
  hair: Rgb;
  /**
   * Per-recipe grade: saturation and contrast in display space, and the floor, the share
   * of the shadow colour every pixel is lifted by, so nothing reaches black and the
   * darkest pixels keep the shadow's hue.
   */
  grade: { saturation: number; contrast: number; floor: number };
};

// Direction toward the sun as atan2(z, x). The world's compass is arbitrary; this puts the
// sun to the right of and a little behind the arrival view, so the tree is side-lit and its
// cast shadow lies across the meadow in view. Late morning is carried by the elevation.
const sunAzimuth = (155 * Math.PI) / 180;
const sunElevation = (47 * Math.PI) / 180;

export const LONE_TREE_MEADOW: Recipe = {
  id: "lone-tree-meadow",
  name: "Lone Tree Meadow",
  brush: 1,
  sunDir: [
    Math.cos(sunElevation) * Math.cos(sunAzimuth),
    Math.sin(sunElevation),
    Math.cos(sunElevation) * Math.sin(sunAzimuth),
  ],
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
  leaf: [lin("emerald", 700), lin("emerald", 800), lin("sap", 700)],
  leafLight: mixRgb(lin("sap", 400), lin("sap", 300), 0.3),
  // Warm ochre bark, greyed a little. The shade albedo is deliberately red-heavy: the
  // recipe's cyan shadow multiplies most of the red out, so vermilion here lands on a warm
  // umber in shade (an ultramarine mix landed on lavender).
  wood: mixRgb(lin("ochre", 500), lin("cream", 400), 0.35),
  woodShade: mixRgb(lin("vermilion", 500), lin("ochre", 600), 0.3),
  stone: mixRgb(lin("cream", 300), lin("ochre", 200), 0.15),
  // Wildflowers: cream-white, cobalt, pale ochre-yellow and a pale ultramarine. Never the
  // accent's vermilion, so the frame keeps exactly one warm accent.
  flowers: [lin("cream", 100), lin("cobalt", 300), lin("cream", 100), lin("ochre", 200), lin("ultramarine", 200)],
  accent: lin("vermilion", 500),
  shirt: lin("cream", 50),
  trousers: lin("ultramarine", 900),
  straw: lin("ochre", 200),
  mat: lin("cream", 200),
  // A sun-browned tan, darker than the shirt so hands and neck read as skin at a distance.
  skin: scaleRgb(mixRgb(mixRgb(lin("ochre", 300), lin("cream", 400), 0.3), lin("vermilion", 300), 0.25), 0.78),
  hair: lin("ochre", 900),
  grade: { saturation: 1.16, contrast: 1.08, floor: 0.075 },
};
