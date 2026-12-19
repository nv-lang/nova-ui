// Minimal model of the write side. It is a host model, not the Alula engine.
// Run: node --test tests/executor-boundary/write_once.mjs
import assert from "node:assert/strict";
import { test } from "node:test";

// The store of the board. A write carries the logical transfer ID as its
// idempotency key. The attempt ID of the engine is not part of the key.
// One board revision for the whole board. The order of the checks is the
// point: a known ID is answered before any revision is compared, so a
// retry of a written transfer never conflicts and never writes again.
// A known ID with another payload is a misuse of the key, not a conflict.
// The result of a commit is the receipt itself.
function openStore() {
  const entries = new Map(); // transfer ID -> { payload, receipt }
  const writes = [];
  let boardRevision = 0;
  return {
    writes,
    boardRevision: () => boardRevision,
    commit(transferId, payload) {
      const key = JSON.stringify([payload.base, payload.card, payload.target]);
      const known = entries.get(transferId);
      if (known) {
        if (known.key === key) return known.receipt;
        return { outcome: "key_mismatch" };
      }
      if (payload.base !== boardRevision) {
        return { outcome: "conflict", boardRevision };
      }
      boardRevision += 1;
      const receipt = { outcome: "written", transferId, revision: boardRevision };
      entries.set(transferId, { key, receipt });
      writes.push(transferId);
      return receipt;
    },
  };
}

const card = (base) => ({ base, card: "7", target: "done" });

test("two attempts, one write: the retry returns the very receipt of the first one", () => {
  const store = openStore();
  const first = store.commit("T-1", card(0));
  const retry = store.commit("T-1", card(0)); // attempt 2 after a timeout of attempt 1
  assert.deepEqual(first, { outcome: "written", transferId: "T-1", revision: 1 });
  assert.deepEqual(store.commit("T-1", { target: "done", card: "7", base: 0 }), first);
  assert.deepEqual(retry, first);
  assert.deepEqual(store.writes, ["T-1"]);
  assert.equal(store.boardRevision(), 1);
});

test("a retry after other writes does not change the revision", () => {
  const store = openStore();
  store.commit("T-1", card(0));
  store.commit("T-2", card(1));
  const late = store.commit("T-1", card(0));
  assert.deepEqual(late, { outcome: "written", transferId: "T-1", revision: 1 });
  assert.equal(store.boardRevision(), 2);
  assert.deepEqual(store.writes, ["T-1", "T-2"]);
});

test("a known ID with another card or base is a key mismatch, nothing is written", () => {
  for (const changed of [{ ...card(0), card: "8" }, card(1)]) {
    const store = openStore();
    store.commit("T-1", card(0));
    assert.deepEqual(store.commit("T-1", changed), { outcome: "key_mismatch" });
    assert.equal(store.boardRevision(), 1);
    assert.deepEqual(store.writes, ["T-1"]);
  }
});

test("the same payload with another order of the fields returns the same receipt", () => {
  const store = openStore();
  const first = store.commit("T-1", { base: 0, card: "7", target: "done" });
  const reordered = store.commit("T-1", { target: "done", card: "7", base: 0 });
  assert.deepEqual(reordered, first);
  assert.equal(store.boardRevision(), 1);
  assert.deepEqual(store.writes, ["T-1"]);
});

test("an old revision of a new transfer conflicts and changes nothing", () => {
  const store = openStore();
  store.commit("T-1", card(0));
  const stale = store.commit("T-2", card(0));
  assert.equal(stale.outcome, "conflict");
  assert.equal(stale.boardRevision, 1);
  assert.equal(store.boardRevision(), 1);
  assert.deepEqual(store.writes, ["T-1"]);
  assert.equal(store.commit("T-2", card(1)).outcome, "written");
  assert.equal(store.boardRevision(), 2);
});
