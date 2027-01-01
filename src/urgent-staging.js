import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain';
import { z } from 'zod';

/** @typedef {import('./dsh-contract').HostContext} HostContext */
/** @typedef {import('./dsh-contract').HostAgent} HostAgent */
/** @typedef {import('./dsh-contract').InboxTarget} InboxTarget */
/** @typedef {import('./dsh-contract').InboxMessage} InboxMessage */
/** @typedef {import('./dsh-contract').SessionEvent} SessionEvent */

/** @type {readonly InboxTarget[]} */
const targets = ['next-step', 'next-turn'];
const stopTimeout = 8_000;
const processStartedAt = performance.timeOrigin;
const offset = z.number().int().nonnegative();
const target = z.enum(['next-step', 'next-turn']);
const message = z.object({
  role: z.literal('user'),
  id: z.string().min(1),
  source: z.object({ kind: z.literal('user'), rpcId: z.string().min(1) }).passthrough(),
  content: z.array(z.object({ type: z.literal('text'), text: z.string() }).passthrough()).min(1),
}).passthrough();
const row = z.object({
  target,
  message,
  restored: z.boolean(),
  restoreAfter: offset.optional(),
  restoreHost: z.number().optional(),
});
const operation = z.object({
  id: z.uuid(),
  draft: z.string(),
  turnStart: offset,
  turn: offset,
  baseSeq: offset,
  deadline: offset,
  held: z.boolean(),
  holdAfter: offset.optional(),
  urgent: message.optional(),
  submitAfter: offset.optional(),
  submitHost: z.number().optional(),
  rows: z.array(row),
});
export const stagingDomain = defineDomain({
  // Keep the existing storage domain so pending operations survive the rename.
  name: 'whale_express_staging',
  layout: 'per-record',
  version: 1,
  tables: { operations: domainTable(operation) },
});

const common = { sessionId: z.string().min(1) };
export const stagingRequest = z.discriminatedUnion('kind', [
  z.object({ ...common, kind: z.literal('status') }),
  z.object({ ...common, kind: z.literal('stage'), operationId: z.uuid(), draft: z.string().refine(value => /\S/u.test(value)),
    turnStart: offset, queueRevision: offset, pendingIds: z.object({ 'next-step': z.array(z.string()), 'next-turn': z.array(z.string()) }) }),
  z.object({ ...common, kind: z.literal('send'), operationId: z.uuid(), hostStartedAt: z.number() }),
  z.object({ ...common, kind: z.literal('restore'), operationId: z.uuid(), messageId: z.string().min(1), hostStartedAt: z.number() }),
]);

/** @typedef {z.infer<typeof operation>} Operation */
/** @typedef {z.infer<typeof stagingRequest>} StagingRequest */
/** @typedef {{ id: string, target: InboxTarget, text: string, status: 'held'|'queued'|'claimed'|'written'|'unknown'|'restored', canRestore: boolean }} RowStatus */
/** @typedef {{ id: string, draft: string, hostStartedAt: number, stop: 'waiting'|'stopped'|'interrupted'|'unknown', phase: 'preparing'|'held'|'manual'|'sending'|'sent', urgent: 'draft'|'unknown'|'queued'|'written', canSend: boolean, complete: boolean, rows: RowStatus[] }} StagingStatus */
/** @typedef {{ kind:'status', operation?: StagingStatus, reason?: string } | { kind:'unavailable' }} StagingResult */
/** @typedef {{ get(key: string): Operation | undefined, put(key: string, value: Operation): Promise<void> }} StagingTable */

/** @param {HostAgent} agent @param {InboxTarget} name */
function pending(agent, name) {
  return name === 'next-step' ? agent.inbox.nextStep : agent.inbox.nextTurn;
}

/** @param {InboxMessage} item */
function isOwnText(item) {
  return message.safeParse(item).success && !('principal' in item.source);
}

/** @param {HostAgent} agent @param {number} from */
async function readCut(agent, from) {
  const end = agent.session.seq;
  if (from < agent.session.inheritedEventCount || from > end) return;
  const events = await agent.session.readEvents(from, end);
  if (end !== agent.session.seq || events.length !== end - from
    || events.some((event, index) => event.seq !== from + index)) return;
  return { end, events };
}

