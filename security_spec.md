# StudySpace Security Specification

## 1. Data Invariants
1. Every document under `/users/{userId}/...` is strictly scoped to `request.auth.uid == userId`. No cross-user read, list, or write is ever permitted.
2. PII (`email`) is stored exclusively in `/users/{userId}` and is never replicated to `/groups/{groupId}/members/{memberId}`.
3. All write operations require an authenticated, email-verified user (`request.auth != null && request.auth.token.email_verified == true`).
4. Every document ID on single-document operations (`get`, `create`, `update`, `delete`) must satisfy `isValidId(id)` (`^[a-zA-Z0-9_\-]+$`, `<= 128` chars).
5. All `createdAt` (on create) and `updatedAt` (on create and update) timestamps must equal `request.time`. `createdAt`, `ownerId`, `userId`, `groupId`, and `createdBy` are immutable after creation.
6. Classroom membership (`/groups/{groupId}/members/{uid}`) is the single source of truth for reading or mutating any classroom resource. Revoking membership immediately revokes access to the group, its tasks, and its comments.
7. Creating a classroom must atomically create `/groups/{groupId}` (`memberCount == 1`, `ownerId == uid`), `/groups/{groupId}/members/{uid}` (`role == 'owner'`), `/groupInvites/{inviteCode}`, and `/users/{uid}/memberships/{groupId}`.
8. Joining a classroom via invite code only allows creating a self-membership with `role == 'member'` while `memberCount < 50`, paired atomically with incrementing `memberCount` by exactly `1`.
9. Global collection listing of `/users`, `/groups`, and `/groupInvites` is permanently denied (`allow list: if false`).
10. Shared task updates are tiered: owner/admin/creator may modify assignment fields; assignees may modify only `status` and `updatedAt`.
11. All string fields enforce `.size()` upper bounds, all arrays enforce `.size()` upper bounds plus element-type checks on index 0 when non-empty, and all keys are allowlisted via `hasAll` / `hasOnly` / `affectedKeys().hasOnly()`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Cross-user profile read**: `userB` requests `GET /users/userA`. Expected: `PERMISSION_DENIED`.
2. **Shadow field on task create**: `userA` creates `/users/userA/tasks/t1` with extra field `isAdmin: true`. Expected: `PERMISSION_DENIED`.
3. **Identity spoofing on task create**: `userA` creates `/users/userA/tasks/t1` with `ownerId: "userB"`. Expected: `PERMISSION_DENIED`.
4. **Backdated timestamp**: `userA` creates a note with `createdAt: Timestamp(2020-01-01)`. Expected: `PERMISSION_DENIED`.
5. **Self-assigned admin role on group join**: `userB` joins `group1` by creating `/groups/group1/members/userB` with `role: "admin"`. Expected: `PERMISSION_DENIED`.
6. **Non-member reading private classroom tasks**: `userC` lists `/groups/group1/tasks`. Expected: `PERMISSION_DENIED`.
7. **Global invite code enumeration**: `userA` lists `/groupInvites`. Expected: `PERMISSION_DENIED`.
8. **Global group enumeration**: `userA` lists `/groups`. Expected: `PERMISSION_DENIED`.
9. **ID poisoning**: `userA` creates `/users/userA/tasks/` + 200-char ID. Expected: `PERMISSION_DENIED`.
10. **Assignee escalating task edit**: Assigned `member` `userB` updates `title` and `dueDate` of a shared task created by `userA`. Expected: `PERMISSION_DENIED`.
11. **Comment impersonation**: `userB` creates a comment in `group1` with `authorId: "userA"`. Expected: `PERMISSION_DENIED`.
12. **Unverified email write / Value poisoning**: Unverified token writes to `/users/userA/subjects/s1`, or `userA` sets `estimatedMinutes: "not-a-number"`. Expected: `PERMISSION_DENIED`.
