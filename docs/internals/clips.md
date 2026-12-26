# Clips

Read this before you change `record.ts`, `clip-recorder.ts`, `clips.ts`, `frames.ts`, `motion.ts` or `pictures.ts` in `src/client`, or `src/hub/clips.ts`. Paths are in `packages/lastword`. [Notes](../notes.md#show-the-agent-what-happens) describes a clip for its user.

## Only the person starts a clip

- `askToCapture` in `src/client/record.ts` is the one place that asks the browser for the tab. It is called from the press of a button.
- A clip lasts `CLIP_SECONDS` at most.
- Every track is stopped the moment the recording ends, however it ends.

## Get out of the way while it runs

- The editor is hidden, as in [Hidden means gone](editor-ui.md#hidden-means-gone), but for the control that stops the recording (`src/client/clip-recorder.ts`). It is glass like the round button, stands in its place, and steps aside by the same rule (`Launcher.stepAside`).
- The page hears everything except the <kbd>Esc</kbd> that stops the recording.
- Nothing of a clip is red. The browser shows its own sign that the tab is shared, and red is for what failed.

## Show the person exactly what the agent gets

- **Pictures** of the whole tab, for the agent to read. They are never drawn over the page. Every frame the browser sends is read, with `MediaStreamTrackProcessor`, so that a change of one frame is kept: a video element skips frames while the page is busy. `src/client/frames.ts` chooses the pictures, and the person sees those same pictures before sending.
- **Movement**, for a note on an element: how it moved, in numbers (`src/client/motion.ts`). They go to the agent as data, beside the pictures.
- **The film** is for the person alone. `describeClip` in `src/agent/describe.ts` leaves it out.

What the pictures and the numbers are, and that the person judges the movement, is said beside the data, and only when they are there (`stepsFor` in `src/agent/steps.ts`).

## Trust nothing the page sends

- `readClip` in `src/hub/clips.ts` checks each picture (JPEG or PNG, within the limits) and the film (WebM, up to `CLIP_FILM_BYTES`). A larger film is refused, never cut. Movement is cut down to `MOTION_LIMITS`.
- The hub writes into `.lastword/clips` under names it makes. The page never names a file.
- The film is served only as a video, with a policy that lets nothing in it run, at an address made for that film (`POST /api/watch`).
- The page gets the pictures with the token in a header and shows them from blob addresses (`src/client/pictures.ts`), so that [no address holds the token](agent-and-safety.md#put-the-token-in-no-address).

## A clip belongs to its turn

A clip is kept with the turn it was sent with (`Turn.clip`). It goes with the note, or as soon as the code it shows is put back. A turn that only puts code back is handed no clip.
