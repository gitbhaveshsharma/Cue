const test = require('node:test');
const assert = require('node:assert/strict');
const { ChatService } = require('../dist/main/services/chatService.js');
const { EventBus } = require('../dist/main/services/eventBus.js');
const { defaultSettings } = require('../dist/shared/settings.js');

const line = (id, text) => ({ id, text, speaker: 'them', at: new Date().toISOString() });
async function idle(chat) {
  for (let i = 0; i < 200 && chat.processing; i++) await new Promise(setImmediate);
  assert.equal(chat.processing, false);
}
function fixture(complete) {
  const bus = new EventBus();
  const events = [];
  for (const name of ['chat:reuse', 'chat:message', 'voice:notice']) bus.on(name, (value) => events.push({ name, value }));
  const settings = { ...defaultSettings().chat, apiKeyName: '', maxAttempts: 1 };
  return { chat: new ChatService(settings, { get: async () => null }, bus, { complete }), events };
}

test('reuses answers and sends only new transcript lines', async () => {
  const calls = [];
  const { chat, events } = fixture(async (turns) => { calls.push(structuredClone(turns)); return 'Answer ' + calls.length; });
  const a = line('a', 'First question'), b = line('b', 'Second question'), c = line('c', 'Third question');
  chat.askAboutTranscript([a, b], 'Answer');
  chat.askAboutTranscript([a, b], 'Answer');
  await idle(chat);
  assert.equal(calls.length, 1);
  const firstAnswer = chat.messageSnapshot.find((m) => m.role === 'assistant');
  chat.askAboutTranscript([a, b], 'Answer');
  await idle(chat);
  assert.equal(calls.length, 1);
  assert.ok(events.some((e) => e.name === 'chat:reuse' && e.value === firstAnswer.id));
  chat.askAboutTranscript([b, c], 'Answer');
  await idle(chat);
  assert.equal(calls.length, 2);
  const request = calls[1].at(-1).content;
  assert.ok(request.includes('Third question'));
  assert.ok(!request.includes('Second question'));
  assert.ok(calls[1].some((t) => t.role === 'assistant' && t.content === 'Answer 1'));
});

test('failed requests can be retried and auto-send is deduplicated', async () => {
  let calls = 0;
  const { chat } = fixture(async () => { if (++calls === 1) throw new Error('offline'); return 'Answer'; });
  const a = line('a', 'Question');
  chat.sendTranscript(a, 'Meeting:');
  await idle(chat);
  chat.sendTranscript(a, 'Meeting:');
  await idle(chat);
  chat.sendTranscript(a, 'Meeting:');
  await idle(chat);
  assert.equal(calls, 2);
});
