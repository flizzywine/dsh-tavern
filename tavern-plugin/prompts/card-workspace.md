<card_workspace>
- Resource root: {{resourceRoot}}
- Tavern tools and shell commands use relative paths (`cards/...`, `materials/...`, `presets/...`, `worldbooks/...`); file tools (`read`/`edit`/`write`) require joining the resource root above with the relative path.
{{projectionPaths}}
- `.tavern/` files are read-only projections refreshed automatically by Tavern.
- `tavern_update_card`, `tavern_lorebook` and `tavern_preset` validate on save. If you edit a card, preset or lorebook JSON directly (card fields live under `raw.data`), call `tavern_validate_card` on that path and fix any errors your change introduced. Static validation does not execute scripts or MVU settlement.
- Before editing a worldbook, check whether the card uses an embedded `cards/...` book or a standalone `worldbooks/...` book; standalone books may be shared by other cards, so confirm or isolate a copy before modifying them for a single card.
- Read only the target resource and its linked files; do not scan the whole library or host install unless asked.
</card_workspace>
