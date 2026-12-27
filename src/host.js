/** @typedef {import('./dsh-contract').HostContext} HostContext */
/** @typedef {import('./dsh-contract').QueueRequest} QueueRequest */
/** @typedef {import('./dsh-contract').QueueResult} QueueResult */

export const inject = ['agents', 'sessionController', 'connection'];

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const record = value => typeof value === 'object' && value !== null && !Array.isArray(value);

/** @param {unknown} value */
const offset = value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** @param {unknown} value @returns {value is QueueRequest} */
function isQueueRequest(value) {
  if (!record(value) || typeof value.sessionId !== 'string' || !value.sessionId) return false;
  if (value.kind === 'capabilities') return true;
  const { selection, action } = value;
  if (value.kind !== 'mutate' || !record(selection) || !record(action)
    || typeof selection.id !== 'string' || !selection.id
    || (selection.target !== 'next-turn' && selection.target !== 'next-step')
    || !offset(selection.index) || !offset(selection.afterSeq)) return false;
  if (action.kind === 'move') {
    return (action.direction === 'above' || action.direction === 'below')
      && typeof selection[action.direction] === 'string';
  }
  return Array.isArray(selection.parts) && selection.parts.length > 0
    && selection.parts.every(part => typeof part === 'string')
    && (action.kind === 'remove' || (action.kind === 'edit'
      && typeof action.text === 'string' && /\S/u.test(action.text)));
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
  const { selection, action } = request;
  const { target, index, id, afterSeq, parts } = selection;
  if (session.header.origin === 'subagent') return { kind: 'unavailable' };
  const end = session.seq;
  if (afterSeq >= end) return { kind: 'unknown' };
  const intervening = await session.readEvents(afterSeq + 1, end);
  if (signal.aborted || session.seq !== end || ctx.agents.get(sessionId) !== agent) return { kind: 'unknown' };

  const queue = target === 'next-turn' ? inbox.nextTurn : inbox.nextStep;
  const message = queue[index];
  if (message?.id !== id) return { kind: queue.some(item => item.id === id) ? 'changed' : 'missing' };
  if (message.source.kind !== 'user') return { kind: 'unavailable' };
  if (intervening.some(event => event.type === 'agent/inbox/spliced'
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
    if (parts === undefined || message.content.length !== parts.length
      || message.content.some((block, position) => block.type !== 'text' || block.text !== parts[position])) {
      return { kind: 'changed' };
    }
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
