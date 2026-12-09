# FOR FILING · minimal source guard for account arrival

Lane A continuation of brief 35, following reports 2026-12-09-03 and -04. The account endpoint is now live independently of the AI/upload holder. Phase 1 does not require account uploads or importing the browser's old sources. It does require being able to visit a fresh account-owned Place without turning the browser's anonymous upload inventory into that account's inventory.

## Exact existing call path

In `src/source-catalog.js`:

1. `sourcedRoom(room, lens)` calls `availableSources` during ordinary reading/visiting.
2. `availableSources` calls `refreshUploads(lens)` for any room owned by `personId(lens)`, even a fresh empty home. It also reads the browser-backed `connectedSources` singleton.
3. `refreshUploads` checks `currentUploadHolder()` and calls the anonymous `uploadClient.list()`.
4. `recordUploadInventory` caches the response under `personId(lens)`. With an account Lens, that would be the verified master UID despite the request having used a different, anonymous browser holder.

This is broader than the Build panel. Disabling its Sources button alone does not prevent the read-time inventory request. Moving the profile to server storage or injecting Builder storage does not change this behavior.

Separately, `BuildUI` constructs `SourcesUI` with the singleton anonymous upload client and exposes `open-sources` directly. Lane A must not replace internal objects or intercept those controls.

## Minimum published boundary needed from lane B

Provide a supported account/local context input and unavailable state, with names/shapes chosen by lane B:

- In signed-out local mode, preserve current source behavior.
- In signed-in account mode **without an account source connection**, do not call the anonymous upload client, read that browser's private connected-source records as the account, cache anonymous inventory under the UID, or supply private upload/model bytes through that holder. Return a plainly labeled unavailable account-source state. Authored content and explicitly public/simulated catalog content can retain their ordinary treatment.
- The same guard covers source catalog reads, BuildUI/SourcesUI, model/media resolution, conversation extensions and entry points. It must survive refresh/re-entry and an account close/revocation.
- Lane A needs an explicit supported way to select that mode at bootstrap and clear it at account close, before owned rooms are rendered. Keep account and anonymous caches separate and discard the appropriate in-memory cache on context change.

This **does not ask lane B to build full account uploads now**. A guarded unavailable source state is enough for the fresh-world identity phase. Lane A will consume the published input; it will not edit lane B's modules, monkeypatch global storage/fetch, replace an anonymous holder with a UID, filter around the private source registry, or use a second source implementation.

Acceptance for the guard: with an existing local upload holder and local private sources, enter a fresh account home, open/read its Drive room and inspect Build/Sources. Zero anonymous upload inventory/media requests occur as that account; no old private source appears or enters its records; the source state explains availability. Sign out and local TEST MODE still sees its own untouched source world. The master account link/session continues to be verified solely by `atlas-account`.
