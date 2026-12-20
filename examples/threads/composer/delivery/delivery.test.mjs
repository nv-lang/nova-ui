// Executable characteristic of the native composer → delivery card boundary of Canopus at the pinned commit.
// CANOPUS=<checkout containing the commit> node --test examples/threads/composer/delivery/delivery.test.mjs
// No CANOPUS → explicit skip. A checkout without the commit → failure. See README.md.
import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';
import { SHA, build, createScratch, removeScratch, fakeStorage, sleep, STORAGE_KEY, MUTATIONS } from './helper.mjs';

const canopus = process.env.CANOPUS;
// Only this file needs the variable; nothing else is skipped.
const options = { skip: canopus ? false : 'CANOPUS is not set: the pinned Canopus checkout is required' };

const KEY = STORAGE_KEY;
// One contract message per expected scenario: the mutant must fail exactly there, by behaviour.
const EXPECTED = {
  storage_refusal_true: {
    storage_refusal: 'host editor must keep the text when storage refuses the local copy',
    storage_missing: 'without storage the message is not sent',
  },
  no_removal_guard: {
    card_removed_during_upload: 'a removed card sends nothing after the upload resolves',
  },
};
const A = { name: 'a.png', type: 'image/png', size: 3, bytes: Uint8Array.from([1, 2, 3]) };
const B = { name: 'b.png', type: 'image/png', size: 2, bytes: Uint8Array.from([9, 9]) };
const settle = async (times = 6) => { for (let i = 0; i < times; i += 1) await sleep(); };
const stored = storage => JSON.parse(storage.raw() ?? '[]');
const imageList = env => env.addImages([], [A, B]).list;
const deferred = () => { let release; const promise = new Promise(resolve => { release = resolve; }); return { promise, release }; };
const send = async (env, text = 'hello', images = [], trace = env.TRACE) => { const result = env.sendMessage(trace, text, images); await settle(); return result; };
const one = (env, storage) => { const items = env.delivery.items(env.TRACE); assert.equal(items.length, 1); assert.equal(stored(storage).length, 1); return items[0]; };
/** The host clears the editor only for a truthy result (view.js, onSend caller). */
const hostSend = async (env, text, images = []) => { const editor = { text }; if (await send(env, text, images)) editor.text = ''; return editor.text; };
const REFUSAL = 'delivery.storage';
const without = (list, value) => list.filter(item => item !== value);

/** Mirrors app.js onRetry (beginRetry with a new identity, then retryMessage); onRetry itself is not extracted. */
function nativeRetry(env, id) {
  const item = env.delivery.beginRetry(id, 'not_sent', { id: env.newId(), clientTurn: env.newId() }, env.latestUserTurn(env.TRACE));
  if (!item) return null;
  env.retryMessage(item);
  return item;
}

