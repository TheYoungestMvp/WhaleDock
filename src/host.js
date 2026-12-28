/** @typedef {import('./dsh-contract').HostContext} HostContext */
/** @typedef {import('./dsh-contract').QueueRequest} QueueRequest */
/** @typedef {import('./dsh-contract').QueueResult} QueueResult */

export const inject = ['agents', 'sessionController', 'connection'];

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const record = value => typeof value === 'object' && value !== null && !Array.isArray(value);

/** @param {unknown} value */
const offset = value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** @param {unknown} value @returns {value is import('./dsh-contract').QueueSelection} */
function isSelection(value) {
  return record(value) && typeof value.id === 'string' && !!value.id
    && (value.target === 'next-turn' || value.target === 'next-step')
    && offset(value.index) && offset(value.afterSeq);
}

/** @param {unknown} parts @returns {parts is readonly string[]} */
const isText = parts => Array.isArray(parts) && parts.length > 0 && parts.every(part => typeof part === 'string');

/** @param {unknown} text */
const isDraft = text => typeof text === 'string' && /\S/u.test(text);

/** @param {unknown} value @returns {value is QueueRequest} */
function isQueueRequest(value) {
  if (!record(value) || typeof value.sessionId !== 'string' || !value.sessionId) return false;
  if (value.kind === 'capabilities') return true;
  if (value.kind === 'merge') {
    const { selections, text } = value;
    return isDraft(text) && Array.isArray(selections) && selections.length >= 2
      && selections.every(selection => isSelection(selection) && isText(selection.parts))
      && new Set(selections.map(selection => selection.id)).size === selections.length;
  }
  const { selection, action } = value;
  if (value.kind !== 'mutate' || !isSelection(selection) || !record(action)) return false;
  if (action.kind === 'move') {
    return (action.direction === 'above' || action.direction === 'below')
      && typeof selection[action.direction] === 'string';
  }
  return isText(selection.parts) && (action.kind === 'remove' || (action.kind === 'edit' && isDraft(action.text)));
}

/** @param {import('./dsh-contract').InboxMessage} message @param {readonly string[] | undefined} parts */
function matchesText(message, parts) {
  return parts !== undefined && message.content.length === parts.length
    && message.content.every((block, index) => block.type === 'text' && block.text === parts[index]);
}

/**
 * @param {import('./dsh-contract').HostAgent['session']} session
 * @param {readonly import('./dsh-contract').QueueSelection[]} selections
 */
async function readQueueHistory(session, selections) {
  const end = session.seq;
  let start = end;
  for (const { afterSeq } of selections) {
    if (afterSeq >= end) return;
    start = Math.min(start, afterSeq);
  }

  try {
    const events = await session.readEvents(start + 1, end);
    if (events.length === end - start - 1 && events.every((event, index) => event.seq === start + 1 + index)) {
      return { end, events };
    }
  } catch {
    // An unreadable range does not prove the selected items are unchanged.
  }
}

/**
 * @param {HostContext} ctx
 * @param {import('./dsh-contract').HostAgent} agent
 * @param {string} sessionId
 * @param {number} end
 * @param {AbortSignal} signal
 */
function isQueueSnapshotCurrent(ctx, agent, sessionId, end, signal) {
  return !signal.aborted && agent.session.seq === end && ctx.agents.get(sessionId) === agent;
}

/**
 * @param {HostContext} ctx
 * @param {import('./dsh-contract').HostAgent} agent
 * @param {Extract<QueueRequest, { kind: 'merge' }>} request
 * @param {AbortSignal} signal
 * @returns {Promise<QueueResult>}
 */
