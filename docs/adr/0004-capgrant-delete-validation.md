# ADR 0004 — Allow authors to delete (revoke) their own capability grants

- **Status:** Accepted. **DNA-hash-impacting** (integrity zome change).
- **Milestone:** 1

## Context
Revoking a zome-call capability (`revokeZomeCallCapability`) commits a `Delete` of the
CapGrant system entry, and that `Delete` is validated by this DNA's `validate` callback.
The scaffold's placeholder validation returned `Invalid("There are no entry types in this
integrity zome")` for **every** delete, so session signing grants could never be revoked
(observed: `InvalidCommit … Validation failed while committing`). That contradicts the owner
requirement to revoke temporary authorisations.

## Decision
`validate_delete` (integrity zome) is applied to both `FlatOp::Delete` and
`OpRecord::DeleteEntry`:

- `must_get_action(deletes_address)` — public action metadata only;
- valid only if the deleted action's author equals the deleting author **and** its entry
  type is `EntryType::CapGrant`;
- every other delete stays invalid.

The rule never reads private entry content, so any validator can evaluate it
deterministically (it can return `UnresolvedDependencies` until the action is available).

## Tests
- Sweettest `author_can_revoke_own_scoped_capability_grant` (grant then revoke through the
  conductor).
- Smoke test: after revocation, a call fails with
  `not authorized with reason BadCapGrant`.

## Consequences
Milestone 3 replaces the placeholder validation with real entry/link rules. This rule must
be carried over and re-tested.
