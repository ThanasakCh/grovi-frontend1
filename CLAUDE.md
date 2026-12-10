# Grovi frontend — rules for anyone working in this repo (people and AI assistants)

## Keep the feature docs current (required)
- `docs/FEATURES.md` lists every feature of the canal/projects system (Thai): what it is, where it is in the UI, which role sees it. `docs/HANDOVER.md` covers architecture, data, deploy, tests, known issues and pending work.
- **Every change that adds, changes or removes a user-visible feature, a role/permission rule, a page, or a setting must update `docs/FEATURES.md` (and the matching section of `docs/HANDOVER.md` if it is affected) in the same commit/PR**, and add a dated line to the changelog table at the end of `docs/FEATURES.md`.
- Backend changes (repo `grovi-backend`) that change behaviour users see must also be recorded here.
- Scope: the canal/projects system and shared parts (auth, admin, security). The rice crop-health and rice field-survey features are out of scope for these docs.

## Other rules
- Never commit secrets (`.env`, API keys, connection strings, the Google Maps embed key).
- No personal data (names, e-mails, phone numbers, organisations) in layers, tests, screenshots or docs — use QA/dev accounts only.
- Browser tab titles: English, `<Page> · Grovi` (`src/hooks/useDocumentTitle.ts`).
- Permissions are enforced by the backend; the UI only hides controls.
