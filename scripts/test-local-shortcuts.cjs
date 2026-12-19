const test = require('node:test');
const assert = require('node:assert/strict');
const { parseLocalShortcut, matchesLocalShortcut } = require('../dist/main/services/localShortcuts.js');

test('matches only the configured modifiers and key', () => {
  const binding = parseLocalShortcut('Control+Shift+F8');
  const input = { key: 'F8', control: true, shift: true, alt: false, meta: false };
  assert.ok(binding);
  assert.equal(matchesLocalShortcut(binding, input), true);
  assert.equal(matchesLocalShortcut(binding, { ...input, alt: true }), false);
  assert.equal(matchesLocalShortcut(binding, { ...input, meta: true }), false);
  assert.equal(matchesLocalShortcut(binding, { ...input, key: 'F9' }), false);
});

test('rejects unsupported or unmodified shortcuts', () => {
  for (const value of ['', 'F8', 'Meta+Shift+F8', 'Control+Control+Shift+F8']) {
    assert.equal(parseLocalShortcut(value), null);
  }
});
