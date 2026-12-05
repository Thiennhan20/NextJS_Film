import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_VERSION_MESSAGE,
  formatCommitMessageForUsers,
  formatShortVersionHash,
  resolveBuildCommitHash,
} from '../src/lib/versionUtils.ts';

test('formatCommitMessageForUsers strips conventional commit and chained prefixes', () => {
  assert.equal(
    formatCommitMessageForUsers('feat(bilingual): add dual subtitle sync'),
    'Add dual subtitle sync'
  );
  assert.equal(
    formatCommitMessageForUsers('fix(watch)!: prevent mobile overlay overflow'),
    'Prevent mobile overlay overflow'
  );
  assert.equal(
    formatCommitMessageForUsers('docs & fix: update README and remove hash prefix'),
    'Update README and remove hash prefix'
  );
  assert.equal(
    formatCommitMessageForUsers('Cập nhật phụ đề song ngữ cho Safari iOS\n\nChi tiết kỹ thuật'),
    'Cập nhật phụ đề song ngữ cho Safari iOS'
  );
});

test('formatCommitMessageForUsers falls back on empty or merge commits and truncates long lines', () => {
  assert.equal(formatCommitMessageForUsers(''), DEFAULT_VERSION_MESSAGE);
  assert.equal(formatCommitMessageForUsers('   \n  '), DEFAULT_VERSION_MESSAGE);
  assert.equal(
    formatCommitMessageForUsers("Merge branch 'main' of github.com:org/repo"),
    DEFAULT_VERSION_MESSAGE
  );
  assert.equal(formatCommitMessageForUsers('fix(ui):   '), DEFAULT_VERSION_MESSAGE);

  const longInput = `feat(player): ${'a'.repeat(200)}`;
  const formatted = formatCommitMessageForUsers(longInput);
  assert.equal(formatted.length, 180);
  assert.ok(formatted.endsWith('...'));
});

test('resolveBuildCommitHash prioritizes non-dev build env hashes', () => {
  assert.equal(
    resolveBuildCommitHash({
      NEXT_PUBLIC_APP_VERSION_HASH: 'bfae9c9123456',
      NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA: '0000000',
    }),
    'bfae9c9123456'
  );
  assert.equal(
    resolveBuildCommitHash({
      NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA: 'abc1234',
    }),
    'abc1234'
  );
  assert.equal(resolveBuildCommitHash({}), 'dev');
});

test('formatShortVersionHash formats 7-char hash or dev fallback', () => {
  assert.equal(formatShortVersionHash('bfae9c9123456789'), 'bfae9c9');
  assert.equal(formatShortVersionHash('dev'), 'dev');
  assert.equal(formatShortVersionHash(''), 'dev');
});