async function mergeQueue(ctx, agent, { sessionId, selections, text }, signal) {
  const { session, inbox } = agent;
  const history = await readQueueHistory(session, selections);
  if (history === undefined || !isQueueSnapshotCurrent(ctx, agent, sessionId, history.end, signal)) {
    return { kind: 'merge-manual', reason: 'snapshot' };
  }

  const queues = { 'next-step': inbox.nextStep, 'next-turn': inbox.nextTurn };
  /** @type {Map<string, number>} */
  const latestInsert = new Map();
  for (const event of history.events) {
    if (event.type === 'agent/inbox/spliced') {
      for (const item of event.data.inserted ?? []) latestInsert.set(item.id, event.seq);
    }
  }

  /** @type {import('./dsh-contract').MergeConflict[]} */
  const conflicts = [];
  for (const { id, target, index, afterSeq, parts } of selections) {
    const queue = queues[target];
    const message = queue[index];
    if (message?.id !== id) {
      const other = queues[target === 'next-step' ? 'next-turn' : 'next-step'];
      const sameQueue = queue.find(item => item.id === id);
      conflicts.push({ id, kind: sameQueue === undefined
        ? other.some(item => item.id === id) ? 'target' : 'missing'
        : !matchesText(sameQueue, parts) ? 'content' : 'position' });
    } else if (message.source.kind !== 'user' || !matchesText(message, parts)) {
      conflicts.push({ id, kind: 'content' });
    } else if ((latestInsert.get(id) ?? -1) > afterSeq) {
      conflicts.push({ id, kind: 'revision' });
    }
  }
  if (conflicts.length > 0) return { kind: 'merge-conflict', conflicts };

  const first = selections[0];
  if (selections.some(({ target }) => target !== first.target)) return { kind: 'merge-manual', reason: 'queues' };
  // The host emits live events for every row in a splice. Keep unrelated rows outside the span.
  if (selections.some(({ index }, offset) => index !== first.index + offset)) return { kind: 'merge-manual', reason: 'span' };
  if (typeof inbox.splice !== 'function') return { kind: 'merge-manual', reason: 'unsupported' };

  // Use the original identity and attribution, as in a native text edit.
  // There is no async boundary between the live validation and the durable splice.
  const original = queues[first.target][first.index];
  inbox.splice(first.target, first.index, selections.length, [{ ...original, content: [{ type: 'text', text }] }]);
  return { kind: 'merge-applied' };
}

/** @param {HostContext} ctx @param {QueueRequest} request @param {AbortSignal} signal @returns {Promise<QueueResult>} */
async function manageQueue(ctx, request, signal) {
  const { sessionId } = request;
  const current = ctx.agents.get(sessionId);
  if (current?.session.header.origin === 'subagent') return { kind: 'unavailable' };
  if (request.kind === 'capabilities') {
    return { kind: 'capabilities', edit: true, reorder: typeof current?.inbox.splice === 'function' };
  }

  const resolved = current === undefined ? await ctx.sessionController.resolveAgent(sessionId) : { agent: current };
  if (!('agent' in resolved)) return { kind: 'unavailable' };
  const { agent } = resolved;
  const { session, inbox } = agent;
  if (session.header.origin === 'subagent') return { kind: 'unavailable' };
  if (request.kind === 'merge') return mergeQueue(ctx, agent, request, signal);
  const { selection, action } = request;
  const { target, index, id, parts } = selection;
  const history = await readQueueHistory(session, [selection]);
  if (history === undefined || !isQueueSnapshotCurrent(ctx, agent, sessionId, history.end, signal)) {
    return { kind: 'unknown' };
  }

  const queue = target === 'next-turn' ? inbox.nextTurn : inbox.nextStep;
  const message = queue[index];
  if (message?.id !== id) return { kind: queue.some(item => item.id === id) ? 'changed' : 'missing' };
  if (message.source.kind !== 'user') return { kind: 'unavailable' };
  if (history.events.some(event => event.type === 'agent/inbox/spliced'
    && event.data.inserted?.some(item => item.id === id))) return { kind: 'changed' };

  // There is no async boundary from this check to the live Inbox write.
  if (action.kind === 'move') {
    if (typeof inbox.splice !== 'function') return { kind: 'unavailable' };
    const otherIndex = index + (action.direction === 'above' ? -1 : 1);
    const neighbor = queue[otherIndex];
    if (neighbor?.id !== selection[action.direction] || neighbor?.source.kind !== 'user') return { kind: 'changed' };
    inbox.splice(target, Math.min(index, otherIndex), 2,
      action.direction === 'above' ? [message, neighbor] : [neighbor, message]);
  } else {
    if (!matchesText(message, parts)) return { kind: 'changed' };
    await ctx.sessionController.updateQueue({ sessionId, itemId: id,
      action: action.kind === 'remove' ? action : { kind: 'edit', content: [{ type: 'text', text: action.text }] },
    });
  }
  return { kind: 'applied' };
}

/** @param {HostContext} ctx */
export function apply(ctx) {
  ctx.effect(() => ctx.connection.rpc.handle('/whale-express',
    async (endpoint, payload, signal, peer) => {
      /** @type {QueueResult} */
      let value = { kind: 'unavailable' };
      if (endpoint === 'queue' && peer.principal.kind === 'owner') {
        try {
          value = isQueueRequest(payload) ? await manageQueue(ctx, payload, signal) : { kind: 'invalid' };
        } catch {
          value = { kind: 'unknown' };
        }
      }
      return { ok: true, value };
    }));
}
