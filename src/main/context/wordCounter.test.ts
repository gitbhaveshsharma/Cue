import { test } from 'node:test';
import assert from 'node:assert';
import { countWords, normalizeWhitespace, validateContextText } from './wordCounter';

test('countWords: empty text returns 0', () => {
  assert.strictEqual(countWords(''), 0);
  assert.strictEqual(countWords('   '), 0);
  assert.strictEqual(countWords('\n\t'), 0);
});

test('countWords: single word', () => {
  assert.strictEqual(countWords('hello'), 1);
  assert.strictEqual(countWords('  hello  '), 1);
});

test('countWords: multiple words', () => {
  assert.strictEqual(countWords('hello world'), 2);
  assert.strictEqual(countWords('the quick brown fox'), 4);
});

test('countWords: punctuation attached to words', () => {
  assert.strictEqual(countWords('hello, world!'), 2);
  assert.strictEqual(countWords('"quoted"'), 1);
  assert.strictEqual(countWords("it's"), 1);
});

test('countWords: hyphenated words count as one', () => {
  assert.strictEqual(countWords('real-time'), 1);
  assert.strictEqual(countWords('Node.js'), 1);
  assert.strictEqual(countWords('up-to-date'), 1);
  assert.strictEqual(countWords('PostgreSQL/MongoDB'), 1);
});

test('countWords: URLs count as one word', () => {
  assert.strictEqual(countWords('https://example.com'), 1);
  assert.strictEqual(countWords('visit https://example.com now'), 3);
});

test('countWords: standalone punctuation not counted', () => {
  assert.strictEqual(countWords('... --- !!!'), 0);
  assert.strictEqual(countWords('hello ... world'), 2);
});

test('countWords: numbers count as words', () => {
  assert.strictEqual(countWords('123'), 1);
  assert.strictEqual(countWords('answer in 50 words'), 4);
});

test('countWords: 19, 20, 100, 101 word boundaries', () => {
  const words19 = Array(19).fill('word').join(' ');
  const words20 = Array(20).fill('word').join(' ');
  const words100 = Array(100).fill('word').join(' ');
  const words101 = Array(101).fill('word').join(' ');
  
  assert.strictEqual(countWords(words19), 19);
  assert.strictEqual(countWords(words20), 20);
  assert.strictEqual(countWords(words100), 100);
  assert.strictEqual(countWords(words101), 101);
});

test('normalizeWhitespace: trims and collapses spaces', () => {
  assert.strictEqual(normalizeWhitespace('  hello  world  '), 'hello world');
  assert.strictEqual(normalizeWhitespace('hello\n\nworld'), 'hello world');
  assert.strictEqual(normalizeWhitespace('hello\t\tworld'), 'hello world');
});

test('normalizeWhitespace: removes control characters', () => {
  const withControl = 'hello\x00\x01world\x1F';
  assert.strictEqual(normalizeWhitespace(withControl), 'helloworld');
});

test('validateContextText: empty text is valid', () => {
  assert.strictEqual(validateContextText('', 20, 100, 800), null);
  assert.strictEqual(validateContextText('   ', 20, 100, 800), null);
});

test('validateContextText: text within limits is valid', () => {
  const text = Array(50).fill('word').join(' ');
  assert.strictEqual(validateContextText(text, 20, 100, 800), null);
});

test('validateContextText: text with 19 words rejected', () => {
  const text = Array(19).fill('word').join(' ');
  const error = validateContextText(text, 20, 100, 800);
  assert.ok(error);
  assert.match(error, /19 words/);
  assert.match(error, /at least 1 more/);
});

test('validateContextText: text with 20 words accepted', () => {
  const text = Array(20).fill('word').join(' ');
  assert.strictEqual(validateContextText(text, 20, 100, 800), null);
});

test('validateContextText: text with 100 words accepted', () => {
  const text = Array(100).fill('word').join(' ');
  assert.strictEqual(validateContextText(text, 20, 100, 800), null);
});

test('validateContextText: text with 101 words rejected', () => {
  const text = Array(101).fill('word').join(' ');
  const error = validateContextText(text, 20, 100, 800);
  assert.ok(error);
  assert.match(error, /101 words/);
  assert.match(error, /Remove at least 1/);
});

test('validateContextText: text exceeding maxChars rejected', () => {
  const text = 'a'.repeat(801);
  const error = validateContextText(text, 20, 100, 800);
  assert.ok(error);
  assert.match(error, /801 characters/);
  assert.match(error, /Maximum is 800/);
});

test('validateContextText: specific error messages', () => {
  const text14 = Array(14).fill('word').join(' ');
  const error14 = validateContextText(text14, 20, 100, 800);
  assert.strictEqual(error14, 'Context is 14 words. Add at least 6 more.');
  
  const text110 = Array(110).fill('word').join(' ');
  const error110 = validateContextText(text110, 20, 100, 800);
  assert.strictEqual(error110, 'Context is 110 words. Remove at least 10.');
});
