# Account session and storage boundary · brief 35 phase 1

Status: HTTP handlers and client adapters tested locally; private schema applied. **No deployed account endpoint or enabled sign-in surface yet.** The real Firebase project remains unread because the member app host is blocked. This is an integration contract, not evidence of real account acceptance.

## Identity and session

The sign-in input is a Firebase ID token, carried in the Authorization header to `POST /atlas-account/sign-in` with an empty JSON object. The trusted Firebase project must be pinned in Atlas deployment code after reading the real public configuration. It cannot come from a request, decoded claim, marketing project, email, profile, or browser holder.

The existing verifier checks Google's signature, issuer, exact audience, subject, and token times before checking the owner UID. The database independently checks its one-row allowlist. Successful sign-in issues an independent 256-bit random Atlas bearer, stored only as SHA-256 on the server. The session lasts at most 12 hours; every account operation checks its current expiry, link generation, revocation and allowlist state.

No password enters Atlas. The Firebase ID token is not persisted by the new client adapter. The Atlas bearer is private to the adapter and retained in sessionStorage for that tab, never localStorage, world data, receipts, or diagnostics. A remote error is rendered from a bounded local message dictionary, never raw auth/SQL diagnostics.

`POST /revoke` closes every Atlas session on the account and receipts the action, retaining its world. Reconnection requires Firebase authentication after the revocation boundary. Refreshing an older ID token is not enough. `POST /sign-out` closes only that Atlas session. Neither action changes anything in Second Look.

## Account storage

`GET /world` returns the authenticated account's records and a monotonically increasing revision. `PUT /world` takes that expected revision, a request UUID and a complete snapshot. Concurrent stale writes return `WORLD_CHANGED`; retried identical request UUIDs return the original save receipt. No path accepts an account ID as authority in the URL or body.

The five accepted JSON-string record slots are:

- `living-atlas.profiles.v4`: exactly one account-keyed profile, with Unverified assurance and no TEST MODE overrides or fixture memberships.
- `living-atlas.arrival.v1`: interviews and starter records; starter holders and home roots bind to the account.
- `living-atlas.access.v4`: Lens-related access, grants, crossing receipts, pins, recent Places and kept answers.
- `living-atlas.atlas-records.v1`: the holder's Atlas grant, initiative and proposal receipts.
- `living-atlas.builder.v1`: the existing Builder record format, through its published storage injection point.

The endpoint limits a snapshot to 5 MiB and rejects oversized writes explicitly. It does not change the upload allotment or any AI cap. Binary uploads are not sent through account world storage.

The browser adapter starts from the server response only. No local TEST MODE records are enumerated, copied, claimed, reset or deleted. On network error the unsaved snapshot stays in the tab; retry uses the same request UUID. A conflict freezes further writes until the holder resolves it. It never silently overwrites another device or falls back to local storage.

Runtime integration must wait for a successful account load before constructing stores. Inject `() => session.storage` into lane A stores and Builder's existing constructor. `AccountProfiles` supplies an account-keyed Named proposal, confirms the name through `/name`, and creates the usual starter through the existing data path. It cannot select fixture profiles, enable simulated access, create a second profile, or upgrade assurance.

The runtime must visibly surface saved/pending/error/conflict/closed status, stop account interaction on `onClosed`, and check on visibility return and periodically while active. A remote update requests a reload; it never mutates the mounted world behind the holder. These runtime and arrival/profile UI connections remain to be built after the real sign-in flow is inspected. The adapters are not mounted by this landing.

## FOR FILING · lane B source seam

`atlas-ai-anonymous-holder` is an AI/upload quota handle, never account identity. It is not an accepted account record slot. No anonymous holder can mint an account session or authorize any account read/write.

Lane B's `source-session.js`, Connected Sources persistence, SourcesUI and upload/model gateway integration need a supported signed-in context before those private sources are shown or operated in an account world. Required behavior:

1. Accept account authorization separately from the existing anonymous holder path, and resolve its authority server-side. Do not compare or convert a browser holder into a Firebase UID.
2. Provide account-scoped source records and upload/model references, or an explicit unavailable state. Never inherit this browser's local source catalog into a fresh signed-in world.
3. Expose a public constructor/contract input for the signed-in context and its availability. BuildUI currently creates SourcesUI internally with the anonymous `uploadClient`; lane A cannot safely replace that path by injecting Builder's record storage alone.
4. Revocation must close account-authorized source operations too. Do not put an Atlas bearer or Firebase token into Builder/world records or source descriptors.

Lane A does not edit these modules or introduce a parallel source implementation. The account endpoint is independent and needs no source/AI session to operate. Until this seam exists, account-integrated Build/Sources must have an explicit unavailable state at a supported boundary; they must not silently use the local anonymous upload connection. No Second Look work is requested.
