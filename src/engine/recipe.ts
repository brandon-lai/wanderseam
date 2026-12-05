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
  skin: Rgb;
  hair: Rgb;
  /** Per-recipe grade: saturation, contrast pivot and strength, warm/cool split. */
  grade: { saturation: number; contrast: number; lift: Rgb; gain: Rgb };
};

const sunAzimuth = (-38 * Math.PI) / 180; // measured from +x toward -z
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
  skyZenith: lin("ultramarine", 600),
  skyMid: lin("cobalt", 400),
  skyHorizon: lin("cobalt", 100),
  haze: mixRgb(lin("cobalt", 200), lin("cobalt", 100), 0.4),
  hazeDistance: 2600,
  cloudLit: lin("cream", 50),
  cloudShade: mixRgb(lin("ultramarine", 300), lin("cobalt", 300), 0.45),
  grassLit: [lin("sap", 300), lin("sap", 400), mixRgb(lin("sap", 200), lin("sap", 300), 0.5)],
  grassDeep: [lin("sap", 600), lin("emerald", 600), lin("sap", 500)],
  grassTip: lin("sap", 100),
  leaf: [lin("emerald", 600), lin("emerald", 700), lin("sap", 600)],
  leafLight: lin("sap", 300),
  wood: lin("ochre", 600),
  woodShade: lin("ochre", 800),
  stone: mixRgb(lin("cream", 300), lin("ochre", 200), 0.12),
  flowers: [lin("cream", 50), lin("cobalt", 200), lin("cream", 50), lin("sap", 100), lin("ochre", 50)],
  accent: lin("vermilion", 500),
  shirt: lin("cream", 50),
  trousers: lin("ultramarine", 900),
  straw: lin("ochre", 200),
  skin: mixRgb(lin("ochre", 100), lin("vermilion", 100), 0.3),
  hair: lin("ochre", 900),
  grade: {
    saturation: 1.08,
    contrast: 1.04,
    lift: lin("ultramarine", 950),
    gain: [1, 1, 1],
  },
};
