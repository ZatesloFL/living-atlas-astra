# Model-backed Place: registration need and lane A geometry contract

Status: proposed integration contract, accompanying report 2026-12-09-02. The geometry code is implemented; the visiting integration and publication are not. This document does not create a second catalog or change the kit contract.

## Existing boundary

The coordination ruling on file 24 assigns shared projection registration to lane B. At `5b7f7b5`, `registerProjection` accepts an initial root and its children, then refuses a changed replay of that root. It cannot attach a child to an existing home. `prepareBuilderStructures` can revise structural children, but tags every child with `builderStructure` and replaces the parent's complete set. The publisher supplies that set from `interior-shell` pieces only. A model child inserted into that set by lane A would be retired on the next normal parent publication. The registrar and publisher must agree on the new kind first.

Needed from lane B, through Silver:

1. A shared registration/publication entry point for a confirmed model-backed child of an existing Place. It must preserve sibling kit halls and independently authored children, and preserve the model child's Place and Path identities through parent revisions and recovery. A generic separately owned child set or an extension of structural publication is sufficient; lane B chooses the entry point. Lane A will supply its Place/Path data and consume the result.
2. A published reference from the original model placement to the child Place, with its original source pointer, snapshot hash, material settings and **published** position/yaw/uniform scale available as data. The parent must not continue publishing the same visual as a second selectable Thing. Old Thing links should resolve to the Place, as in structural hall recovery. Uploaded source data remains in its original source store; no copied upload or fabricated source permission.
3. Brief 38's add-time Thing/Place choice belongs to the existing Build/Connected Sources conversation. Pass an explicit, receipted owner choice through the shared publication path. Unanswered stays Thing. Existing placements change kind only on the owner's words. Geometry only suggests. Lane A owns the measured interior, normal Path crossing, presence, Lens, movement and live Map/Discovery consumption after registration.

## Geometry data lane A can supply

`modelTriangles(root)` reads an already authorized, static rendered model in its own coordinates, including node transforms. It neither reads upload bytes nor changes the scene. `measureModelPlaceAsync(surface, {signal})` measures in a cancellable worker. Its JSON result is a **suggestion**, not an owner declaration, a standing reading, a grant, or a receipt.

The result carries `schemaVersion`, `method`, `tolerance`, bounds, triangle count, floor, enclosing wall planes, interior extent and candidate openings. A unique suitable opening supplies `doorway` with:

```js
{
  center: [x, floorY, z],
  outward: [nx, 0, nz],
  width, height, top, wallThickness
}
```

The owner's supplied Library file measures:

- SHA-256 `067956b10e82dda50678a3ef28dab24303117cb615acaccc1f34a90616b4b8d2`.
- Door centre `[0, 0.17, 3.50]` metres, outward `[0, 0, 1]`, clear width **1.30 m**, clear height **2.48 m**, wall thickness **0.25 m**.
- Finished floor **0.17 m** above the export origin. The underside is at zero. The structural base top is at 0.15 m; the nominal 2.50 m opening is measured from that base. Flooring leaves 2.48 m clear.
- Inner wall planes X **−4.375 / +4.375 m**, Z **−3.375 / +3.375 m**. The 9.95 × 8.48 m overall bounds include roof and exterior details. `interior.max[1]` is an outer vertical bound, **not a flat ceiling**: the triangle collision surface supplies the actual roof, beams and fittings.

The recorded binding must pair the owner decision, source snapshot hash, piece ID and measured geometry. The model's filename is not a lookup key or a kind declaration. No automatic special case for “Library”.

## Pose and replacement policy

Chosen integration policy: follow the **published** placement's position, yaw and positive uniform scale; keep Place/Path identity and receipts. `modelPlacePoint` and `modelDoorAtPose` provide the transforms. Movement operates in model coordinates with the visitor body's dimensions divided by scale. Draft edits do not move the live door. A scale that leaves insufficient body clearance refuses entry in plain words; it never shrinks the visitor to fit.

A changed source hash invalidates the geometry binding. Re-measure before a new placement revision becomes enterable. If measurement becomes ambiguous, ask for the missing floor, enclosure or entrance choice at setup; do not copy old dimensions onto a new model. Demotion/removal must preserve the usual data and child-Place protections.

## Visiting integration remaining in lane A

Once the shared entry point is settled, lane A will extend its interior validator for this measured kind, render the referenced model once, and connect `ModelPlaceCollision` to ordinary walking, flight, landing and safe arrivals. Authorization and Lens checks precede any model draw/read. Loading or failed geometry cannot permit wall passage or unreceipted entry. Existing public/owner/source rights remain authoritative.

`modelDoorIntent` reports only a body passing the opening plane at adequate clearance. It makes **no** crossing decision and changes **no** presence. The runtime must stop the physical step, run the ordinary Path/Lens/terms machinery, and commit its normal crossing receipt before switching to the child. Exit uses that same Path in reverse. Flight, zoom, arbitrary teleports and falling through the roof must never produce entry.

The current isolated harness tests the supplied mesh and these geometry primitives. It is deliberately labelled as an inspection, not an Atlas crossing. Actual Map/Discovery, owner grants, receipts, interior presence, source failure, Lens withholding and Pixel movement acceptance remain for the integrated landing.
