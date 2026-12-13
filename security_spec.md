# XAU-INST-FLOW Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Strict Ownership**: Every document in `strategySettings/{userId}`, `journalEntries/{entryId}`, and `alertState/{userId}` MUST contain `ownerId == request.auth.uid` and only be readable/writable by its verified owner (or verified admin).
2. **Email Verification**: All mutations require `request.auth != null && request.auth.token.email_verified == true`.
3. **Zero Shadow Fields**: Document `create` enforces exact required + allowed keys via `hasAll` and `hasOnly`. Document `update` enforces strict `affectedKeys().hasOnly(...)` action allowlists plus `isValid[Entity](incoming())`.
4. **Immutable Audit Fields**: `ownerId` and `createdAt` can never change on update. `createdAt == request.time` on create; `updatedAt == request.time` on create and update.
5. **Bounded Types & IDs**: Every document ID path variable is guarded by `isValidId(id)` (`^[a-zA-Z0-9_-]{1,128}$`), and every string field has an explicit `.size()` upper bound matching `firebase-blueprint.json`.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated Read**: `GET /strategySettings/userA` with `auth = null`.
2. **Cross-User Read**: `GET /strategySettings/userA` authenticated as `userB`.
3. **Blanket Unscoped List**: `LIST /journalEntries` without `where('ownerId', '==', uid)` or reading another user's entry.
4. **Identity Spoofing on Create**: `CREATE /journalEntries/entry1` as `userB` with `{ ownerId: "userA", ... }`.
5. **Unverified Email Write**: `CREATE /journalEntries/entry1` with `email_verified: false`.
6. **Shadow Field Injection**: `CREATE /strategySettings/userA` including ghost field `{ isAdmin: true }`.
7. **ID Poisoning**: `CREATE /journalEntries/invalid$id!!..` or 200-char ID.
8. **String Overflow (Denial of Wallet)**: `CREATE /journalEntries/e2` with `note` of length 2,500 (> 1,500 max).
9. **Immutable Field Mutation**: `UPDATE /journalEntries/e1` changing `ownerId` or `createdAt`.
10. **Client-Spoofed Timestamp**: `CREATE /journalEntries/e3` with `createdAt` set to past client timestamp instead of `request.time`.
11. **Value Poisoning on Allowed Update Key**: `UPDATE /strategySettings/userA` setting `preset: "hacked_mode"` or `spreadTier: 99`.
12. **Admin Email Spoof without Verification**: Request with `email: "ajaysarode2121@gmail.com"` and `email_verified: false`.
