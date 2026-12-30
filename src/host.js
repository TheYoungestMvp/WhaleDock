import { createUrgentStaging, stagingRequest } from './urgent-staging.js';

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
  if (value.kind === 'urgent') {
    return typeof value.requestId === 'string' && !!value.requestId && isDraft(value.text)
      && (value.mode === 'urgent' || value.mode === 'queue') && offset(value.queueRevision)
      && (value.turnStart === null || offset(value.turnStart)) && typeof value.timeZone === 'string';
  }
  if (value.kind === 'merge') return typeof value.permit === 'string' && !!value.permit;
  if (value.kind === 'prepare-merge' || value.kind === 'merge-status') {
    if (value.kind === 'merge-status' && (typeof value.permit !== 'string' || !value.permit || !offset(value.afterSeq) || typeof value.spanVerified !== 'boolean')) return false;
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
 * @param {Extract<QueueRequest, { kind: 'prepare-merge' }>} request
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

/** @typedef {{ agent: import('./dsh-contract').HostAgent, request: Extract<QueueRequest, { kind: 'prepare-merge' }>, result?: Promise<QueueResult> }} MergePermit */

/**
 * @param {HostContext} ctx
 * @param {import('./dsh-contract').HostAgent} agent
 * @param {Extract<QueueRequest, { kind: 'merge-status' }>} request
 * @param {AbortSignal} signal
 * @returns {Promise<QueueResult>}
 */
async function reconcileMerge(ctx, agent, { sessionId, afterSeq, spanVerified, selections, text }, signal) {
  const history = await readQueueHistory(agent.session, [{ ...selections[0], afterSeq }]);
  if (history === undefined || !isQueueSnapshotCurrent(ctx, agent, sessionId, history.end, signal)) {
    return { kind: 'unknown' };
  }
  const first = selections[0];
  const contiguous = selections.every(({ target, index }, i) => target === first.target && index === first.index + i);
  if (!contiguous) return { kind: 'merge-not-applied' };
  const spanEnd = first.index + selections.length;
  let spanKnown = spanVerified;
  for (const { type, data } of history.events) {
    if (type !== 'agent/inbox/spliced' || data.target !== first.target || data.start === undefined) continue;
    const removed = data.removedCount ?? 0;
    const inserted = data.inserted ?? [];
    if (data.start === first.index && removed === selections.length && inserted.length === 1
      && inserted[0].id === first.id && matchesText(inserted[0], [text])) {
      // The log gives a range, not the removed IDs. Confirm only if that span was
      // verified and no intervening splice could have changed which rows it held.
      return { kind: spanKnown ? 'merge-applied' : 'unknown' };
    }
    if (data.start < spanEnd && (data.start + removed > first.index || inserted.length !== removed)) {
      spanKnown = false;
    }
  }
  return { kind: 'merge-not-applied' };
}

/**
 * @param {HostContext} ctx
 * @param {import('./dsh-contract').HostAgent} agent
 * @param {Extract<QueueRequest, { kind: 'urgent' }>} request
 * @param {AbortSignal} signal
 * @param {(sessionId: string, requestId: string) => boolean} blocksStagedSend
 * @returns {Promise<QueueResult>}
 */
async function submitUrgent(ctx, agent, { sessionId, requestId, text, mode, queueRevision, turnStart, timeZone }, signal, blocksStagedSend) {
  const { session } = agent;
  for (let read = 0; read < 3; read++) {
    const end = session.seq;
    if (queueRevision >= end) return { kind: 'urgent-stale' };
    const from = Math.min(session.inheritedEventCount, queueRevision + 1);
    const events = await session.readEvents(from, end);
    if (events.length !== end - from || events.some((event, i) => event.seq !== from + i)
      || signal.aborted || ctx.agents.get(sessionId) !== agent) return { kind: 'unknown' };
    if (session.seq !== end) continue;

    const seen = events.some(({ type, seq, data }) => seq >= session.inheritedEventCount
      && ((type === 'agent/inbox/spliced' && data.inserted?.some(({ source }) => source.kind === 'user' && source.rpcId === requestId))
        || (type === 'user/message' && data.source?.kind === 'user' && data.source.rpcId === requestId)));
    if (seen) return { kind: 'urgent-accepted' };
    if (blocksStagedSend(sessionId, requestId)) return { kind: 'unknown' };

    const changed = events.some(({ type, seq }) => seq > queueRevision
      && type === 'agent/inbox/spliced');
    const running = agent.status === 'running';
    const latestTurn = events.findLast(({ type }) => type === 'turn/start' || type === 'turn/end');
    const currentTurnStart = running && latestTurn?.type === 'turn/start' ? latestTurn.seq : null;
    if (changed || running !== (turnStart !== null) || currentTurnStart !== turnStart || (mode === 'urgent' && running)) {
      return { kind: 'urgent-stale' };
    }

    const clientTimeZone = new Intl.DateTimeFormat('en', { timeZone }).resolvedOptions().timeZone;
    // rc.5's prompt RPC awaits admission. For this text-only action, use the same
    // Agent followup entry point with no yield between the final check and enqueue.
    agent.followup({ id: crypto.randomUUID(), role: 'user',
      source: { kind: 'user', rpcId: requestId, clientTimeZone }, content: [{ type: 'text', text }] });
    return { kind: 'urgent-accepted' };
  }
  // The host has not enqueued anything. Let the user explicitly confirm again.
  return { kind: 'urgent-recheck' };
}

/** @param {HostContext} ctx @param {Map<string, MergePermit>} permits @param {QueueRequest} request @param {AbortSignal} signal
 * @param {(sessionId: string, requestId: string) => boolean} blocksStagedSend @returns {Promise<QueueResult>} */
async function manageQueue(ctx, permits, request, signal, blocksStagedSend) {
  const { sessionId } = request;
  const current = ctx.agents.get(sessionId);
  if (current?.session.header.origin === 'subagent') return { kind: 'unavailable' };
  if (request.kind === 'capabilities') {
    return { kind: 'capabilities', edit: true, reorder: typeof current?.inbox.splice === 'function' };
  }

  if (request.kind === 'merge') {
    const permit = permits.get(request.permit);
    if (permit === undefined || permit.request.sessionId !== sessionId || permit.agent !== current) return { kind: 'unknown' };
    permit.result ??= mergeQueue(ctx, permit.agent, permit.request, signal).finally(() => permits.delete(request.permit));
    return permit.result;
  }
  if (request.kind === 'merge-status') {
    const permit = permits.get(request.permit);
    if (permit !== undefined) {
      if (permit.request.sessionId !== sessionId) return { kind: 'unavailable' };
      // Revoke unused permits before reading history. A delayed request cannot apply after this check.
      if (permit.result === undefined) permits.delete(request.permit);
      else {
        try {
          const result = await permit.result;
          if (result.kind !== 'unknown') return result;
        } catch {
          // The splice may have committed even if the command threw.
        }
      }
    }
  }

  const resolved = current === undefined ? await ctx.sessionController.resolveAgent(sessionId) : { agent: current };
  if (!('agent' in resolved)) return { kind: 'unavailable' };
  const { agent } = resolved;
  const { session, inbox } = agent;
  if (session.header.origin === 'subagent') return { kind: 'unavailable' };
  if (request.kind === 'urgent') return submitUrgent(ctx, agent, request, signal, blocksStagedSend);
  if (request.kind === 'prepare-merge') {
    if (signal.aborted || ctx.agents.get(sessionId) !== agent || agent.session.seq < 1) return { kind: 'unknown' };
    if (permits.size >= 128) {
      const oldest = [...permits].find(([, permit]) => permit.result === undefined);
      if (oldest === undefined) return { kind: 'unknown' };
      permits.delete(oldest[0]);
    }
    const permit = crypto.randomUUID();
    permits.set(permit, { agent, request });
    const first = request.selections[0];
    const queue = first.target === 'next-step' ? agent.inbox.nextStep : agent.inbox.nextTurn;
    const spanVerified = request.selections.every(({ id, target, index, parts }, i) =>
      target === first.target && index === first.index + i && queue[index]?.id === id && matchesText(queue[index], parts));
    return { kind: 'merge-ready', permit, afterSeq: agent.session.seq - 1, spanVerified };
  }
  if (request.kind === 'merge-status') return reconcileMerge(ctx, agent, request, signal);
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
  /** @type {ReturnType<typeof createUrgentStaging> | undefined} */
  let staging;
  ctx.inject(['sessions', 'storageDomain'], scoped => {
    const handling = createUrgentStaging(scoped);
    staging = handling;
    scoped.effect(() => async () => {
      if (staging === handling) staging = undefined;
      await handling.close();
    });
  });
  ctx.effect(() => ctx.connection.rpc.handle('/whale-express-staging', async (endpoint, payload, signal, peer) => {
    if (endpoint !== 'staging' || peer.principal.kind !== 'owner' || staging === undefined) return { ok: true, value: { kind: 'unavailable' } };
    const request = stagingRequest.safeParse(payload);
    try {
      const value = request.success ? await staging.handle(request.data, signal) : /** @type {const} */ ({ kind: 'unavailable' });
      return { ok: true, value };
    } catch {
      return { ok: true, value: { kind: 'status', reason: '宿主状态待核实。' } };
    }
  }));
  /** @type {Map<string, MergePermit>} */
  const permits = new Map();
  ctx.effect(() => ctx.connection.rpc.handle('/whale-express',
    async (endpoint, payload, signal, peer) => {
      /** @type {QueueResult} */
      let value = { kind: 'unavailable' };
      if (endpoint === 'queue' && peer.principal.kind === 'owner') {
        try {
          value = isQueueRequest(payload) ? await manageQueue(ctx, permits, payload, signal,
            (sessionId, requestId) => staging?.blocksLegacySend(sessionId, requestId) ?? false) : { kind: 'invalid' };
        } catch {
          value = { kind: 'unknown' };
        }
      }
      return { ok: true, value };
    }));
}