const SCENARIOS = {
  // 1. Storage refuses the local copy: nothing is sent, nothing is stored, the host keeps the text.
  async storage_refusal({ load }) {
    const storage = fakeStorage(); storage.refuseWrites();
    const env = await load(storage);
    env.armTransport('connected'); env.armPost(async () => ({ n: 1 }));
    const text = await hostSend(env, 'keep me', imageList(env));
    assert.equal(text, 'keep me', 'host editor must keep the text when storage refuses the local copy');
    assert.deepEqual(env.sent, [], 'nothing may reach the transport');
    assert.deepEqual(env.steps.filter(s => s.startsWith('post:')), [], 'no upload may start');
    assert.equal(storage.raw(), undefined, 'storage stays untouched');
    assert.deepEqual(storage.calls, [`get:${KEY}`, 'set:refused'], 'one read, one refused write, nothing else');
    assert.deepEqual(env.flashes, [REFUSAL], 'storage refusal is reported once');
    assert.deepEqual(env.delivery.items(env.TRACE), [], 'no card in memory');
  },
  async storage_missing({ load }) {
    const env = await load(null);
    env.armTransport('connected');
    const text = await hostSend(env, 'keep me');
    assert.equal(text, 'keep me', 'without storage the message is not sent');
    assert.deepEqual(env.sent, [], 'nothing may reach the transport without storage');
  },
  async duplicate_id({ load }) {
    const storage = fakeStorage(); const env = await load(storage);
    env.armTransport('connected');
    assert.equal(await send(env, 'one'), true);
    const event = { id: env.sent[0].id, trace: env.TRACE, input: { text: 'copy', turn: 't' }, time: env.clock.now };
    assert.equal(env.addDelivery(event), false, 'a second card with the same id is refused');
    assert.equal(env.sent.length, 1, 'duplicate does not send');
    assert.equal(stored(storage).length, 1, 'duplicate does not store');
  },

  // 2. Success, a real ACK, offline, transport exception, timeout and reload before the receipt.
  async success_and_ack({ load }) {
    const storage = fakeStorage(); const env = await load(storage);
    env.armTransport('connected');
    assert.equal(await send(env, 'hello'), true);
    const [event] = env.sent;
    const card = one(env, storage);
    assert.equal(card.id, event.id, 'card id is the event id');
    assert.equal(event.kind, 'user_message'); assert.equal(event.trace, env.TRACE); assert.equal(event.step, 1);
    assert.deepEqual(event.input, env.messageInput(event.input.turn, 'hello'), 'event input is messageInput');
    assert.deepEqual(Object.keys(event.input).sort(), ['text', 'turn'], 'no images field without images');
    assert.deepEqual(Object.keys(card), ['id', 'trace', 'text', 'images', 'at', 'state', 'afterTurn', 'clientTurn', 'turn', 'reason', 'session', 'handoff'],
      'saved card layout');
    assert.equal(card.clientTurn, event.input.turn); assert.equal(card.state, 'sending');
    assert.equal(stored(storage)[0].state, 'sending');
    assert.deepEqual(storage.calls, [`get:${KEY}`, 'set:ok'], 'one read at start, one write for the local copy');
    assert.deepEqual(without(env.steps, 'timer:10000'), ['send:0'], 'nothing but the only send and its receipt timeout');
    assert.equal(env.delivery.receipt({ client_id: 'someone-else', accepted: true, turn: 't9' }), undefined);
    assert.equal(one(env, storage).state, 'sending', 'a receipt for another id changes nothing');
    env.delivery.receipt({ client_id: card.id, accepted: true, turn: 'turn-1' });
    const done = one(env, storage);
    assert.equal(done.state, 'accepted'); assert.equal(done.turn, 'turn-1'); assert.equal(done.attempt, 0);
    assert.equal(stored(storage)[0].state, 'accepted');
    env.delivery.receipt({ client_id: card.id, accepted: true, turn: 'turn-2' });
    assert.equal(one(env, storage).turn, 'turn-1', 'a second receipt does not rewrite an accepted card');
    assert.equal(env.sent.length, 1, 'exactly one effect');
    env.advance(60000);
    assert.equal(one(env, storage).state, 'accepted', 'the timeout does not touch an accepted card');
    // Observed: the receipt does not cancel the 10 s timer; the callback is guarded by the card state.
    assert.deepEqual(env.steps.filter(s => s === 'timer:fire'), ['timer:fire'], 'the timeout timer still fires after the receipt');
    assert.equal(one(env, storage).state, 'accepted', 'and changes nothing for the accepted card');
    assert.equal(env.delivery.canRetry(card.id), false, 'an accepted card is not retryable');
  },
  async offline_retries_then_not_sent({ load }) {
    const storage = fakeStorage(); const env = await load(storage);
    env.armTransport('offline');
    const result = env.sendMessage(env.TRACE, 'hello', []);
    assert.equal(result, true, 'offline returns true: the card owns the message');
    let card = one(env, storage);
    assert.equal(card.state, 'retrying'); assert.equal(card.attempt, 1, 'first wait is scheduled');
    assert.equal(env.sent.length, 0, 'a refused send produces no event');
    const seen = ['retrying:1'];
    for (const ms of [2000, 5000, 10000]) {
      env.advance(ms); await settle();
      card = one(env, storage);
      seen.push(`${card.state}:${card.attempt}`);
      assert.equal(stored(storage)[0].state, card.state, 'the retry state is saved');
    }
    assert.deepEqual(seen, ['retrying:1', 'retrying:2', 'retrying:3', 'not_sent:0'], 'retry steps 2, 5, 10 seconds');
    assert.equal(env.steps.filter(s => s === 'send:refused').length, 4, 'one refused send per attempt');
    assert.deepEqual(env.steps.filter(s => s.startsWith('timer:')), ['timer:2000', 'timer:fire', 'timer:5000', 'timer:fire', 'timer:10000', 'timer:fire']);
    card = one(env, storage);
    assert.equal(card.state, 'not_sent'); assert.equal(card.reason, 'delivery.reason_network', '"offline" is mapped through safeError'); assert.equal(env.delivery.canRetry(card.id), true);
    assert.equal(env.flashes.length, 0, 'offline is shown by the card, not by a flash');
    env.advance(120000);
    assert.equal(env.steps.filter(s => s === 'send:refused').length, 4, 'no automatic retry after the steps are exhausted');
  },
  async transport_throws({ load }) {
    const storage = fakeStorage(); const env = await load(storage);
    env.armTransport('throws');
    assert.equal(env.sendMessage(env.TRACE, 'hello', []), true, 'a transport exception returns true');
    assert.equal(one(env, storage).state, 'unknown', 'an exception after the attempt leaves the outcome unknown');
    assert.equal(env.sent.length, 0);
    assert.deepEqual(env.steps.filter(s => s.startsWith('timer:')), [], 'no retry timer after an exception');
    env.advance(60000);
    assert.equal(one(env, storage).state, 'unknown', 'unknown is final until a receipt or reconcile');
    assert.equal(env.delivery.canRetry(one(env, storage).id), false, 'unknown is not retryable');
    assert.equal(nativeRetry(env, one(env, storage).id), null, 'the native retry refuses an unknown card');
    env.delivery.receipt({ client_id: one(env, storage).id, accepted: true, turn: 'turn-x' });
    assert.equal(one(env, storage).state, 'accepted', 'a late receipt still settles an unknown card');
  },
  async timeout_before_ack({ load }) {
    const storage = fakeStorage(); const env = await load(storage);
    env.armTransport('connected');
    assert.equal(await send(env, 'hello'), true);
    env.advance(9999);
    assert.equal(one(env, storage).state, 'sending', 'no timeout before 10 seconds');
    env.advance(1);
    assert.equal(one(env, storage).state, 'unknown', 'no receipt within 10 seconds → unknown, never accepted');
    assert.equal(stored(storage)[0].state, 'unknown');
    assert.equal(env.sent.length, 1, 'the timeout does not resend');
    assert.equal(env.delivery.canRetry(one(env, storage).id), false);
    assert.equal(env.delivery.reconcile({ sessions: { [env.TRACE]: { messages: [] } } }), undefined);
    assert.equal(one(env, storage).state, 'unknown', 'an empty model does not settle unknown');
  },
  async reload_before_receipt({ load }) {
    const storage = fakeStorage(); const first = await load(storage);
    first.armTransport('connected');
    assert.equal(await send(first, 'hello'), true);
    const id = first.sent[0].id;
    // Page reload: a new module instance over the same storage. Nobody resubmits.
    const second = await load(storage); second.armTransport('connected');
    const card = one(second, storage);
    assert.equal(card.id, id); assert.equal(card.state, 'unknown', 'sending becomes unknown after reload'); assert.equal(card.restored, true);
    await settle();
    assert.equal(second.sent.length, 0, 'reload does not resubmit');
    assert.deepEqual(second.steps.filter(s => s.startsWith('send:') || s.startsWith('post:')), [], 'no effect from the restored page');
    assert.equal(second.delivery.canRetry(id), false);
    assert.equal(nativeRetry(second, id), null);
    second.delivery.receipt({ client_id: id, accepted: true, turn: 'turn-1' });
    assert.equal(one(second, storage).state, 'accepted', 'the receipt for the same id settles the restored card');
    assert.equal(first.sent.length + second.sent.length, 1, 'one effect in total');
  },
  async receipt_by_identity_only({ load }) {
    const storage = fakeStorage(); const env = await load(storage);
    env.armTransport('connected');
    assert.equal(await send(env, 'same text'), true);
    const id = env.sent[0].id; const turn = env.sent[0].input.turn;
    const echo = (role, atTurn) => ({ sessions: { [env.TRACE]: { messages: [{ role, turn: atTurn, text: 'same text', status: 'done' }] } } });
    env.delivery.reconcile(echo('user', 'other-turn'));
    assert.equal(one(env, storage).state, 'sending', 'the same text under another turn is not this message');
    env.delivery.reconcile(echo('agent', turn));
    assert.equal(one(env, storage).state, 'sending', 'an agent turn with the same id is not this message');
    env.delivery.reconcile({ sessions: { [env.TRACE]: { messages: [{ role: 'user', turn, text: 'different text', status: 'done' }] } } });
    assert.deepEqual(stored(storage), [], 'the echoed turn id removes the card regardless of text');
    assert.equal(env.delivery.reconcile({}), undefined, 'a model without the session keeps nothing to correlate');
  },
  async server_refusal_retry_new_identity({ load }) {
    const storage = fakeStorage(); const env = await load(storage);
    env.armTransport('connected');
    assert.equal(await send(env, 'hello'), true);
    const id = env.sent[0].id;
    env.delivery.receipt({ client_id: id, accepted: false, not_sent: true, reason: 'HTTP 429 slow down' });
    let card = one(env, storage);
    assert.equal(card.state, 'not_sent'); assert.equal(card.serverRefused, true); assert.equal(card.reason, 'delivery.reason_limit');
    assert.equal(env.delivery.canRetry(id), true);
    assert.equal(env.delivery.beginRetry(id), null, 'a server-refused card needs a new identity');
    const item = nativeRetry(env, id);
    assert.ok(item, 'native retry starts'); assert.notEqual(item.id, id);
    assert.equal(env.sent.length, 2); assert.equal(env.sent[1].id, item.id, 'the retry goes under the new id');
    assert.equal(env.sent[1].input.turn, item.clientTurn, 'and a new client turn');
    card = one(env, storage);
    assert.equal(card.id, item.id); assert.equal(card.state, 'sending'); assert.equal(card.manualRetry, true); assert.equal(card.serverRefused, false);
    env.delivery.receipt({ client_id: item.id, accepted: true, turn: 'turn-2' });
    assert.equal(one(env, storage).state, 'accepted');
    assert.equal(nativeRetry(env, item.id), null, 'an accepted card is not retried again');
    assert.equal(env.sent.length, 2);
  },

  // 3. Attachments.
  async two_images_second_rejected({ load }) {
    const storage = fakeStorage(); const env = await load(storage);
    const images = imageList(env); env.armTransport('connected');
    let rejectSecond = true;
    env.armPost(async (trace, item) => { if (item.name === 'a.png') return { n: 7 }; if (rejectSecond) throw new Error('HTTP 413 too large'); return { n: 8 }; });
    const result = await send(env, 'two', images);
    assert.equal(result, true, 'true means the card owns the message, not that it was delivered');
    let card = one(env, storage);
    assert.equal(card.state, 'not_sent'); assert.equal(card.reason, 'delivery.reason_http'); assert.equal(card.httpStatus, 413);
    assert.deepEqual(env.sent, [], 'a rejected upload sends nothing');
    assert.deepEqual(env.steps.filter(s => s.startsWith('post:')), ['post:a.png', 'post:b.png'], 'uploads go one by one');
    assert.deepEqual(env.flashes, ['images.upload_failed:b.png|delivery.reason_http']);
    assert.deepEqual([card.images[0].name, card.images[0].n], ['a.png', 7]);
    assert.equal(card.images[1].n, undefined, 'the rejected image has no server number');
    // Bytes: the live page still holds the original file object of both images.
    assert.equal(card.images[0].blob, A); assert.equal(card.images[1].blob, B);
    assert.equal([...card.images[1].blob.bytes].reduce((a, b) => a + b, 0), 18, 'bytes of the rejected image are readable');
    assert.equal(env.delivery.canRetry(card.id), true);
    // What survives a reload: metadata only.
    const second = await load(storage); second.armTransport('connected');
    const restored = one(second, storage);
    assert.deepEqual(restored.images, [{ name: 'a.png', n: 7 }, { name: 'b.png' }], 'only { name, n } are persisted');
    assert.equal('blob' in restored.images[1], false, 'no bytes after reload');
    assert.equal(second.delivery.canRetry(card.id), false, 'without bytes the restored card is not retryable');
    assert.equal(nativeRetry(second, card.id), null, 'native retry refuses the restored card');
    await settle();
    assert.equal(second.sent.length, 0);
    // Native retry on the live page: the accepted number is reused, nothing is posted twice.
    rejectSecond = false;
    const item = nativeRetry(env, card.id);
    assert.ok(item);
    await settle();
    assert.deepEqual(env.steps.filter(s => s.startsWith('post:')), ['post:a.png', 'post:b.png', 'post:b.png'], 'a.png with n is not posted again');
    assert.equal(env.sent.length, 1);
    assert.deepEqual(env.sent[0].input.images, [{ name: 'a.png', n: 7 }, { name: 'b.png', n: 8 }]);
    assert.deepEqual(Object.keys(env.sent[0].input).sort(), ['images', 'text', 'turn'], 'only { name, n } travel in the message');
    card = one(env, storage);
    assert.equal(card.id, item.id); assert.equal(card.state, 'sending');
    assert.deepEqual(stored(storage)[0].images, [{ name: 'a.png', n: 7 }, { name: 'b.png', n: 8 }]);
  },
  async upload_fails_again_on_retry({ load }) {
    const storage = fakeStorage(); const env = await load(storage);
    env.armTransport('connected');
    let fail = true;
    env.armPost(async (trace, item) => { if (item.name === 'a.png') return { n: 7 }; if (fail) throw new Error('HTTP 500'); return { n: 8 }; });
    const images = imageList(env);
    await send(env, 'two', images);
    nativeRetry(env, one(env, storage).id); await settle();
    let card = one(env, storage);
    assert.equal(card.state, 'not_sent'); assert.equal(env.sent.length, 0);
    assert.deepEqual(card.images.map(i => i.n), [7, undefined], 'the accepted number is kept through the failure');
    assert.deepEqual(env.steps.filter(s => s.startsWith('post:')), ['post:a.png', 'post:b.png', 'post:b.png']);
    fail = false;
    const item = nativeRetry(env, card.id); await settle();
    assert.deepEqual(env.steps.filter(s => s.startsWith('post:')), ['post:a.png', 'post:b.png', 'post:b.png', 'post:b.png'], 'a.png is posted exactly once');
    assert.equal(env.sent.length, 1); assert.deepEqual(env.sent[0].input.images, [{ name: 'a.png', n: 7 }, { name: 'b.png', n: 8 }]);
    assert.equal(one(env, storage).id, item.id);
  },
  async first_image_rejected_stops_the_rest({ load }) {
    const storage = fakeStorage(); const env = await load(storage);
    env.armTransport('connected');
    env.armPost(async () => { throw new Error('offline'); });
    assert.equal(await send(env, 'two', imageList(env)), true);
    assert.deepEqual(env.steps.filter(s => s.startsWith('post:')), ['post:a.png'], 'the second upload is not started');
    assert.equal(one(env, storage).state, 'not_sent'); assert.equal(one(env, storage).reason, 'delivery.reason_network');
    const second = await load(storage);
    assert.deepEqual(one(second, storage).images, [{ name: 'a.png' }, { name: 'b.png' }], 'no server number was received');
  },
  async reply_without_number({ load }) {
    const storage = fakeStorage(); const env = await load(storage);
    env.armTransport('connected'); env.armPost(async () => ({ n: 0 }));
    assert.equal(await send(env, 'two', imageList(env)), true);
    const card = one(env, storage);
    assert.equal(card.state, 'not_sent'); assert.deepEqual([card.images[0].name, card.images[0].n], ['a.png', undefined]);
    assert.deepEqual(env.flashes, ['images.upload_failed:a.png|delivery.reason_unknown']);
  },
  async card_removed_during_upload({ load }) {
    const storage = fakeStorage(); const env = await load(storage);
    const gate = deferred(); env.armTransport('connected'); env.armPost(() => gate.promise);
    const images = imageList(env);
    const pending = send(env, 'two', images); await settle();
    assert.equal(one(env, storage).state, 'uploading');
    assert.equal(stored(storage)[0].state, 'uploading', 'uploading is persisted as is');
    env.delivery.forget(one(env, storage).id);
    assert.deepEqual(stored(storage), [], 'the card is removed');
    gate.release({ n: 7 }); await settle();
    assert.equal(await pending, true, 'the removed card still resolves true');
    assert.deepEqual(env.sent, [], 'a removed card sends nothing after the upload resolves');
    assert.deepEqual(env.delivery.items(env.TRACE), [], 'and does not come back');
    assert.deepEqual(stored(storage), []);
    // Observed: the upload loop itself is not interrupted, only the card is gone before transmit.
    assert.deepEqual(env.steps.filter(s => s.startsWith('post:')), ['post:a.png', 'post:b.png'], 'the remaining uploads still run');
  },
  // 3. The trace leaves the page model while the first upload is pending; the card stays.
  async trace_removed_during_upload({ load }) {
    const storage = fakeStorage(); const env = await load(storage);
    const gates = new Map(); env.armTransport('connected');
    env.armPost((trace, item) => { const gate = deferred(); gates.set(item.name, gate); return gate.promise; });
    const images = imageList(env);
    assert.equal(env.model.sessions[env.TRACE].id, env.TRACE, 'the trace starts in the page model');
    const pending = send(env, 'two', images); pending.catch(() => {}); await settle();
    assert.deepEqual(env.steps.filter(s => s.startsWith('post:')), ['post:a.png'], 'the first upload is pending');
    delete env.model.sessions[env.TRACE];
    assert.equal(env.model.sessions[env.TRACE], undefined);
    assert.equal(one(env, storage).state, 'uploading', 'the card stays while the upload is pending');
    gates.get('a.png').release({ n: 7 }); await settle();
    assert.deepEqual(env.steps.filter(s => s.startsWith('post:') || s.startsWith('send:')), ['post:a.png', 'post:b.png'], 'the second upload follows; nothing is sent yet');
    assert.equal(one(env, storage).state, 'uploading');
    gates.get('b.png').release({ n: 8 }); await settle();
    assert.equal(await pending, true);
    assert.equal(env.sent.length, 1, 'the event still goes to the transport');
    const event = env.sent[0];
    assert.equal(event.trace, env.TRACE); assert.equal(event.step, 0, 'the step falls back to 0 for a trace unknown to the model');
    assert.deepEqual(event.input.images, [{ name: 'a.png', n: 7 }, { name: 'b.png', n: 8 }]);
    assert.equal(env.model.sessions[env.TRACE], undefined, 'the session is not recreated');
    const card = one(env, storage);
    assert.equal(card.id, event.id); assert.equal(card.state, 'sending'); assert.deepEqual(card.images.map(i => i.n), [7, 8]);
    assert.equal(stored(storage)[0].state, 'sending');
    assert.deepEqual(storage.calls, [`get:${KEY}`, 'set:ok', 'set:ok', 'set:ok', 'set:ok', 'set:ok'], 'add, uploading, number a, number b, back to sending');
    env.advance(10000);
    assert.equal(one(env, storage).state, 'unknown', 'without a receipt the timeout applies as usual');
    env.delivery.receipt({ client_id: card.id, accepted: true, turn: 'turn-1' });
    assert.equal(one(env, storage).state, 'accepted');
    assert.ok(!env.canRetryMessage(env.TRACE), 'the retry path does not accept the trace anymore');
  },
  async reload_while_upload_is_in_flight({ load }) {
    const storage = fakeStorage(); const first = await load(storage);
    const gate = deferred(); first.armTransport('connected'); first.armPost(() => gate.promise);
    const images = imageList(first);
    const pending = send(first, 'two', images); pending.catch(() => {}); await settle();
    const second = await load(storage); second.armTransport('connected');
    const card = one(second, storage);
    assert.equal(card.state, 'not_sent', 'uploading becomes not_sent after reload');
    assert.deepEqual(card.images, [{ name: 'a.png' }, { name: 'b.png' }], 'the upload result was not received yet');
    assert.equal(second.delivery.canRetry(card.id), false, 'no bytes, no number → not retryable');
    assert.equal(nativeRetry(second, card.id), null);
    // The old page is gone with the reload: its pending promise is never resolved and nothing is written.
    await settle();
    assert.deepEqual(first.sent, []); assert.deepEqual(second.sent, []);
    assert.deepEqual(stored(storage)[0].images, [{ name: 'a.png' }, { name: 'b.png' }]);
  },
  // 3. "Access loss" as the page model no longer knows the trace, before sendMessage. Observed only.
  async trace_missing_from_model({ load }) {
    const storage = fakeStorage(); const env = await load(storage);
    env.armTransport('connected'); env.armPost(async () => ({ n: 5 }));
    assert.equal(env.model.sessions['thr_gone'], undefined, 'the trace is not in the page model');
    assert.equal(await send(env, 'to a gone thread', imageList(env), 'thr_gone'), true);
    assert.equal(env.sent.length, 1, 'the host stores and sends without asking the model for the trace');
    assert.equal(env.sent[0].trace, 'thr_gone'); assert.equal(env.sent[0].step, 0, 'step falls back to 0');
    assert.deepEqual(env.steps.filter(s => s.startsWith('post:')), ['post:a.png', 'post:b.png'], 'both uploads go first');
    assert.equal(stored(storage).length, 1);
    const card = env.delivery.items('thr_gone')[0];
    assert.equal(card.trace, 'thr_gone'); assert.equal(card.session, null, 'no saved thread for the trace'); assert.equal(card.afterTurn, '');
    assert.equal(card.state, 'sending');
    // canRetryMessage is consulted only by the retry path, not by sendMessage.
    assert.ok(!env.canRetryMessage('thr_gone'), 'the retry path does not accept an unknown trace');
    // A not_sent card of the unknown trace: the native retry runs the offline steps, never attemptMessage.
    env.armTransport('offline');
    const refusedBefore = env.steps.filter(s => s === 'send:refused').length;
    const second = env.sendMessage('thr_gone', 'again', []); assert.equal(second, true);
    env.advance(20000); await settle();
    const gone = env.delivery.items('thr_gone').find(r => r.text === 'again');
    assert.equal(gone.state, 'not_sent'); assert.equal(env.delivery.canRetry(gone.id), true);
    const refusedAfterOffline = env.steps.filter(s => s === 'send:refused').length;
    assert.equal(refusedAfterOffline - refusedBefore, 1, 'only the first attempt reaches the transport; the retries do not');
    assert.equal(env.sent.length, 1);
    assert.ok(nativeRetry(env, gone.id), 'beginRetry accepts the card');
    env.advance(20000); await settle();
    assert.equal(env.steps.filter(s => s === 'send:refused').length, refusedAfterOffline, 'the retry path never reaches the transport for an unknown trace');
    assert.equal(env.delivery.items('thr_gone').find(r => r.id === gone.id).state, 'not_sent');
  },
  async concurrent_loads_keep_their_own_storage({ load }) {
    const left = fakeStorage(); const right = fakeStorage();
    const [a, b] = await Promise.all([load(left), load(right)]);
    assert.notEqual(a.delivery, b.delivery, 'each load has its own delivery instance');
    a.armTransport('connected'); b.armTransport('connected');
    assert.equal(a.sendMessage(a.TRACE, 'left', []), true); assert.equal(b.sendMessage(b.TRACE, 'right', []), true);
    assert.equal(stored(left)[0].text, 'left'); assert.equal(stored(right)[0].text, 'right');
    assert.equal(JSON.stringify(stored(left)).includes('right'), false, 'no data crosses between concurrent loads');
    a.delivery.receipt({ client_id: a.sent[0].id, accepted: true, turn: 'turn-1' });
    assert.equal(b.delivery.items(b.TRACE)[0].state, 'sending', 'the receipt of one page does not touch the other');
  },
  async storage_lost_between_upload_start_and_end({ load }) {
    const storage = fakeStorage(); const env = await load(storage);
    const gate = deferred(); env.armTransport('connected'); env.armPost(() => gate.promise);
    const images = imageList(env);
    const pending = send(env, 'two', images); await settle();
    assert.equal(stored(storage)[0].state, 'uploading', 'the upload state is saved before the upload');
    storage.refuseWrites(() => true);
    gate.release({ n: 7 }); await settle();
    assert.equal(await pending, true);
    assert.equal(env.sent.length, 1, 'the live page still sends');
    const card = one(env, storage);
    assert.equal(card.state, 'sending', 'the live page tracks the card in memory');
    assert.deepEqual(card.images.map(i => i.n), [7, 7], 'the live page knows both numbers (the fixture answers 7 twice)');
    assert.deepEqual(env.flashes, [], 'the lost write is not reported');
    assert.equal(stored(storage)[0].state, 'uploading', 'but storage keeps the pre-upload copy');
    assert.deepEqual(stored(storage)[0].images, [{ name: 'a.png' }, { name: 'b.png' }], 'without server numbers');
    const second = await load(storage);
    const restored = one(second, storage);
    assert.equal(restored.state, 'not_sent', 'the saved "uploading" becomes not_sent'); assert.equal(restored.images.some(i => i.n !== undefined), false, 'reload loses the server numbers');
    assert.equal(second.delivery.canRetry(restored.id), false, 'no bytes and no numbers: the card cannot be retried natively');
    assert.equal(nativeRetry(second, restored.id), null);
    // The message was in fact sent by the live page: only its receipt can close the restored card.
    second.delivery.receipt({ client_id: restored.id, accepted: true, turn: 'turn-1' });
    assert.equal(one(second, storage).state, 'accepted', 'a receipt still settles the restored card while writes fail, in memory');
    assert.equal(stored(storage)[0].state, 'uploading', 'and the result is lost on the next reload');
    const third = await load(storage);
    assert.equal(one(third, storage).state, 'not_sent', 'the third load sees the stale not_sent card again');
  },
};


