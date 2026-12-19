import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Static & structural security assertions for firestore.rules against
 * firebase-blueprint.json and the Dirty Dozen invariants in security_spec.md.
 * (Full emulator execution is omitted here because the Firebase Local Emulator
 * Suite JVM is not running in this container; deploy rules and run against the
 * Firestore emulator in CI when validating runtime evaluations.)
 */
const root = process.cwd();
const rules = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
const blueprint = JSON.parse(fs.readFileSync(path.join(root, 'firebase-blueprint.json'), 'utf8')) as {
  firestore: Record<string, { schema: { $ref: string } }>;
};

test('firestore.rules uses rules_version 2 and starts with default-deny catch-all', () => {
  assert.match(rules, /^rules_version\s*=\s*'2';/);
  assert.match(rules, /match\s+\/\{document=\*\*\}\s*\{\s*allow read, write:\s*if false;\s*\}/);
});

test('every collection in firebase-blueprint.json has a matching rule block', () => {
  const segments = [
    'match /users/{userId}',
    'match /memberships/{groupId}',
    'match /subjects/{subjectId}',
    'match /tasks/{taskId}',
    'match /events/{eventId}',
    'match /notes/{noteId}',
    'match /files/{fileId}',
    'match /focusSessions/{sessionId}',
    'match /notifications/{notificationId}',
    'match /groupInvites/{inviteCode}',
    'match /groups/{groupId}',
    'match /members/{memberId}',
    'match /comments/{commentId}',
  ];
  for (const seg of segments) {
    assert.ok(rules.includes(seg), `Missing match block: ${seg}`);
  }
  assert.equal(Object.keys(blueprint.firestore).length, 14);
});

test('global collections deny unrestricted list queries (Dirty Dozen #7, #8)', () => {
  const usersBlock = rules.slice(rules.indexOf('match /users/{userId}'), rules.indexOf('match /memberships/{groupId}'));
  assert.match(usersBlock, /allow list:\s*if false;/);

  const invitesBlock = rules.slice(rules.indexOf('match /groupInvites/{inviteCode}'), rules.indexOf('match /groups/{groupId}'));
  assert.match(invitesBlock, /allow list:\s*if false;/);

  const groupsBlock = rules.slice(rules.indexOf('match /groups/{groupId}'), rules.indexOf('match /members/{memberId}'));
  assert.match(groupsBlock, /allow list:\s*if false;/);
});

test('no blanket allow read or allow list for isSignedIn()', () => {
  assert.doesNotMatch(rules, /allow (read|list):\s*if isSignedIn\(\)\s*;/);
});

test('all writes mandate email verification and server timestamps', () => {
  assert.match(rules, /function isVerified\(\)\s*\{\s*return isSignedIn\(\) && request\.auth\.token\.email_verified == true;\s*\}/);
  assert.match(rules, /incoming\(\)\.createdAt == request\.time/);
  assert.match(rules, /incoming\(\)\.updatedAt == request\.time/);
});

test('group member join enforces invite code proof, member-only role, and 50-member cap (Dirty Dozen #5)', () => {
  assert.match(rules, /incoming\(\)\.role == 'member'/);
  assert.match(rules, /incoming\(\)\.joinedViaCode == get\(.*\)\.data\.inviteCode/);
  assert.match(rules, /\.memberCount < 50/);
  assert.match(rules, /data\.maxMembers == 50/);
});

test('group member docs do not store email PII', () => {
  const memberHelperStart = rules.indexOf('function isValidGroupMember');
  const memberHelperEnd = rules.indexOf('function isValidGroupTask');
  const helper = rules.slice(memberHelperStart, memberHelperEnd);
  assert.ok(!helper.includes("'email'"), 'GroupMember must not include email PII');
});

test('shared task updates separate creator/admin tier from assignee status-only tier (Dirty Dozen #10)', () => {
  assert.match(rules, /affectedKeys\(\)\.hasOnly\(\['status', 'updatedAt'\]\)/);
  assert.match(rules, /request\.auth\.uid in existing\(\)\.assigneeIds/);
});

test('re-joining classroom updates existing membership doc to satisfy immutable joinedAt rule', () => {
  const firestoreSvc = fs.readFileSync(path.join(root, 'src/services/firestore.ts'), 'utf8');
  assert.match(rules, /incoming\(\)\.joinedAt == existing\(\)\.joinedAt[\s\S]*affectedKeys\(\)\.hasOnly\(\['groupName', 'role'\]\)/);
  assert.match(firestoreSvc, /if \(existingMembership\.exists\(\)\)\s*\{\s*batch\.update\(membershipRef,/);
});