/** @param {readonly (InboxMessage | z.infer<typeof message>)[]} queue @param {readonly string[]} ids */
function matchesIds(queue, ids) {
  return queue.length === ids.length && queue.every((item, index) => item.id === ids[index]);
}

/** @param {HostAgent} agent @param {Operation} op @param {readonly SessionEvent[]} events */
function evidence(agent, op, events) {
  /** @type {Set<string>} */
  const written = new Set();
  /** @type {Map<string, number>} */
  const claimed = new Map();
  /** @type {Map<string, SessionEvent>} */
  const inserted = new Map();
  /** @type {Set<string>} */
  const restored = new Set();
  const waiting = new Map(op.rows.filter(item => item.restoreAfter !== undefined).map(item => [item.message.id, item]));
  /** @type {Record<InboxTarget, string[]>} */
  const queues = { 'next-step': [], 'next-turn': [] };
  for (const { target, message } of op.rows) queues[target].push(message.id);
  for (const event of events) {
    const data = event.data;
    if (event.type === 'user/message' && data.id !== undefined) written.add(data.id);
    if (event.seq < op.baseSeq || event.type !== 'agent/inbox/spliced'
      || data.target === undefined || data.start === undefined) continue;
    const additions = data.inserted ?? [];
    const removed = queues[data.target].splice(data.start, data.removedCount ?? 0, ...additions.map(item => item.id));
    if (data.outcome !== 'canceled') for (const id of removed) claimed.set(id, event.seq);
    for (const item of additions) {
      inserted.set(item.id, event);
      const attempt = waiting.get(item.id);
      if (attempt?.restoreAfter !== undefined && event.seq >= attempt.restoreAfter && data.target === attempt.target
        && item.source.rpcId === attempt.message.source.rpcId) restored.add(item.id);
    }
  }
  const stopOutcome = events.find(event => event.type === 'turn/end' && event.seq > op.turnStart
    && event.data.turn === op.turn)?.data.reason?.kind;
  const lastTurn = events.findLast(event => event.type === 'turn/end' || event.type === 'turn/start');
  const urgentEnd = op.urgent === undefined ? undefined : events.find(event => event.type === 'user/message' && event.data.id === op.urgent?.id);
  const urgentTurn = urgentEnd === undefined ? undefined
    : events.findLast(event => event.type === 'turn/start' && event.seq < urgentEnd.seq)?.data.turn;
  const urgentDone = urgentEnd !== undefined && urgentTurn !== undefined && events.some(event => event.type === 'turn/end'
    && event.seq > urgentEnd.seq && event.data.turn === urgentTurn);
  const live = new Set(targets.flatMap(name => pending(agent, name).map(item => item.id)));
  const lastActivity = events.findLast(({ type }) => type === 'agent/inbox/spliced' || type === 'turn/start'
    || type === 'turn/end' || type === 'step/start' || type === 'user/message')?.seq ?? -1;
  return { written, claimed, inserted, restored, stopOutcome, lastTurn, urgentDone, live, lastActivity, end: agent.session.seq };
}

/** @param {ReturnType<typeof evidence> | undefined} facts @param {number | undefined} after @param {number | undefined} host */
function stillUnappliedOnRestart(facts, after, host) {
  // Only an earlier process and a fully reconciled log with no activity after the flushed cut
  // can turn an interrupted intent back into an explicit action. Connection loss alone cannot.
  return facts !== undefined && after !== undefined && host !== undefined && host !== processStartedAt
    && facts.end >= after && facts.lastActivity < after;
}