let scratch;
after(() => { if (scratch) removeScratch(scratch); });

test('composer → delivery card boundary at ' + SHA, options, async t => {
  scratch = createScratch();
  const base = await build(mkdtempSync(path.join(scratch, 'base-')), canopus);
  await t.test('extracted pieces are the pinned ones and are plain ESM', () => {
    assert.equal(base.mutations.length, 0);
    assert.ok(base.boundaryLines >= 60, 'app.js boundary is not a stub');
  });
  for (const [name, scenario] of Object.entries(SCENARIOS)) {
    await t.test(name, async () => {
      await scenario({ load: base.load });
    });
  }
  for (const [mutant, expected] of Object.entries(EXPECTED)) {
    await t.test(`mutation ${mutant} is caught by the observed result`, async () => {
      const dir = mkdtempSync(path.join(scratch, mutant + '-'));
      const buildMutant = await build(dir, canopus, { mutations: [mutant] });
      // Problems of the build (anchors, imports, TypeErrors) are kept apart from contract assertions.
      const contract = new Map(); const broken = [];
      for (const [name, scenario] of Object.entries(SCENARIOS)) {
        try { await scenario({ load: buildMutant.load }); } catch (error) {
          if (error?.name === 'AssertionError' && error.code === 'ERR_ASSERTION') contract.set(name, error.message.split('\n')[0]);
          else broken.push(`${name}: ${error?.name}: ${error?.message}`);
        }
      }
      assert.deepEqual(broken, [], 'the mutated module must import and run; only behaviour may differ');
      for (const [name, message] of Object.entries(expected)) {
        assert.ok(contract.has(name), `${name} does not notice ${mutant}`);
        assert.equal(contract.get(name), message, `${name} must fail on the contract difference, not on a side effect`);
      }
      t.diagnostic(`${mutant}: ${[...contract].map(([name, message]) => `${name} (${message})`).join('; ')}`);
      assert.deepEqual(Object.keys(MUTATIONS).sort(), Object.keys(EXPECTED).sort(), 'every mutation has a test');
    });
  }
});
