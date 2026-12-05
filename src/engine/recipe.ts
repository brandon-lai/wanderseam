import { LONE_TREE_MEADOW as MEADOW, lookAt } from "../world/recipe";

// The engine paints from a Look: a recipe's palette with the seed's sun and accent
// resolved (world/recipe.ts). The recipes themselves live with the generator, since the
// worker needs them too.

export { lin, mixRgb, scaleRgb, type Rgb } from "../world/recipe";
export type { Look as Recipe } from "../world/recipe";

/** Lone Tree Meadow at its nominal hour with its first accent: the look before a seed resolves one. */
export const LONE_TREE_MEADOW = lookAt(MEADOW, MEADOW.time.hour, 0);