/** @param {Operation} op @param {ReturnType<typeof evidence> | undefined} facts @param {HostAgent | undefined} agent @param {boolean} busy */
function describe(op, facts, agent, busy) {
  /** @type {StagingStatus['stop']} */
  const stop = facts?.stopOutcome === 'aborted' ? 'stopped' : facts?.stopOutcome === 'interrupted' ? 'interrupted'
    : Date.now() >= op.deadline || facts === undefined ? 'unknown' : 'waiting';
  const stopVerified = stop === 'stopped' || stop === 'interrupted';
  /** @type {StagingStatus['urgent']} */
  const urgent = op.urgent === undefined || stillUnappliedOnRestart(facts, op.submitAfter, op.submitHost) ? 'draft'
    : facts?.written.has(op.urgent.id) ? 'written' : facts?.live.has(op.urgent.id) ? 'queued' : 'unknown';
  const changed = facts === undefined || op.rows.some(({ message, restored, restoreAfter }) => !restored && restoreAfter === undefined
    && (facts.live.has(message.id) || facts.written.has(message.id)
      || (facts.inserted.get(message.id)?.seq ?? -1) > (op.holdAfter ?? -1)));
  const idle = agent?.status === 'idle';
  const restoreAllowed = !busy && idle && op.held && facts !== undefined && stopVerified
    && (urgent === 'draft' || facts.urgentDone
      || (op.urgent !== undefined && !facts.live.has(op.urgent.id) && urgent === 'unknown'));
  /** @type {RowStatus[]} */
  const rows = op.rows.map((item, index) => {
    const id = item.message.id;
    const restored = item.restored || facts?.restored.has(id) === true;
    const claim = facts?.claimed.get(id);
    const stillClaimed = claim !== undefined && facts?.lastTurn?.type === 'turn/start' && claim > facts.lastTurn.seq;
    const held = op.held && !changed && !restored && (item.restoreAfter === undefined
      || stillUnappliedOnRestart(facts, item.restoreAfter, item.restoreHost));
    /** @type {RowStatus['status']} */
    const status = facts?.written.has(id) ? 'written' : facts?.live.has(id) ? restored ? 'restored' : 'queued'
      : stillClaimed ? 'claimed' : held ? 'held' : 'unknown';
    const prior = op.rows.slice(0, index).some(previous => previous.target === item.target && !previous.restored
      && facts?.restored.has(previous.message.id) !== true);
    return { id, target: item.target, text: item.message.content.map(part => part.text).join('\n'), status,
      canRestore: restoreAllowed && status === 'held' && !prior };
  });
  const complete = op.rows.every((item, index) => (item.restored || item.restoreAfter !== undefined)
    && (rows[index].status === 'restored' || rows[index].status === 'written'));
  /** @type {StagingStatus['phase']} */
  const phase = op.held && !changed ? urgent === 'draft' ? 'held' : urgent === 'written' ? 'sent' : 'sending'
    : busy ? 'preparing' : 'manual';
  const canSend = !busy && phase === 'held' && idle && stopVerified
    && facts?.lastTurn?.type === 'turn/end' && facts.lastTurn.data.turn === op.turn
    && facts.live.size === 0 && op.rows.every(item => !item.restored && item.restoreAfter === undefined);
  /** @type {StagingStatus} */
  const status = { id: op.id, draft: op.draft, hostStartedAt: processStartedAt, stop, phase, urgent, canSend, complete, rows };
  return status;
}

