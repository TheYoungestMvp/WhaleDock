import assert from 'node:assert/strict';
import test from 'node:test';
import { apply } from '../src/host.js';

const message = id => ({
  id, role: 'user', source: { kind: 'user', rpcId: 'request-' + id },
  content: [{ type: 'text', text: id }],
});
const select = (id, index) => ({ id, target: 'next-step', index, afterSeq: 0, parts: [id] });
const edit = { kind: 'mutate', selection: select('a', 0), action: { kind: 'edit', text: 'revised' } };
const merge = { kind: 'prepare-merge', selections: [select('a', 0), select('b', 1)], text: 'a\n\nb' };
const urgent = {
  kind: 'urgent', mode: 'urgent', requestId: 'urgent-1', text: 'Pause the review',
  queueRevision: 0, turnStart: null, timeZone: 'UTC',
};

// Exercise the registered RPC with a local inbox and an end-exclusive event log.
function harness(nextStep = []) {
  const handlers = new Map();
  const events = [{ seq: 0, type: 'session/start', data: {} }];
  const edits = [];
  const session = {
    header: {}, inheritedEventCount: 0,
    get seq() { return events.length; },
    async readEvents(from, end) { return events.slice(from, end); },
  };
  const inbox = {
    nextStep, nextTurn: [],
    splice(target, start, count, inserted) {
      events.push({ seq: session.seq, type: 'agent/inbox/spliced', data: { target, start, removedCount: count, inserted } });
      return (target === 'next-step' ? nextStep : inbox.nextTurn).splice(start, count, ...inserted);
    },
  };
  const agent = {
    session, inbox, status: 'idle',
    followup(item) { inbox.splice('next-turn', inbox.nextTurn.length, 0, [item]); },
  };
  apply({
    agents: new Map([['s', agent]]),
    connection: { rpc: { handle(channel, handler) { handlers.set(channel, handler); } } },
    sessionController: { async updateQueue(request) { edits.push(request); return { accepted: true }; } },
    effect(start) { start(); },
    inject() {}, // Optional DSH staging storage is absent in this fixture.
  });
  async function queue(request, kind = 'owner') {
    const signal = new AbortController().signal;
    const result = await handlers.get('/whaledock')('queue', { sessionId: 's', ...request }, signal, { principal: { kind } });
    assert.equal(result.ok, true);
    return result.value;
  }
  return { queue, inbox, session, edits };
}

test('only an owner can edit a queued message', async () => {
  const { queue, edits } = harness([message('a')]);
  assert.equal((await queue(edit, 'guest')).kind, 'unavailable');
  assert.equal(edits.length, 0);
  assert.equal((await queue(edit)).kind, 'applied');
  assert.deepEqual(edits, [{
    sessionId: 's', itemId: 'a', action: { kind: 'edit', content: [{ type: 'text', text: 'revised' }] },
  }]);
});

test('an inbox change during the history read prevents a stale edit', async () => {
  const { queue, inbox, session, edits } = harness([message('a')]);
  const read = session.readEvents;
  session.readEvents = async (from, end) => {
    const snapshot = await read(from, end);
    inbox.splice('next-turn', 0, 0, [message('new')]);
    return snapshot;
  };
  assert.equal((await queue(edit)).kind, 'unknown');
  assert.equal(edits.length, 0);
});

test('concurrent merge confirmations keep the first identity and leave the attachment alone', async () => {
  const first = message('a');
  const attachment = { ...message('file'), content: [{ type: 'file', name: 'notes.txt' }] };
  const { queue, inbox, session } = harness([first, message('b'), attachment]);
  const ready = await queue(merge);
  assert.equal(ready.kind, 'merge-ready');
  assert.equal(session.seq, 1);
  const confirm = { kind: 'merge', permit: ready.permit };
  const results = await Promise.all([queue(confirm), queue(confirm)]);
  assert.deepEqual(results, [{ kind: 'merge-applied' }, { kind: 'merge-applied' }]);
  assert.equal(session.seq, 2);
  assert.deepEqual(inbox.nextStep, [{ ...first, content: [{ type: 'text', text: merge.text }] }, attachment]);
});

test('replacing a selected message invalidates a merge even when the text is unchanged', async () => {
  const { queue, inbox, session } = harness([message('a'), message('b')]);
  const { permit } = await queue(merge);
  inbox.splice('next-step', 1, 1, [message('b')]);
  assert.deepEqual(await queue({ kind: 'merge', permit }), {
    kind: 'merge-conflict', conflicts: [{ id: 'b', kind: 'revision' }],
  });
  assert.equal(session.seq, 2);
});

test('an urgent request needs a fresh queue revision and a retry cannot enqueue it twice', async () => {
  const { queue, inbox } = harness();
  inbox.splice('next-turn', 0, 0, [message('old')]);
  assert.equal((await queue(urgent)).kind, 'urgent-stale');
  assert.equal(inbox.nextTurn.length, 1);
  const confirmed = { ...urgent, queueRevision: 1 };
  assert.equal((await queue(confirmed)).kind, 'urgent-accepted');
  assert.equal((await queue(confirmed)).kind, 'urgent-accepted');
  assert.deepEqual(inbox.nextTurn.map(item => item.source.rpcId), ['request-old', urgent.requestId]);
});
