// The canvas's accessible name, written for the world that was built: its light, what stands
// in it, where the one warm accent rests, and the controls. A screen reader reads it; nothing
// shows on screen (still no HUD). index.html carries a general one until the world arrives.
import type { World } from "../world/types.ts";

const ONE: Record<string, string> = { "lone-tree": "the tree", boulder: "the boulder", outcrop: "a rocky outcrop", cairn: "a cairn", bench: "a bench", gate: "a field gate" };
const MANY: Record<string, string> = { outcrop: "rocky outcrops", cairn: "cairns", bench: "benches", gate: "field gates" };
const NUMBER = ["", "", "two", "three", "four"];
const ACCENT = ["red", "deep red", "orange-red"];

const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

export function describeWorld(world: World): string {
  const light = world.hour < 10 ? "mid-morning" : "late-morning";
  const counts = new Map<string, number>();
  for (const p of world.pois) if (p.kind !== "lone-tree" && p.kind !== "boulder") counts.set(p.kind, (counts.get(p.kind) ?? 0) + 1);
  const others = [...counts].map(([k, n]) => (n === 1 ? ONE[k] : `${NUMBER[n] ?? n} ${MANY[k]}`));
  const things = ["a footpath", ...(world.walls.length ? ["old dry-stone walls"] : []), ...others.map((s) => s.replace(/^the /, "a "))];
  const at = world.pois[world.accent.poi];
  const by = !at || at.kind === "lone-tree" ? "the tree's trunk" : (counts.get(at.kind) ?? 1) > 1 ? `one of the ${MANY[at.kind]}` : ONE[at.kind].replace(/^a /, "the ");
  const colour = ACCENT[world.accent.color] ?? "red";
  return (
    `A painted meadow in ${light} light: one huge tree, a boulder, ${list(things)}, ` +
    `and ${/^[aeiou]/.test(colour) ? "an" : "a"} ${colour} rucksack resting against ${by}. ` +
    "You are the small figure in the straw hat. W A S D or the arrow keys walk, Shift runs, Space hops, E sits, " +
    "drag to look around and scroll to zoom. Hold the right mouse button or F to draw the knife, then drag to cut " +
    "or press Space to cut a doorway ahead; a gamepad works too."
  );
}
