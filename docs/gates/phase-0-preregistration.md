# Phase 0 gate: pre-registration

Written and committed before the engine existed, before any capture and before any judge
saw anything. Nothing in this file changes after results are seen. If the design turns out
to be invalid, a new pre-registration is written in a new file, and the report says so.

## The gate

PRD roadmap, Phase 0: "One static Lone Tree Meadow scene with an orbit camera." Gate:
"Screenshot sits beside the references without standing out."

## Image set (one per round)

17 images:

1. **The nine reference images** from the PRD, in its order (moonlit lake, daisy stream,
   lotus pond, lone tree meadow, hydrangea coast, afternoon shade, country halt, red canoe
   lake, iris marsh).
2. **Four engine captures** of Lone Tree Meadow, views 0 to 3 as defined in `src/views.ts`
   at capture time, on the WebGPU backend. URL: `/?capture=1&view=N`, default settings
   otherwise (brush 1, default resolution scale).
3. **Four control captures**: the same four views with the painterly pipeline off,
   `/?capture=1&view=N&painterly=0`, same backend. The control is plain lit three.js: the
   same geometry and base colours with standard PBR materials, a directional sun and a
   hemisphere light, a plain gradient sky, flat cloud cards and no post-processing.

Capture procedure, identical for engine and control:

- Google Chrome on this Mac with the real GPU (`GPU=1`: ANGLE on Metal, GPU enabled),
  driven over CDP. The capture tool checks `window.__ws.backend` and refuses to save unless
  it is `WebGPU`. If headless Chrome can't provide WebGPU, headed Chrome over CDP is used,
  and the report says so.
- Viewport 1170×658 CSS pixels at device pixel ratio 2 (drawing buffer 2340×1316). The
  canvas fills the viewport and nothing is drawn over it. Captured as a PNG of the
  viewport with CDP `Page.captureScreenshot` after `window.__ws.ready` is true.
- Downsampled to 1170×658 with sharp's lanczos3.

Encoding, identical for all 17 images:

- sharp 0.35.6, resize to exactly 1170×658 (references already are), JPEG quality 90,
  4:2:0 chroma subsampling, no mozjpeg, all metadata stripped.
- Each image gets a random filename of 8 hex characters from `crypto.randomBytes`
  (for example `3f9a1c2b.jpg`), new for every round.
- The images are written to a new folder under `/tmp` that holds nothing else. The mapping
  from filenames to identities is kept outside the repository and outside that folder
  until every judge in the round has answered.

## Judges

- Five judges per round, each a fresh subagent with no conversation history, each on a
  different model: claude-opus-5.5, claude-sonnet-5.5, gpt-6.2-sol, gemini-4-carbon,
  grok-4.7.
- Substitutes, used in this order if a judge can't view images, says it didn't view them,
  or returns an answer that can't be scored (a Q2 line missing for any image, or a filename
  that isn't in the set): gpt-6.1-sol, gemini-4-argon, claude-haiku-5.5, gpt-5.6-sol.
  Every substitution is reported.
- Each judge gets the prompt below and nothing else: no PRD, no code, no description of the
  project, no hint which images are which. The image paths are listed in a fresh random
  order for each judge.
- Every round uses new judges (new subagents), never a judge that has seen an earlier round.

## The prompt (exact)

The only part that varies is the list of paths.

```text
You are judging a set of images. Look at every image file listed below, using your file-viewing tool on each one. Do not open, list or search any other file or folder, and do not run any commands.

Images:
<one absolute path per line>

Answer two questions.

Q1. Which of these images don't belong with the rest? Name each one, with one line on why.

Q2. For each image: Could this sit in the same set? (yes or no)

Reply in exactly this format and nothing else:

Q1:
- <filename>: <one line on why>
(one line per image that doesn't belong; write "- none" if every image belongs)

Q2:
<filename>: yes
<filename>: no
(one line per image, every image listed exactly once, in the order given above)
```

## Scoring

- An image is **singled out by a judge** if that judge names it in Q1 or answers "no" for
  it in Q2.
- **Majority**: more than half of the valid judges. With five valid judges, that is three.
  A round needs at least three valid judges, or it is repeated with the next substitutes.
- **Validity**: the round is valid only if **every one of the four control images** is
  singled out by a majority. If any control image is not, the test could not single out
  the control and is **invalid**: it is neither a pass nor a fail, and the design is
  redesigned under a new pre-registration, which the report records.
- **Pass**: the round is valid, and **no engine capture** is singled out by a majority.
- **Fail**: the round is valid, and at least one engine capture is singled out by a
  majority.
- References singled out are reported but don't affect the result.

## Rounds

- Round 1 judges the first look. After a failed round, the look may be revised (engine
  changes only), and a new round runs with fresh judges and new filenames.
- At most three revisions, so at most four rounds. If round 4 fails, Phase 0 stops, as the
  PRD's risk table says ("stop and rethink if it fails its gate"): the look test ships
  anyway, the report says what to rethink, and Brandon decides.
- The prompt, pass rule, validity rule, models, image count and encoding never change
  between rounds.
- Every round is reported, pass or fail.

## WebGL2 parity run (not the gate)

After the gate is decided, the same procedure runs once more with the four engine captures
taken on the WebGL2 backend (`&gl=2`, capture tool requires `window.__ws.backend` to be
`WebGL2`), the controls also on WebGL2, and five fresh judges. It is reported but doesn't
change the gate. Each WebGPU and WebGL2 capture pair of the same view is also compared
numerically: mean absolute difference per channel on the 0 to 255 scale, and the share of
pixels differing by more than 16 in any channel.

## Records

- `docs/gates/phase-0/round-N/`: the engine and control JPEGs exactly as judged, every
  judge's raw answer, the model behind each judge, the filename-to-identity mapping (the
  references by name only; their images never enter the repository) and the score table.
- The side-by-side sheet with the references stays in the gitignored `local/gate/` folder.
