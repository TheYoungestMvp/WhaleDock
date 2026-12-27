// DSH's Web loader supplies its shared React runtime to this factory.
window.__ModuleLoader__.load({
  id: 'whale-express',
  factory(loadModule) {
    const { createElement, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } = loadModule('react');

    /** @typedef {import('./dsh-contract').Observable<import('./dsh-contract').SessionSnapshot>} SessionSource */
    /** @typedef {import('./dsh-contract').Observable<import('./dsh-contract').InputState>} InputSource */
    /** @typedef {import('./dsh-contract').PendingSubmission} PendingSubmission */
    /** @typedef {import('./dsh-contract').SessionEvent} SessionEvent */
    /** @typedef {import('./dsh-contract').ClientContext} ClientContext */
    /** @typedef {{ responseAt?: number, bodyAt?: number, atSettlement?: boolean }} OutputTimes */
    /** @typedef {keyof typeof failureGuidance} FailureKind */
    /** @typedef {OutputTimes & { startObservedMs?: number, outcome: 'running' | 'finished' | 'failed' | 'stopped' | 'unknown', failure?: FailureKind }} AttemptTiming */
    /** @typedef {AttemptTiming & { id?: string, anchor?: number, settlementSeq?: number }} Attempt */
    /** @typedef {{ turn: number, step: number, attempts: Attempt[], closed: boolean }} Step */
    /** @typedef {{ acceptedAt?: number, turn?: number, step?: number, attempts: AttemptTiming[], unavailable: boolean, closed: boolean }} Timing */
    /** @typedef {{ stage: 'submitting' | 'unconfirmed' } | { stage: 'accepted', evidence: PendingSubmission, waiting: boolean, timing?: Timing } | null} Receipt */
    /** @typedef {{ turn: number, step?: number, waitingAt: number, bodyAttempt?: string, settledBody: boolean, steeringUntil?: number, tools: Map<string, number> }} OceanTask */
    /** @typedef {{ expanded: boolean, celebrating: boolean, height: number }} OceanSnapshot */
    /** @type {OceanSnapshot} */
    const initialOcean = { expanded: false, celebrating: false, height: 120 };
    const minOceanHeight = 64;
    const maxOceanHeight = 300;
    const transcriptReserve = 120;
    const waitToExpand = 3000;
    const celebrationDuration = 5000;
    const typingPause = 1500;
    const minimalPreference = 'whale-express:minimal';

    /** @param {unknown} value */
    const nonEmpty = value => typeof value === 'string' && /\S/u.test(value);

    /** @param {import('./dsh-contract').ModelChunk} chunk */
    function hasBody(chunk) {
      return (chunk.type === 'text-delta' && nonEmpty(chunk.text))
        || (chunk.type === 'block-end' && chunk.block?.type === 'text' && nonEmpty(chunk.block.text));
    }

    /** @param {OutputTimes} times @param {import('./dsh-contract').ModelChunk} chunk @param {number} at @param {boolean} visible */
    function recordOutput(times, chunk, at, visible) {
      if (!Number.isSafeInteger(at)) return;
      const block = chunk.type === 'block-end' ? chunk.block : undefined;
      const body = hasBody(chunk);
      const output = body || (chunk.type === 'reasoning-delta' && nonEmpty(chunk.text))
        || (chunk.type === 'tool-call-delta' && (nonEmpty(chunk.name)
          || (nonEmpty(chunk.id) && nonEmpty(chunk.argumentsDelta))))
        || (block?.type === 'reasoning' && nonEmpty(block.text))
        || (block?.type === 'tool-call' && nonEmpty(block.name));
      if (output) times.responseAt ??= at;
      if (body && visible) times.bodyAt ??= at;
    }

    /** @param {OutputTimes} times @param {readonly import('./dsh-contract').StreamRecord[]} stream @param {boolean} visible */
    function readOutput(times, stream, visible) {
      for (const record of stream) {
        if (times.responseAt !== undefined && (!visible || times.bodyAt !== undefined)) break;
        if (record.type === 'chunk') {
          recordOutput(times, record.chunk, record.time, visible);
          continue;
        }
        if (record.type === 'tool-call-chunks' && nonEmpty(record.name)) {
          times.responseAt ??= record.time0;
        }
        const pieces = record.type === 'tool-call-chunks' ? record.args : record.texts;
        const first = pieces.findIndex(nonEmpty);
        if (first < 0) continue;
        let at = record.time0;
        for (let index = 0; index < first; index++) at += record.dt[index];
        if (!Number.isSafeInteger(at)) continue;
        times.responseAt ??= at;
        if (visible && record.type === 'text-chunks') times.bodyAt ??= at;
      }
    }

    const failureGuidance = {
      credentials: { title: '凭据验证失败', guidance: '请在 DSH 模型设置中检查当前服务的 API Key 或登录状态。' },
      access: { title: '模型服务拒绝访问', guidance: '请检查当前凭据是否有权使用所选模型。' },
      proxy: { title: '代理需要认证', guidance: '请检查代理设置及其认证信息。' },
      network: { title: '模型请求遇到网络错误', guidance: '请检查网络连接与模型服务地址。' },
      rateLimit: { title: '模型服务限流', guidance: '请稍后重试，或检查服务的请求频率限制。' },
      quota: { title: '模型服务额度不足', guidance: '请检查当前服务的余额或账户额度。' },
      timeout: { title: '模型请求超时', guidance: '原因未确认。' },
      unknown: { title: '模型请求失败', guidance: '原因未确认。' },
    };

    /** @param {import('./dsh-contract').ModelFailure | undefined} failure @returns {FailureKind} */
    function classifyFailure(failure) {
      const { code, status } = failure ?? {};
      // Use only structured facts. Provider messages may contain credentials.
      if (code === 'TIMEOUT' || status === 408 || status === 504) return 'timeout';
      if (status === 407) return 'proxy';
      if (status === 401 || code === 'MISSING_CREDENTIAL' || code === 'INVALID_CREDENTIAL'
        || code === 'ACCOUNT_SIGN_IN_REQUIRED' || code === 'ACCOUNT_TOKEN_INVALID') return 'credentials';
      if (status === 403) return 'access';
      if (code === 'AUTH') return 'credentials';
      if (status === 402 || code === 'QUOTA' || code === 'ACCOUNT_QUOTA') return 'quota';
      if (status === 429 || code === 'RATE_LIMIT') return 'rateLimit';
      if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'ENETUNREACH' || code === 'EHOSTUNREACH') return 'network';
      return 'unknown';
    }

    /** @param {SessionEvent} event @returns {AttemptTiming} */
    function settledTiming(event) {
      const { stream, message, interrupted } = event.data;
      const visible = event.type === 'assistant/message';
      const finish = stream?.findLast(record => record.type === 'chunk' && record.chunk.type === 'finish');
      const reason = finish?.type === 'chunk' ? finish.chunk.reason : undefined;
      // DSH settles a completed reply as assistant/message and interrupted replies carry a flag.
      /** @type {AttemptTiming['outcome']} */
      let outcome = visible ? 'finished' : 'unknown';
      if (interrupted || reason?.kind === 'aborted') outcome = 'stopped';
      else if (reason?.kind === 'error') outcome = 'failed';
      /** @type {AttemptTiming} */
      const timing = { outcome, failure: outcome === 'failed' ? classifyFailure(reason?.failure) : undefined };
      readOutput(timing, stream ?? [], visible);
      if (visible && timing.bodyAt === undefined && Number.isSafeInteger(event.time)) {
        for (const block of message?.content ?? []) {
          const body = block.type === 'text' && nonEmpty(block.text);
          if (body || (block.type === 'reasoning' && nonEmpty(block.text))
            || (block.type === 'tool-call' && nonEmpty(block.name))) {
            if (timing.responseAt === undefined) {
              timing.responseAt = event.time;
              timing.atSettlement = true;
            }
            if (body) {
              timing.bodyAt = event.time;
              timing.atSettlement = true;
              break;
            }
          }
        }
      }
      return timing;
    }

    /** @param {ClientContext} ctx @param {import('./dsh-contract').SessionAddress} address @param {() => void} changed */
    function followRequest(ctx, address, changed) {
      const submittedAt = performance.now();
      /** @type {Map<string, number>} */
      const acceptedTimes = new Map();
      /** @type {Map<string, { step: Step, seq: number }>} */
      const admitted = new Map();
      /** @type {Map<string, Step>} */
      const steps = new Map();
      /** @type {Map<number, AttemptTiming>} */
      const pendingSettlements = new Map();
      /** @type {Step | undefined} */
      let openStep;
      /** @type {{ step: Step, attempt: Attempt } | undefined} */
      let live;
      /** @type {string | undefined} */
      let requestId;
      /** @type {AbortController | undefined} */
      let reader;
      let unavailable = false;
      let closed = false;
      let disposed = false;
      let replayFrom = Infinity;

      const selected = () => requestId === undefined ? undefined : admitted.get(requestId)?.step;

      /** @param {number | undefined} turn @param {number | undefined} step */
      const findStep = (turn, step) => steps.get(`${turn}:${step}`);

      function finishIfDone() {
        if (!closed && selected()?.closed) {
          closed = true;
          reader?.abort();
          disconnect();
        }
      }

      function markStreamLost() {
        if (live !== undefined) live.attempt.outcome = 'unknown';
        live = undefined;
      }

      /** @param {Step} step @param {Attempt} attempt @param {number} seq @param {AttemptTiming} timing */
      function settle(step, attempt, seq, timing) {
        const duplicate = step.attempts.find(other => other !== attempt && other.settlementSeq === seq);
        if (duplicate !== undefined) step.attempts.splice(step.attempts.indexOf(duplicate), 1);
        attempt.settlementSeq = seq;
        // A complete Host settlement can supply earlier output missed by the browser.
        attempt.responseAt = timing.responseAt === undefined || attempt.responseAt === undefined
          ? timing.responseAt ?? attempt.responseAt : Math.min(attempt.responseAt, timing.responseAt);
        attempt.bodyAt = timing.bodyAt === undefined || attempt.bodyAt === undefined
          ? timing.bodyAt ?? attempt.bodyAt : Math.min(attempt.bodyAt, timing.bodyAt);
        attempt.atSettlement = timing.atSettlement;
        attempt.outcome = timing.outcome;
        attempt.failure = timing.failure;
      }

      /** @param {SessionEvent} event @param {boolean} replay @param {boolean} [canReadAdmission] */
      function durable(event, replay, canReadAdmission = true) {
        const { type, seq, time, data } = event;
        if (type === 'agent/inbox/spliced' && canReadAdmission && Number.isSafeInteger(time)) {
          for (const message of data.inserted ?? []) {
            const { source } = message;
            if (source?.kind === 'user' && source.rpcId !== undefined
              && !acceptedTimes.has(source.rpcId)) acceptedTimes.set(source.rpcId, time);
          }
        } else if (type === 'step/start' && data.turn !== undefined && data.step !== undefined) {
          openStep = findStep(data.turn, data.step)
            ?? { turn: data.turn, step: data.step, attempts: [], closed: false };
          steps.set(`${data.turn}:${data.step}`, openStep);
        } else if (type === 'user/message' && event.surfaceOp === 'append' && openStep !== undefined) {
          const source = data.source;
          if (source?.kind === 'user' && source.rpcId !== undefined && !admitted.has(source.rpcId)) {
            admitted.set(source.rpcId, { step: openStep, seq });
          }
        } else if (type === 'step/end' || type === 'turn/end') {
          const step = type === 'step/end' ? findStep(data.turn, data.step) : openStep;
          if (step?.turn === data.turn && step !== undefined) {
            step.closed = true;
            if (openStep === step) openStep = undefined;
          }
        } else if (type === 'assistant/attempt' || (type === 'assistant/message' && event.surfaceOp === 'append')) {
          const step = findStep(data.turn, data.step);
          if (step === undefined || step.attempts.some(attempt => attempt.settlementSeq === seq)) return;
          const timing = settledTiming(event);
          if (!replay && live?.step === step && seq > (live.attempt.anchor ?? -1)) {
            pendingSettlements.set(seq, timing);
          } else if (replay) {
            const candidates = step.attempts.filter(attempt => attempt.settlementSeq === undefined
              && attempt.anchor !== undefined && replayFrom <= attempt.anchor + 1 && attempt.anchor < seq);
            const [attempt, extra] = candidates;
            if (attempt !== undefined && extra === undefined) settle(step, attempt, seq, timing);
            else step.attempts.push({ ...timing, settlementSeq: seq });
          } else {
            step.attempts.push({ ...timing, settlementSeq: seq });
          }
        }
      }

      /** @param {import('./dsh-contract').AttemptOpening} opening @param {boolean} observed */
      function start(opening, observed) {
        const step = findStep(opening.turn, opening.step);
        if (step === undefined || step.closed) return;
        const same = step.attempts.find(attempt => attempt.id === opening.attemptId && attempt.anchor === opening.startedAfterSeq);
        /** @type {Attempt} */
        const attempt = same ?? {
          id: opening.attemptId,
          anchor: opening.startedAfterSeq,
          startObservedMs: observed ? performance.now() - submittedAt : undefined,
          outcome: 'running',
        };
        if (same === undefined) step.attempts.push(attempt);
        attempt.outcome = 'running';
        live = { step, attempt };
      }

      /** @param {import('./dsh-contract').FollowFrame} frame */
      function consume(frame) {
        if (frame.type === 'snapshot') {
          openStep = undefined;
          pendingSettlements.clear();
          replayFrom = frame.records[0]?.event.seq ?? Infinity;
          // A truncated page can begin with a requeue instead of original admission.
          for (const { event } of frame.records) durable(event, true, !frame.hasMore);
          const opening = frame.assistantStream?.activeAttempt;
          if (opening !== undefined) {
            start(opening, false);
            if (live !== undefined) readOutput(live.attempt, opening.stream, true);
          }
          unavailable = frame.assistantStream === undefined;
        } else if (frame.type === 'event') {
          durable(frame.event, false);
        } else {
          const signal = frame.frame;
          if (signal.type === 'start') {
            start(signal, true);
          } else if (live?.attempt.id === signal.attemptId && live !== undefined) {
            if (signal.type === 'chunk') {
              const before = live.attempt.responseAt;
              const bodyBefore = live.attempt.bodyAt;
              recordOutput(live.attempt, signal.chunk, signal.time, true);
              if (before === live.attempt.responseAt && bodyBefore === live.attempt.bodyAt) return;
            } else {
              const { outcome } = signal;
              live.attempt.outcome = 'unknown';
              if (outcome.kind === 'committed') {
                const timing = pendingSettlements.get(outcome.seq);
                if (timing !== undefined) {
                  settle(live.step, live.attempt, outcome.seq, timing);
                  pendingSettlements.delete(outcome.seq);
                }
              }
              live = undefined;
            }
          }
        }
        finishIfDone();
        changed();
      }

      async function connect() {
        if (closed || disposed) return;
        reader?.abort();
        markStreamLost();
        const controller = new AbortController();
        reader = controller;
        try {
          for await (const frame of ctx.remote.session.follow({
            address, assistantStream: true,
            maxMessages: 40, turnWindow: { minMessages: 1, minTurns: 2 },
          }, controller.signal)) {
            if (controller.signal.aborted) break;
            consume(frame);
          }
        } catch {
          // Access and connection failures leave the last verified evidence in place.
        } finally {
          if (!controller.signal.aborted) {
            unavailable = true;
            markStreamLost();
            changed();
          }
        }
      }

      const disconnect = ctx.on('connection/reset', () => { void connect(); });
      void connect();
      return {
        /** @param {string} id */
        track(id) {
          requestId = id;
          finishIfDone();
        },
        /** @returns {Timing} */
        snapshot() {
          const match = requestId === undefined ? undefined : admitted.get(requestId);
          const step = match?.step;
          const attempts = match === undefined ? [] : match.step.attempts.filter(attempt =>
            attempt.anchor !== undefined ? attempt.anchor >= match.seq : (attempt.settlementSeq ?? -1) > match.seq);
          return {
            acceptedAt: requestId === undefined ? undefined : acceptedTimes.get(requestId),
            turn: step?.turn,
            step: step?.step,
            attempts: attempts.map(({ id: _id, anchor: _anchor, settlementSeq: _seq, ...times }) => times),
            closed: closed || step?.closed === true,
            unavailable,
          };
        },
        dispose() {
          disposed = true;
          reader?.abort();
          disconnect();
        },
      };
    }

    /** @param {SessionSource} session @param {InputSource} input @param {ClientContext} ctx @param {string} sessionId */
    function observeReceipts(session, input, ctx, sessionId) {
      /** @type {Set<() => void>} */
      const listeners = new Set();
      /** @type {Set<string>} */
      const observedIds = new Set();
      /** @type {readonly PendingSubmission[]} */
      let previousEchoes = [];
      let wasSending = false;
      /** @type {Receipt} */
      let receipt = null;
      /** @type {ReturnType<typeof followRequest> | undefined} */
      let follower;
      let lastTiming = '';

      /** @param {Receipt} next */
      function publish(next) {
        if (next === receipt) return;
        receipt = next;
        for (const listener of listeners) listener();
      }

      function publishTiming() {
        if (receipt?.stage !== 'accepted' || follower === undefined) return;
        const timing = follower.snapshot();
        const serialized = JSON.stringify(timing);
        if (serialized === lastTiming) return;
        lastTiming = serialized;
        publish({ ...receipt, timing });
      }

      function update() {
        const snapshot = session.getSnapshot();
        const sending = input.getSnapshot().phase === 'sending';
        const turnPending = snapshot.awaitingFirstTurn || snapshot.running;
        // DSH publishes the accepted echo and settles its single in-flight
        // composer send in the same update. Other echoes may already be in view.
        const echoes = snapshot.pendingSubmissions;
        /** @type {readonly PendingSubmission[]} */
        let newlyAccepted = [];
        if (echoes !== previousEchoes) {
          newlyAccepted = echoes.filter(echo => !observedIds.has(echo.requestId));
          for (const echo of echoes) observedIds.add(echo.requestId);
          previousEchoes = echoes;
        }

        let next = receipt;
        if (sending && !wasSending) {
          follower?.dispose();
          lastTiming = '';
          follower = followRequest(ctx, snapshot.subagent?.address ?? { kind: 'session', sessionId }, publishTiming);
          next = { stage: 'submitting' };
        } else if (!sending && receipt?.stage === 'submitting') {
          const [accepted, other] = newlyAccepted;
          next = accepted === undefined || other !== undefined
            ? { stage: 'unconfirmed' }
            : {
              stage: 'accepted',
              evidence: { requestId: accepted.requestId, placement: accepted.placement },
              waiting: accepted.placement === 'transcript' && turnPending,
            };
          if (next.stage === 'accepted') follower?.track(next.evidence.requestId);
          else {
            follower?.dispose();
            follower = undefined;
          }
        } else if (receipt?.stage === 'accepted' && receipt.waiting && !turnPending) {
          next = { ...receipt, waiting: false };
        }
        wasSending = sending;
        publish(next);
        publishTiming();
      }

      const unsubscribeInput = input.subscribe(update);
      const unsubscribeSession = session.subscribe(update);
      update();
      return {
        getSnapshot: () => receipt,
        /** @param {() => void} listener */
        subscribe(listener) {
          listeners.add(listener);
          return () => { listeners.delete(listener); };
        },
        dispose() {
          unsubscribeInput();
          unsubscribeSession();
          follower?.dispose();
          listeners.clear();
        },
      };
    }

    function oceanPreferences() {
      /** @type {Set<() => void>} */
      const listeners = new Set();
      const readMinimal = () => {
        try { return localStorage.getItem(minimalPreference) === 'true'; } catch { return false; }
      };
      let state = { minimal: readMinimal(), sleeping: false };

      /** @param {typeof state} next */
      function publish(next) {
        if (next.minimal === state.minimal && next.sleeping === state.sleeping) return;
        state = next;
        for (const listener of listeners) listener();
      }

      /** @param {StorageEvent} event */
      function sync(event) {
        if (event.key === minimalPreference || event.key === null) publish({ ...state, minimal: readMinimal() });
      }

      return {
        getSnapshot: () => state,
        /** @param {() => void} listener */
        subscribe(listener) {
          if (listeners.size === 0) window.addEventListener('storage', sync);
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
            if (listeners.size === 0) window.removeEventListener('storage', sync);
          };
        },
        toggleMinimal() {
          const minimal = !state.minimal;
          try { localStorage.setItem(minimalPreference, String(minimal)); } catch { /* local preference still works */ }
          publish({ ...state, minimal });
        },
        toggleSleep: () => publish({ ...state, sleeping: !state.sleeping }),
      };
    }

    /** @param {import('./dsh-contract').SessionBinding} binding @param {InputSource} input @param {ReturnType<typeof oceanPreferences>} preferences */
    function observeOcean({ session, eventSource }, input, preferences) {
      /** @type {Set<() => void>} */
      const listeners = new Set();
      /** @type {OceanTask | undefined} */
      let task;
      /** @type {{ expanded: boolean, turn: number | undefined } | undefined} */
      let manual;
      let ocean = initialOcean;
      let height = initialOcean.height;
      let awaitingAt = 0;
      let typingUntil = 0;
      let celebrationUntil = 0;
      let views = 0;
      /** @type {(() => void) | undefined} */
      let unsubscribePreferences;
      /** @type {number | undefined} */
      let timer;
      let refreshAt = Infinity;
      let previousInput = input.getSnapshot();

      function refresh() {
        const now = Date.now();
        const { minimal, sleeping } = preferences.getSnapshot();
        let expanded = false;
        let celebrating = false;
        let nextRefresh = Infinity;

        if (views > 0 && !document.hidden && !minimal && !sleeping) {
          const typing = now < typingUntil;
          const completed = now < celebrationUntil;
          const active = session.getSnapshot().running ? task : undefined;
          const streaming = active?.bodyAttempt !== undefined;
          const body = active?.settledBody || streaming;
          const toolStarted = active?.tools.values().next().value;
          const waitingAt = body ? toolStarted : active?.waitingAt ?? (awaitingAt || undefined);
          const due = waitingAt === undefined ? Infinity : waitingAt + waitToExpand;
          const steeringUntil = active?.steeringUntil ?? 0;
          if (manual !== undefined) {
            expanded = manual.expanded;
          } else if (typing) {
            nextRefresh = typingUntil;
          } else {
            const waiting = now >= due;
            const steering = !streaming && now < steeringUntil;
            expanded = completed || waiting || steering;
            if (!waiting) nextRefresh = steering ? Math.min(due, steeringUntil) : due;
          }
          celebrating = expanded && completed && !typing;
          if (completed) nextRefresh = Math.min(nextRefresh, celebrationUntil);
        }

        if (nextRefresh !== refreshAt) {
          window.clearTimeout(timer);
          refreshAt = nextRefresh;
          if (nextRefresh < Infinity) timer = window.setTimeout(() => {
            refreshAt = Infinity;
            refresh();
          }, Math.max(0, nextRefresh - now));
        }
        if (expanded === ocean.expanded && celebrating === ocean.celebrating && height === ocean.height) return;
        ocean = { expanded, celebrating, height };
        for (const listener of listeners) listener();
      }

      /** @param {SessionEvent} event @param {boolean} replay */
      function readEvent({ type, time, data }, replay) {
        const at = Math.min(time, Date.now());
        if (data.turn !== undefined && (type === 'turn/start' || (replay && task === undefined && type === 'step/start'))) {
          if (manual?.turn !== undefined && manual.turn !== data.turn) manual = undefined;
          if (manual !== undefined) manual.turn = data.turn;
          const waitingAt = awaitingAt === 0 ? at : Math.min(at, awaitingAt);
          task = { turn: data.turn, waitingAt, settledBody: false, tools: new Map() };
          awaitingAt = 0;
          celebrationUntil = 0;
          if (type === 'turn/start') return;
        }
        if (type === 'agent/inbox/spliced' && task !== undefined && data.target === 'next-step') {
          if (data.inserted?.some(message => message.source?.kind === 'user')) task.steeringUntil = at + waitToExpand;
          else if (data.removedCount) task.steeringUntil = undefined;
          return;
        }
        if (task === undefined || task.turn !== data.turn) return;
        if (type === 'turn/end') {
          task = undefined;
          celebrationUntil = !replay && data.reason?.kind === 'completed' && manual?.expanded !== false
            ? at + celebrationDuration : 0;
          if (manual?.turn === data.turn) manual = undefined;
          return;
        }
        if (type === 'step/start') {
          if (task.step !== undefined) task.waitingAt = at;
          task.step = data.step;
          task.steeringUntil = undefined;
          task.settledBody = false;
          task.bodyAttempt = undefined;
          task.tools.clear();
        } else if (data.step === task.step) {
          if (type === 'assistant/live-chunk' && !task.settledBody && data.chunk !== undefined && hasBody(data.chunk)) {
            task.bodyAttempt = data.attemptId;
          } else if (type === 'assistant/message' && !data.interrupted) {
            task.settledBody = data.message?.content?.some(block => block.type === 'text' && nonEmpty(block.text)) === true;
          } else if (type === 'tool/call' && data.callId !== undefined) {
            task.tools.set(data.callId, at);
          } else if (type === 'tool/result' && data.message?.toolCallId !== undefined) {
            task.tools.delete(data.message.toolCallId);
          }
        }
      }

      function updateEvents() {
        const snapshot = eventSource.getSnapshot();
        const { change } = snapshot;
        if (change.kind === 'prepend') return;
        if (change.kind === 'settle-assistant') {
          if (task !== undefined && task.bodyAttempt === change.attemptId) task.bodyAttempt = undefined;
          if (change.entry !== undefined) readEvent(change.entry.event, false);
        } else if (change.kind === 'append') {
          for (const { event } of change.entries) readEvent(event, false);
        } else {
          restoreTask(snapshot.entries);
        }
        refresh();
      }

      /** @param {import('./dsh-contract').SessionEventWindow['entries']} entries */
      function restoreTask(entries) {
        const previous = task;
        task = undefined;
        const boundary = entries.findLastIndex(({ event }) => event.type === 'turn/start' || event.type === 'turn/end');
        const latest = entries[boundary]?.event;
        if (latest?.type === 'turn/end' && previous !== undefined && previous.turn === latest.data.turn) {
          task = previous;
          readEvent(latest, false);
        }
        for (const { event } of entries.slice(Math.max(0, boundary))) {
          readEvent(event, true);
        }
      }

      function updateInput() {
        const state = input.getSnapshot();
        if (state.phase === 'sending' && previousInput.phase !== 'sending') {
          typingUntil = 0;
          celebrationUntil = 0;
        } else if (previousInput.phase === 'sending' && state.phase !== 'sending') {
          const current = session.getSnapshot();
          if (manual?.expanded === false && manual.turn === undefined && !current.running && !current.awaitingFirstTurn
            && !current.pendingSubmissions.some(echo => echo.placement === 'transcript')) manual = undefined;
        } else if (state.draftRev !== previousInput.draftRev && state.phase !== 'sending') {
          typingUntil = state.draft ? Date.now() + typingPause : 0;
        }
        previousInput = state;
        updateSession();
      }

      function updateSession() {
        const { awaitingFirstTurn, running } = session.getSnapshot();
        if (awaitingFirstTurn || (!running && task === undefined && previousInput.phase === 'sending')) {
          awaitingAt ||= Date.now();
        } else if (!running && task === undefined) {
          awaitingAt = 0;
        }
        refresh();
      }

      const unsubscribeEvents = eventSource.subscribe(updateEvents);
      const unsubscribeInput = input.subscribe(updateInput);
      const unsubscribeSession = session.subscribe(updateSession);
      restoreTask(eventSource.getSnapshot().entries);
      updateSession();

      return {
        getSnapshot: () => ocean,
        /** @param {() => void} listener */
        subscribe(listener) {
          listeners.add(listener);
          return () => { listeners.delete(listener); };
        },
        mount() {
          if (views++ === 0) {
            document.addEventListener('visibilitychange', refresh);
            unsubscribePreferences = preferences.subscribe(refresh);
          }
          refresh();
          return () => {
            if (--views === 0) {
              document.removeEventListener('visibilitychange', refresh);
              unsubscribePreferences?.();
              unsubscribePreferences = undefined;
            }
            refresh();
          };
        },
        toggle() {
          const expanded = !ocean.expanded;
          const submitting = previousInput.phase === 'sending' || awaitingAt !== 0;
          if (!expanded) celebrationUntil = 0;
          manual = expanded || task !== undefined || submitting ? { expanded, turn: task?.turn } : undefined;
          refresh();
        },
        /** @param {number} nextHeight */
        resize(nextHeight) {
          height = nextHeight;
          refresh();
        },
        dispose() {
          window.clearTimeout(timer);
          document.removeEventListener('visibilitychange', refresh);
          unsubscribePreferences?.();
          unsubscribeEvents();
          unsubscribeInput();
          unsubscribeSession();
          listeners.clear();
        },
      };
    }

    /** @param {AttemptTiming} attempt */
    function lastPhase(attempt) {
      if (attempt.bodyAt !== undefined) return '正文已开始';
      if (attempt.responseAt !== undefined) return '模型服务已响应';
      return '模型调用已启动';
    }

    /** @param {Receipt} receipt */
    function labelFor(receipt) {
      if (receipt?.stage === 'submitting') return '正在提交';
      if (receipt?.stage === 'unconfirmed') return 'DSH 受理未确认，请查看会话记录';
      if (receipt?.stage === 'accepted') {
        const attempts = receipt.timing?.attempts ?? [];
        const current = attempts.at(-1);
        const attemptLabel = attempts.length > 1 ? ` · 第 ${attempts.length} 次调用` : '';
        if (current?.failure !== undefined) {
          const { title } = failureGuidance[current.failure];
          const uncertainty = current.failure === 'timeout' || current.failure === 'unknown' ? ' · 原因未确认' : '';
          return `DSH 已接收${attemptLabel} · ${title}${uncertainty} · 最后确认：${lastPhase(current)}`;
        }
        if (current?.outcome === 'stopped') return `DSH 已接收${attemptLabel} · 模型调用已停止 · 最后确认：${lastPhase(current)}`;
        if (current?.bodyAt !== undefined) return `DSH 已接收${attemptLabel} · 模型服务已响应 · 正文已开始`;
        if (current?.responseAt !== undefined) return `DSH 已接收${attemptLabel} · 模型服务已响应`;
        if (current?.outcome === 'running') return `DSH 已接收${attemptLabel} · 正在请求模型`;
        if (current !== undefined || receipt.timing?.unavailable) return `DSH 已接收${attemptLabel} · 模型回音未确认`;
        if (receipt.evidence.placement === 'queued') return 'DSH 已接收 · 下一轮';
        if (receipt.evidence.placement === 'steering') return 'DSH 已接收 · 本轮下一步';
        if (receipt.waiting) return 'DSH 已接收 · 等待模型回应';
        return 'DSH 已接收';
      }
      return '';
    }

    /** @param {number} value */
    const clock = value => new Date(value).toLocaleTimeString('zh-CN', {
      hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3, hour12: false,
    });

    /** @param {number | undefined} time @param {number | undefined} acceptedAt @param {string} missing */
    function outputTime(time, acceptedAt, missing) {
      if (time === undefined) return missing;
      if (acceptedAt === undefined || time < acceptedAt) return `${clock(time)} · 耗时不可确认`;
      return `${clock(time)} · 受理后 ${time - acceptedAt} ms`;
    }

    const attemptOutcome = {
      running: '进行中', finished: '已完成', failed: '失败',
      stopped: '已停止', unknown: '结算未确认',
    };

    /** @param {{ timing?: Timing }} props */
    function TimingDetails({ timing }) {
      const started = timing?.acceptedAt;
      return createElement('div', {
        'data-whale-timing': true,
        style: { maxHeight: 'min(10rem, 24dvh)', overflowY: 'auto' },
      },
        createElement('p', null, '回音和正文耗时从 DSH 首次确认入队起算。调用启动使用本页从原生提交起观测到的时间。'),
        createElement('p', { 'data-whale-accepted': started ?? '' },
          started === undefined ? 'DSH 已接收 · 受理时刻不可确认' : `DSH 受理 ${clock(started)}（计时起点）`),
        timing?.unavailable ? createElement('p', null, '当前无法读取模型事件，已核实的记录仍可查看。') : null,
        timing?.turn === undefined ? null : createElement('p', null, `首次写入第 ${timing.turn} 轮第 ${timing.step} 步`),
        timing?.attempts.length ? createElement('ol', null, ...timing.attempts.map((attempt, index) =>
          createElement('li', { key: index, 'data-whale-attempt': index + 1, 'data-whale-outcome': attempt.outcome },
            createElement('div', null, `第 ${index + 1} 次调用 · ${attemptOutcome[attempt.outcome]}`),
            attempt.failure === undefined ? null : createElement('p', null,
              `${failureGuidance[attempt.failure].title}。最后确认：${lastPhase(attempt)}。${failureGuidance[attempt.failure].guidance}`),
            createElement('dl', null,
              createElement('dt', null, '模型调用'),
              createElement('dd', { 'data-whale-call': attempt.startObservedMs ?? '' }, attempt.startObservedMs === undefined
                ? '启动时刻不可确认' : `本页观测到启动，提交后约 ${Math.round(attempt.startObservedMs)} ms`),
              createElement('dt', null, '模型回音'),
              createElement('dd', { 'data-whale-response': attempt.responseAt ?? '' },
                outputTime(attempt.responseAt, started, attempt.outcome === 'running' ? '等待有效输出' : '未确认')),
              createElement('dt', null, '正文开始'),
              createElement('dd', { 'data-whale-body': attempt.bodyAt ?? '' },
                outputTime(attempt.bodyAt, started, attempt.outcome === 'running' ? '等待非空正文' : '未观测到正文'))),
            attempt.atSettlement ? createElement('p', null, '部分时间取自已有输出的结算记录。') : null)))
          : createElement('p', null, timing?.closed ? '该步未取得模型调用记录。' : '等待可关联的模型调用记录。'));
    }

    const noReceipt = {
      subscribe: () => () => {},
      getSnapshot: () => null,
    };
    const noOcean = { ...noReceipt, getSnapshot: () => initialOcean };

    /** @param {{ id: string, oceanRef: { current: HTMLDivElement | null }, toggleRef: { current: HTMLButtonElement | null }, celebrating: boolean, height: number, heightLimit: number, resize: (height: number) => void }} props */
    function Ocean({ id, oceanRef, toggleRef, celebrating, height, heightLimit, resize }) {
      const drag = useRef(/** @type {{ pointer: number, y: number, height: number } | null} */ (null));
      const minimum = Math.min(minOceanHeight, Math.max(24, Math.floor(heightLimit / 2)));
      const visibleHeight = Math.min(Math.max(height, minimum), heightLimit);
      const resizable = heightLimit > minimum;

      useLayoutEffect(() => {
        const panel = oceanRef.current;
        return () => {
          if (!document.hidden && panel?.contains(document.activeElement)) toggleRef.current?.focus({ preventScroll: true });
        };
      }, [oceanRef, toggleRef]);

      /** @param {number} next */
      function resizeTo(next) {
        if (!resizable) return;
        resize(Math.min(heightLimit, Math.max(minimum, Math.round(next))));
      }

      return createElement('div', {
        id, ref: oceanRef, 'data-whale-ocean': '',
        style: {
          position: 'relative', height: visibleHeight, overflow: 'hidden', borderRadius: '0.5rem',
          color: '#e6f7fb', background: 'linear-gradient(#317d92, #164a68 65%, #123953)',
        },
      }, celebrating ? createElement('style', null,
        '@keyframes whale-express-celebrate { 50% { transform: translateY(-0.3em) rotate(-8deg); } }'
        + '@media (prefers-reduced-motion: no-preference) { [data-whale-celebration] { animation: whale-express-celebrate 650ms ease-in-out 2; } }') : null,
      createElement('div', {
        'aria-hidden': 'true',
        style: { height: '100%', display: 'grid', placeItems: 'center', fontSize: '1.85rem' },
      }, celebrating ? createElement('span', { 'data-whale-celebration': '' }, '🐋✨') : '🐋'),
      createElement('div', {
        role: 'separator', tabIndex: 0, 'aria-label': '调整海洋高度', 'aria-orientation': 'horizontal',
        'aria-valuemin': minimum, 'aria-valuemax': heightLimit, 'aria-valuenow': visibleHeight,
        style: {
          position: 'absolute', inset: '0 0 auto', height: 20, display: resizable ? 'grid' : 'none', placeItems: 'center',
          touchAction: 'none', cursor: 'ns-resize', userSelect: 'none', outlineOffset: '-2px',
        },
        /** @param {PointerEvent & { currentTarget: HTMLElement }} event */
        onPointerDown(event) {
          if (event.button !== 0 || drag.current !== null) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { pointer: event.pointerId, y: event.clientY, height: visibleHeight };
        },
        /** @param {PointerEvent} event */
        onPointerMove(event) {
          const start = drag.current;
          if (start?.pointer === event.pointerId) resizeTo(start.height + start.y - event.clientY);
        },
        /** @param {PointerEvent} event */
        onLostPointerCapture(event) {
          if (drag.current?.pointer === event.pointerId) drag.current = null;
        },
        /** @param {KeyboardEvent} event */
        onKeyDown(event) {
          switch (event.key) {
            case 'ArrowUp': resizeTo(visibleHeight + 10); break;
            case 'ArrowDown': resizeTo(visibleHeight - 10); break;
            case 'Home': resizeTo(minimum); break;
            case 'End': resizeTo(heightLimit); break;
            default: return;
          }
          event.preventDefault();
          event.stopPropagation();
        },
      }, createElement('span', {
        'aria-hidden': 'true',
        style: { width: 32, maxWidth: '80%', height: 3, borderRadius: 3, background: 'currentColor' },
      })));
    }

    const dockButtonStyle = { font: 'inherit', color: 'inherit', cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0 };
    const pressedButtonStyle = { ...dockButtonStyle, background: 'color-mix(in srgb, currentColor 14%, transparent)', borderRadius: '0.25rem' };
    /** @param {PointerEvent} event */
    const keepComposerFocus = event => event.preventDefault();

    /** @param {{ receipts?: ReturnType<typeof observeReceipts>, ocean?: ReturnType<typeof observeOcean>, preferences: ReturnType<typeof oceanPreferences> }} props */
    function ReceiptDock({ receipts, ocean, preferences }) {
      const source = receipts ?? noReceipt;
      const oceanSource = ocean ?? noOcean;
      const receipt = useSyncExternalStore(source.subscribe, source.getSnapshot);
      const { expanded, celebrating, height } = useSyncExternalStore(oceanSource.subscribe, oceanSource.getSnapshot);
      const { minimal, sleeping } = useSyncExternalStore(preferences.subscribe, preferences.getSnapshot);
      const label = receipts === undefined ? '当前会话无法读取 DSH 受理状态' : labelFor(receipt) || '小鲸快递';
      const status = celebrating ? '本轮已完成' : label;
      const dockRef = useRef(/** @type {HTMLDivElement | null} */ (null));
      const oceanRef = useRef(/** @type {HTMLDivElement | null} */ (null));
      const toggleRef = useRef(/** @type {HTMLButtonElement | null} */ (null));
      const oceanId = useId();
      const timingId = useId();
      const [timingOpen, setTimingOpen] = useState(false);
      const [heightLimit, setHeightLimit] = useState(maxOceanHeight);
      const oceanVisible = ocean !== undefined && expanded && heightLimit > 0;
      const statusWraps = receipt?.stage === 'unconfirmed' && !minimal;

      useLayoutEffect(() => ocean?.mount(), [ocean]);
      useLayoutEffect(() => { setTimingOpen(false); }, [receipts, receipt?.stage]);

      useLayoutEffect(() => {
        const root = dockRef.current;
        if (root === null || receipts === undefined) return;
        const seat = /** @type {HTMLElement | null} */ (root.closest('[data-composer-seat]'));
        const scroll = root.closest('[data-conversation-scroll]');
        const viewport = window.visualViewport;
        const draftLimitProperty = '--dsh-composer-text-max-height';
        const draftLimitStyle = seat?.style;
        const previousDraftLimit = draftLimitStyle?.getPropertyValue(draftLimitProperty) ?? '';
        const previousDraftPriority = draftLimitStyle?.getPropertyPriority(draftLimitProperty) ?? '';
        const nativeDraftLimit = seat === null ? NaN
          : Number.parseFloat(getComputedStyle(seat).getPropertyValue(draftLimitProperty));
        let appliedDraftLimit = '';

        function restoreDraftLimit() {
          if (appliedDraftLimit === '' || draftLimitStyle?.getPropertyValue(draftLimitProperty) !== appliedDraftLimit) return;
          draftLimitStyle.setProperty(draftLimitProperty, previousDraftLimit, previousDraftPriority);
          appliedDraftLimit = '';
        }

        function measure() {
          const viewportBudget = (viewport?.height ?? window.innerHeight) * 0.45;
          let nativeBudget = viewportBudget;
          if (seat !== null && scroll !== null) {
            const oceanHeight = oceanRef.current?.offsetHeight ?? 0;
            const composerBudget = scroll.clientHeight - transcriptReserve;
            const draft = seat.querySelector('[data-input-scroll]');
            const draftHeight = draft?.clientHeight ?? 0;
            const chromeHeight = seat.clientHeight - oceanHeight - draftHeight;
            const draftLimit = Math.max(64, composerBudget - chromeHeight);

            // DSH already scrolls the draft internally. Short windows need a
            // lower ceiling so a long draft leaves room for the transcript too.
            if (draftHeight > 0 && draftLimit < nativeDraftLimit) {
              const nextDraftLimit = `${draftLimit}px`;
              if (nextDraftLimit !== appliedDraftLimit) {
                draftLimitStyle?.setProperty(draftLimitProperty, nextDraftLimit);
                appliedDraftLimit = nextDraftLimit;
              }
            } else {
              restoreDraftLimit();
            }
            nativeBudget = composerBudget - (seat.clientHeight - oceanHeight);
          }
          setHeightLimit(Math.max(0, Math.floor(Math.min(maxOceanHeight, viewportBudget, nativeBudget))));
        }

        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(root);
        if (seat !== null) observer.observe(seat);
        if (scroll !== null) observer.observe(scroll);
        window.addEventListener('resize', measure);
        viewport?.addEventListener('resize', measure);
        return () => {
          observer.disconnect();
          restoreDraftLimit();
          window.removeEventListener('resize', measure);
          viewport?.removeEventListener('resize', measure);
        };
      }, [receipts]);

      return createElement('div', {
        ref: dockRef,
        'data-whale-express': receipts === undefined ? 'unavailable' : receipt?.stage ?? 'idle',
        style: {
          minWidth: 0, maxWidth: '100%', boxSizing: 'border-box',
          padding: '0.25rem 0.65rem', borderRadius: '0.65rem',
          background: 'color-mix(in srgb, currentColor 6%, transparent)', fontSize: '0.83rem',
          overflowWrap: 'anywhere',
        },
      }, createElement('div', {
        style: { display: 'flex', alignItems: 'center', gap: '0.55em', minHeight: 24, minWidth: 0 },
      }, createElement('div', {
        role: 'status', 'aria-atomic': 'true', title: status,
        style: {
          flex: '1 1 5em', minWidth: 0, whiteSpace: statusWraps ? 'normal' : 'nowrap',
          overflow: 'hidden', textOverflow: 'ellipsis',
        },
      }, status),
      receipt?.stage === 'accepted' ? createElement('button', {
        type: 'button', 'aria-expanded': timingOpen, 'aria-controls': timingOpen ? timingId : undefined,
        onClick: () => setTimingOpen(!timingOpen), onPointerDown: keepComposerFocus, style: dockButtonStyle,
      }, '本次计时') : null,
      ocean === undefined || minimal || sleeping ? null : createElement('button', {
        ref: toggleRef, type: 'button', 'aria-expanded': oceanVisible, 'aria-controls': oceanVisible ? oceanId : undefined,
        onClick: ocean.toggle, onPointerDown: keepComposerFocus, style: dockButtonStyle,
      }, expanded ? '收起海洋' : '展开海洋'),
      ocean === undefined ? null : createElement('button', {
        type: 'button', 'aria-pressed': minimal, onClick: preferences.toggleMinimal,
        onPointerDown: keepComposerFocus, style: minimal ? pressedButtonStyle : dockButtonStyle,
      }, '极简模式'),
      ocean === undefined ? null : createElement('button', {
        type: 'button', 'aria-pressed': sleeping, onClick: preferences.toggleSleep,
        onPointerDown: keepComposerFocus, style: sleeping ? pressedButtonStyle : dockButtonStyle,
      }, '临时休眠')),
      oceanVisible ? createElement(Ocean, {
        id: oceanId, oceanRef, toggleRef, celebrating, height, heightLimit, resize: ocean.resize,
      }) : null,
      receipt?.stage === 'accepted' && timingOpen ? createElement('div', { id: timingId },
        createElement('p', null, label), createElement(TimingDetails, { timing: receipt.timing })) : null);
    }

    /** @param {import('./dsh-contract').ClientContext} ctx */
    function apply(ctx) {
      const preferences = oceanPreferences();
      /** @type {Map<import('./dsh-contract').SessionBinding, { receipts: ReturnType<typeof observeReceipts>, ocean: ReturnType<typeof observeOcean>, stop: () => void }>} */
      const byBinding = new Map();

      ctx.effect(() => () => {
        for (const observer of byBinding.values()) observer.stop();
      });

      ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
        name: 'conversation.input.dock',
        id: 'whale-express',
        inject(sessionId) {
          const binding = ctx.sessions.binding(sessionId);
          if (binding === undefined) return { preferences };
          const current = byBinding.get(binding);
          if (current !== undefined) return { ...current, preferences };

          const input = ctx.conversation.input.for(binding.ctx).state;
          const receipts = observeReceipts(binding.session, input, ctx, sessionId);
          const ocean = observeOcean(binding, input, preferences);
          const stop = binding.ctx.effect(() => () => {
            receipts.dispose();
            ocean.dispose();
            byBinding.delete(binding);
          });
          byBinding.set(binding, { receipts, ocean, stop });
          return { receipts, ocean, preferences };
        },
      }, ReceiptDock));
    }

    return { inject: ['slots', 'sessions', 'conversation', 'remote', 'remote.session'], apply };
  },
});