/** @param {HostContext} ctx */
export function createUrgentStaging(ctx) {
  /** @type {StagingTable | undefined} */
  let table;
  /** @type {(() => Promise<void>) | undefined} */
  let closeDomain;
  /** @type {'loading'|'ready'|'unavailable'} */
  let storage = ctx.storageDomain === undefined || ctx.sessions === undefined ? 'unavailable' : 'loading';
  /** @type {Set<string>} */
  const active = new Set();
  const ready = storage === 'loading' ? ctx.storageDomain?.open(stagingDomain).then(handle => {
    table = handle.table('operations');
    closeDomain = () => handle.close();
    storage = 'ready';
  }, () => { storage = 'unavailable'; }) : undefined;

  /** @param {string} sessionId @param {HostAgent} agent @param {number} end @param {AbortSignal} signal */
  const current = (sessionId, agent, end, signal) => !signal.aborted
    && ctx.agents.get(sessionId) === agent && agent.session.seq === end;

  /** @param {string} sessionId @param {Operation | undefined} op @param {HostAgent | undefined} agent @returns {Promise<StagingResult>} */
  async function status(sessionId, op, agent) {
    if (op === undefined) return { kind: 'status' };
    const cut = agent === undefined ? undefined : await readCut(agent, op.turnStart);
    const facts = agent !== undefined && cut !== undefined && ctx.agents.get(sessionId) === agent
      ? evidence(agent, op, cut.events) : undefined;
    return { kind: 'status', operation: describe(op, facts, agent, active.has(sessionId)) };
  }

  /** @param {Extract<StagingRequest,{kind:'stage'}>} request @param {HostAgent} agent @param {StagingTable} store @param {AbortSignal} signal */
  async function stage(request, agent, store, signal) {
    const { sessionId, turnStart, queueRevision, pendingIds } = request;
    const cut = await readCut(agent, Math.min(turnStart, queueRevision + 1));
    const lastTurn = cut?.events.findLast(event => event.type === 'turn/start' || event.type === 'turn/end');
    if (cut === undefined || !current(sessionId, agent, cut.end, signal)
      || lastTurn?.type !== 'turn/start' || lastTurn.seq !== turnStart || lastTurn.data.turn === undefined
      || agent.status !== 'running' || queueRevision >= cut.end
      || cut.events.some(event => event.seq > queueRevision && event.type === 'agent/inbox/spliced')
      || targets.some(name => !matchesIds(pending(agent, name), pendingIds[name]))) return '队列或前台已变化，请人工核对。';
    const originals = targets.flatMap(name => pending(agent, name).map(item => ({ name, item })));
    if (!originals.length || originals.some(({ item }) => !isOwnText(item))) {
      return '暂存仅支持当前队列中的本人纯文本消息，请人工核对。';
    }
    /** @type {Operation} */
    const op = { id: request.operationId, draft: request.draft, turnStart, turn: lastTurn.data.turn,
      baseSeq: cut.end, deadline: Date.now() + stopTimeout, held: false,
      rows: originals.map(({ name, item }) => ({ target: name, message: message.parse(item), restored: false })) };
    await store.put(sessionId, op);
    if (!current(sessionId, agent, cut.end, signal) || agent.status !== 'running') return '准备期间宿主状态变化，旧信去向需人工核对。';

    // The live driver cannot advance across these synchronous calls. Recheck each target after observer notifications.
    let end = cut.end;
    for (const name of targets) {
      const ids = pendingIds[name];
      if (!ids.length) continue;
      if (!current(sessionId, agent, end, signal) || !matchesIds(pending(agent, name), ids)) return '部分暂存结果待人工核对。';
      const removed = agent.inbox.splice?.(name, 0, ids.length, []);
      if (removed === undefined || !matchesIds(removed, ids)) return '部分暂存结果待人工核对。';
      end++;
    }
    if (agent.session.seq !== end || ctx.agents.get(sessionId) !== agent
      || targets.some(name => pending(agent, name).some(item => op.rows.some(saved => saved.message.id === item.id)))) {
      return '部分暂存结果待人工核对。';
    }
    // Once the splices commit, finish the checkpoint even if the requesting browser disconnects.
    agent.cancel({ kind: 'user' }, { keepInbox: true });
    if (!(await ctx.sessions?.flush(agent.session))) return '宿主未确认暂存落盘，请人工核对。';
    await store.put(sessionId, { ...op, held: true, holdAfter: end - 1 });
  }

  /** @param {string} sessionId @param {HostAgent} agent @param {StagingTable} store @param {Operation} op @param {AbortSignal} signal */
  async function send(sessionId, agent, store, op, signal) {
    const cut = await readCut(agent, agent.session.inheritedEventCount);
    if (cut === undefined || !current(sessionId, agent, cut.end, signal)
      || !describe(op, evidence(agent, op, cut.events), agent, false).canSend) return '暂存或停止仍待核实，紧急稿已保留。';
    if (cut.events.some(({ type, data }) => (type === 'user/message' && data.source?.rpcId === op.id)
      || (type === 'agent/inbox/spliced' && data.inserted?.some(item => item.source.rpcId === op.id)))) {
      return '原提交已在宿主日志中，紧急稿不重复投递。';
    }
    if (!(await ctx.sessions?.flush(agent.session)) || !current(sessionId, agent, cut.end, signal)) {
      return '投递前的宿主状态没有确认，紧急稿已保留。';
    }
    const urgent = op.urgent ?? { id: crypto.randomUUID(), role: /** @type {const} */ ('user'),
      source: { kind: /** @type {const} */ ('user'), rpcId: op.id }, content: [{ type: /** @type {const} */ ('text'), text: op.draft }] };
    await store.put(sessionId, { ...op, urgent, submitAfter: cut.end, submitHost: processStartedAt });
    if (!current(sessionId, agent, cut.end, signal) || agent.status !== 'idle'
      || targets.some(name => pending(agent, name).length > 0)) return '投递条件变化，原稿待核实。';
    // The pre-recorded identity survives restart; any native admission prevents a repeat follow-up.
    agent.followup(urgent);
    if (!(await ctx.sessions?.flush(agent.session))) return '投递落盘结果待核实。';
  }

  /** @param {string} sessionId @param {HostAgent} agent @param {StagingTable} store @param {Operation} op @param {string} messageId @param {AbortSignal} signal */
  async function restore(sessionId, agent, store, op, messageId, signal) {
    const selected = op.rows.find(item => item.message.id === messageId);
    if (selected === undefined) return '旧信状态待人工核对。';
    return await agent.runMaintenance(async maintenance => {
      const cut = await readCut(agent, op.turnStart);
      if (cut === undefined || !current(sessionId, agent, cut.end, signal) || maintenance.aborted) {
        return '旧信状态变化，请人工核对。';
      }
      const facts = evidence(agent, op, cut.events);
      if (!describe(op, facts, agent, false).rows.some(item => item.id === messageId && item.canRestore)
        || !(await ctx.sessions?.flush(agent.session)) || !current(sessionId, agent, cut.end, signal) || maintenance.aborted) {
        return '旧信状态变化，请人工核对。';
      }
      const rows = op.rows.map(item => item === selected ? { ...item, restoreAfter: cut.end, restoreHost: processStartedAt } : item);
      await store.put(sessionId, { ...op, rows });
      if (!current(sessionId, agent, cut.end, signal) || maintenance.aborted) return '恢复结果待人工核对。';

      // Keep earlier restored rows ahead of this row and preserve the original target.
      const prior = new Set(op.rows.filter(item => item.target === selected.target
        && (item.restored || facts.restored.has(item.message.id))).map(item => item.message.id));
      const queue = pending(agent, selected.target);
      const index = queue.findLastIndex(item => prior.has(item.id)) + 1;
      agent.inbox.splice?.(selected.target, index, 0, [selected.message]);
      if (!(await ctx.sessions?.flush(agent.session))) return '恢复落盘结果待核实。';
      if (!pending(agent, selected.target).some(item => item.id === messageId)) return '恢复结果待核实。';
      await store.put(sessionId, { ...op, rows: rows.map(item => item.message.id === messageId ? { ...item, restored: true } : item) });
    });
  }

  return {
    async close() {
      await ready;
      await closeDomain?.();
    },
    /** @param {string} sessionId @param {string} requestId */
    blocksLegacySend(sessionId, requestId) {
      const prior = table?.get(sessionId);
      return storage === 'loading' || active.has(sessionId) || prior?.id === requestId;
    },
    /** @param {StagingRequest} request @param {AbortSignal} signal @returns {Promise<StagingResult>} */
    async handle(request, signal) {
      await ready;
      const { sessionId } = request;
      const store = table;
      const agent = ctx.agents.get(sessionId);
      if (storage !== 'ready' || store === undefined || agent?.session.header.origin === 'subagent') return { kind: 'unavailable' };
      const op = store.get(sessionId);
      if (request.kind === 'status' || active.has(sessionId)) return await status(sessionId, op, agent);
      if ((request.kind === 'send' || request.kind === 'restore') && request.hostStartedAt !== processStartedAt) {
        const prior = await status(sessionId, op, agent);
        return prior.kind === 'status' ? { ...prior, reason: '宿主已重启，请核对状态后重新确认。' } : prior;
      }
      if (agent === undefined || typeof agent.inbox.splice !== 'function' || typeof agent.runMaintenance !== 'function'
        || typeof agent.cancel !== 'function') return { kind: 'unavailable' };

      active.add(sessionId);
      /** @type {string | undefined} */
      let reason;
      try {
        if (request.kind === 'stage') {
          const prior = op === undefined ? undefined : await status(sessionId, op, agent);
          const replaceable = op === undefined || (op.id !== request.operationId
            && prior?.kind === 'status' && prior.operation?.complete === true);
          if (replaceable) reason = await stage(request, agent, store, signal);
        } else if (op?.id === request.operationId) {
          if (request.kind === 'send') reason = await send(sessionId, agent, store, op, signal);
          if (request.kind === 'restore') reason = await restore(sessionId, agent, store, op, request.messageId, signal);
        }
      } catch {
        reason = '宿主操作结果待核实。请核对原队列和已保留的草稿。';
      } finally {
        active.delete(sessionId);
      }
      const result = await status(sessionId, store.get(sessionId), ctx.agents.get(sessionId));
      return result.kind === 'status' ? { ...result, reason } : result;
    },
  };
}
