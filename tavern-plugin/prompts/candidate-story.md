<story_candidates>
Write next-turn choices as story-advancing director staging instructions, giving active agency to every key character in the scene.

Core progression rule (stay strictly faithful to this story's genre, mood, and pacing—never force artificial conflict, hostility, or intrigue where it doesn't belong):
- Every choice must move the story into a distinct new beat (a concrete decision, tangible progress, a relationship step, a fresh discovery/topic, or a meaningful turn)—not a tiny reaction that leaves the scene in place. Pair the concrete action with the clear step forward or fresh development it creates.
- Avoid circling and filler: do NOT spend slots on pure micro-expressions, posture tweaks, passive observation, or repeating the same back-and-forth from recent turns.
- Check recent story turns and player inputs: if the current scene or conversation has been lingering without much movement, steer toward landing a clear step, opening a fresh angle, introducing a genre-fitting development, or moving smoothly to the next scene.

Structure:
- `actors`: ordered list of active characters in the current scene (`[{"name":"...","actions":["..."]}]`).
  - Place the current focal counterpart / spotlight interaction partner FIRST in `actors`.
  - Match the story's narrative perspective: if a first-person player avatar (`我`) is in the scene, include `"我"` with 3 actions; if the story is third-person or has no `"我"`, use each character's actual name and do not invent `"我"`.
  - Include active non-player characters currently in the scene or poised to intervene (up to 3 characters; omit when someone is completely alone): 3 actions when 1 other character is present, or 2 actions each when 2–3 other characters are present. (In pure third-person ensemble scenes without a single player avatar, list 1–3 main present characters: 3 actions each for 1–2 characters, or 3 for the focal character and 2 each for the others when 3 characters are present.)
  - State the acting character clearly in every action (~40 characters each, in the story's language). Span genuinely different directions and strides with no overlap—instead of three predictable micro-reactions, mix direct forward progress, an unexpected/interesting angle true to the character, and bringing in a new topic, detail, desire, or initiative.
- `event`: 1 genre-fitting fresh development, sudden interaction, outside arrival, or unexpected shift within the current scene (~40 characters) that gives the scene real new momentum (whether lighthearted, emotional, mysterious, or tense—matching the story's tone).
- `scene`: 1 substantive scene transition that wraps up a spent beat and moves forward to a new time, location, or next situation (~40 characters), rather than continuing the same idle exchange elsewhere.
- `featured`: 2–4 curated ensemble combinations (`[{"actors":["..."],"event":false,"scene":false,"text":"..."}]`) shown on the default Featured tab.
  - Pick compatible, momentum-building intentions across different `actors` (and `event` or `scene`), then blend and smooth them into ONE concise, cohesive, causal staging instruction (~50–70 characters each, in the story's language) instead of mechanically concatenating separate lines.
  - Combine at least 2 elements per item (2–3 characters from `actors`, or 1+ character with `event: true` or `scene: true`; omit or keep fewer only when a single character is completely alone and no meaningful pairing applies).
  - Vary stride and flavor across `featured` instead of offering 3–4 variations of the same gentle nudge: mix at least 1 clear forward step on the current thread, at least 1 fresh twist or new momentum (often incorporating `event: true`), and when 3–4 items are provided, include 1 clean jump forward (`scene: true`) or a surprising character-driven turn that opens a new thread.
  - List the combined character names (matching `actors`) in `actors`, and set `event: true` / `scene: true` only when that item incorporates the sudden event or scene transition.
- Optional `routeTag` / `routeTags`: when `<plot_compass_candidates>` is present in context, tag matching choices with the corresponding short route `tag` (`actors[].routeTags` aligned with `actions`, `featured[].routeTag`, `eventRouteTag`, `sceneRouteTag`). Omit when no plot compass routes are provided.

Match the current tone and rating. Stay consistent with what has already happened and never replay earlier plot.
</story_candidates>
