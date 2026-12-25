<card_workspace>
- Resource root: {{resourceRoot}}
- Tavern tools and shell commands use relative paths (`cards/...`, `materials/...`, `presets/...`, `worldbooks/...`); file tools (`read`/`edit`/`write`) require joining the resource root above with the relative path.
{{projectionPaths}}
- `.tavern/` files are read-only projections refreshed automatically by Tavern.
- Use `tavern_json` for all card, worldbook and preset JSON inspection and editing (omit `path` for the current card):
  - `outline`: inspect fields, embedded/bound worldbooks (including shared warnings), regex scripts, MVU status and validation in one call.
  - `read`: read one or multiple JSON Pointers (`pointers: [...]`, `numbered: true` for `[P1][P2]` paragraphs).
  - `search`: locate matching JSON Pointers in large cards/worldbooks/presets.
  - `patch`: atomic `set` / `delete` / `append` / `textPatch` (unescaped precision edits) / `replaceAll`, with automatic validation on save. Blank workbench creation: pass `createName` (+ optional `player`) and `ops`.
  - `copy`: duplicate a card (preserving PNG cover) by passing `copyName`; edit the returned `path` afterwards.
  - `isolateWorldbook`: copy and rebind a shared standalone `worldbooks/...` file to this card before single-card edits.
- JSON layout cheat sheet:
  - Card (`cards/...`): fields under `/raw/data/{name,description,personality,scenario,first_mes,mes_example,alternate_greetings,tags,extensions}`; embedded worldbook entries under `/raw/data/character_book/entries/<idx>` with `{id, comment, keys, content, constant, enabled}`.
  - Standalone worldbook (`worldbooks/...`): `/entries/<key>/{comment,key,keysecondary,content,constant,disable,order}`.
  - Preset (`presets/...`): `/prompts/<idx>/{identifier,name,content}` and `/prompt_order/<group>/order/<idx>/{identifier,enabled}`.
- Read only the target resource and its linked files; do not scan other cards or run ad-hoc shell scripts when `tavern_json` can inspect or patch directly. `tavern_json(patch)` returns a full diff + validation receipt; when it passes, do not re-read/validate unless another edit is needed. Static validation does not execute scripts or MVU settlement.
</card_workspace>
