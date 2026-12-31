# Safe property addressing and inspection

AE `matchName` identifies a type, not an instance. In a group, two masks can both have `ADBE Mask Atom`; repeated effects and shape groups are similar. A name lookup must not silently select the first occurrence.

## Read, then reuse the path

1. Use `property.get` with `compId`, the stable `layer: { id: ... }`, `propertyPath: ["ADBE Mask Parade"]`, and `tree: { maxDepth: 3, maxNodes: 200 }`.
2. Find the intended leaf by its displayed name and returned `pathSegments`. Use the entire `guardedPath` returned by that leaf for `property.get`, `property.set`, `property.keyframes`, or `property.expression`. For example, `[{index:1,matchName:"ADBE Mask Parade",name:"Masks"},{index:2,matchName:"ADBE Mask Atom",name:"Mask 2"},{index:4,matchName:"ADBE Mask Opacity",name:"Mask Opacity"}]` is illustrative only; use live returned indices and names, not these sample indices.
3. A guarded segment checks its current position and identity before mutation. If a group is renamed or reordered, `PROPERTY_PATH_CHANGED` rejects the operation; read again. Siblings with the same name **and** matchName cannot be distinguished across reorder by AE's scripting metadata alone. Re-read after structural changes; the caller still needs project/session and resource-level coordination.

`indexPath` is a directly reusable shorter path; numerical segments are 1-based. Some named AE groups are only reachable by a matchName, so a path may contain numbers and strings rather than only numbers. `matchNamePath`, `pathSegments`, and `guardedPath` preserve the additional identity context. A legacy string/array with a unique matchName, display name, or alias remains supported. A duplicate path now returns `PROPERTY_PATH_AMBIGUOUS`, with at most 50 candidate prefixes (`indexPath`/`guardedPath`) and the full candidate count. This applies to reads and writes. Append the original remaining path after resolving the ambiguous prefix. `PROPERTY_PATH_UNVERIFIED` indicates an indexed group could not be completely inspected; re-read its tree or use an explicit index, rather than guessing.

## Bounded tree and dimensions

`tree: true` is equivalent to `{ maxDepth: 5, maxNodes: 200, includeValues: false }`. Limits are 1–8 descendant levels and 1–1000 nodes (including the root). Returns tree node type, child count or key count, expression support, and target path. Read only safe scalar/small vector values with `includeValues: true`; expensive or complex shapes/text/plugin values are omitted. A targeted legacy `property.get` returns full value, keyframes, optional temporal ease, and expression error. `truncated` and `unreadableProperties` warn when discovery was incomplete. AE groups absent from indexed enumeration still need a targeted name path (e.g. `ADBE Layer Styles`). The tree does not attempt to evaluate expressions on every child.

`expressionValueDimensions` distinguishes the expected expression `value` length from `scriptingValueDimensions` (DOM read length). For example, a 2D layer's transform can report a padded 3-element scripting value, while its expression must return a 2-element vector. Existing `value` payload is not modified. Unknown/complex values have null dimension rather than a guess.

`project.fingerprint` keys/expressions retain the existing `path` and include unique `indexPath`; use `include: { propertySelectors: true, keys: true, expressions: true }` to include guarded paths. Fingerprints are read-only and bounded; they are not a lock or native stable property ID.
