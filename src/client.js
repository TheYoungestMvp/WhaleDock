// DSH's Web loader supplies its shared React runtime to this factory.
window.__ModuleLoader__.load({
  id: 'whale-express',
  factory(loadModule) {
    const { createElement, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } = loadModule('react');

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
    /** @typedef {{ stage: 'submitting' | 'unconfirmed' } | { stage: 'accepted', evidence: Pick<PendingSubmission, 'requestId' | 'placement'>, waitingSince: number | undefined, timing?: Timing } | null} Receipt */

    /** @param {unknown} value */
    const nonEmpty = value => typeof value === 'string' && /\S/u.test(value);

    /** @param {OutputTimes} times @param {import('./dsh-contract').ModelChunk} chunk @param {number} at @param {boolean} visible */
    function recordOutput(times, chunk, at, visible) {
      if (!Number.isSafeInteger(at)) return;
      const kind = visibleChunk(chunk);
      if (kind !== undefined || (chunk.type === 'tool-call-delta'
        && nonEmpty(chunk.id) && nonEmpty(chunk.argumentsDelta))) times.responseAt ??= at;
      if (kind === 'text' && visible) times.bodyAt ??= at;
    }

    /** @param {Exclude<import('./dsh-contract').StreamRecord, { type: 'chunk' }>} record */
    function firstStreamContentTime(record) {
      const pieces = record.type === 'tool-call-chunks' ? record.args : record.texts;
      const first = pieces.findIndex(nonEmpty);
      if (first < 0) return undefined;
      let at = record.time0;
      for (let index = 0; index < first; index++) at += record.dt[index];
      return at;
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
        const at = firstStreamContentTime(record);
        if (at === undefined || !Number.isSafeInteger(at)) continue;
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
          const kind = visibleBlock(block);
          if (kind !== undefined) {
            if (timing.responseAt === undefined) {
              timing.responseAt = event.time;
              timing.atSettlement = true;
            }
            if (kind === 'text') {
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
              waitingSince: accepted.placement === 'transcript' && turnPending ? performance.now() : undefined,
            };
          if (next.stage === 'accepted') follower?.track(next.evidence.requestId);
          else {
            follower?.dispose();
            follower = undefined;
          }
        } else if (receipt?.stage === 'accepted' && receipt.waitingSince !== undefined && !turnPending) {
          next = { ...receipt, waitingSince: undefined };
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
        if (receipt.waitingSince !== undefined) return 'DSH 已接收 · 等待模型回应';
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
      return createElement('details', { 'data-whale-timing': true },
        createElement('summary', null, '本次计时'),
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

    const unavailable = {
      subscribe: () => () => {},
      getSnapshot: () => null,
    };

    /** @typedef {import('./dsh-contract').InboxTarget} InboxTarget */
    /** @typedef {import('./dsh-contract').InboxMessage} InboxMessage */
    /** @typedef {import('./dsh-contract').QueueAction} QueueAction */
    /** @typedef {import('./dsh-contract').QueueSelection} QueueSelection */
    /** @typedef {QueueSelection & { revision?: number }} QueueEntry */
    /** @typedef {{ original: QueueEntry, text: string, blocked?: boolean }} QueueDraft */
    /** @typedef {import('./dsh-contract').MergeSelection & QueueEntry} MergeSelection */
    /** @typedef {import('./dsh-contract').MergeConflict} MergeConflict */
    /** @typedef {{ originals: MergeSelection[], selections: MergeSelection[], text: string, attempt?: { permit: string, afterSeq: number, spanVerified: boolean }, outcome: 'review' | 'conflict' | 'manual' | 'applied' | 'unknown', conflicts?: readonly MergeConflict[], manualResults?: Readonly<Record<string, string>>, note?: string }} MergeDraft */
    /** @typedef {import('./dsh-contract').Inbox} Inbox */
    /** @typedef {{ turn: number, step: number }} StepLocation */
    /** @typedef {{ seq: number, time: number }} EventPosition */
    /** @typedef {StepLocation & EventPosition} Postmark */
    /** @typedef {EventPosition & { location?: StepLocation, activity: 'tool' | 'step' | 'turn' | 'idle' | 'unknown', toolCount?: number, observed?: boolean }} ReceiptMoment */
    /** @typedef {'text' | 'reasoning' | 'tool-preparing' | 'tool' | 'tool-result'} ActionKind */
    /** @typedef {EventPosition & { kind: ActionKind, live?: boolean }} ReceiptAction */
    /** @typedef {{ id: string, callId: string, name?: string, location: StepLocation, start?: EventPosition, sourceSeq?: number, stepClosedAt?: number, result?: EventPosition & { outcome: 'success' | 'error' | 'unknown' }, effect?: 'file-written' | 'file-edited' }} ReceiptTool */
    /** @typedef {{ text: string, omittedBlocks: boolean, truncated: boolean }} InputFragment */
    /** @typedef {{ sent?: ReceiptMoment, delivered: ReceiptMoment, firstAction?: ReceiptAction, actionStatus: 'waiting' | 'none' | 'unknown', tools: ReceiptTool[], historyLimited: boolean }} ContextReceipt */
    /** @typedef {{ message: InboxMessage, target?: InboxTarget, admission?: EventPosition, steering?: boolean, steeringAt?: EventPosition, postmark?: Postmark, revision?: number, seq?: number, claim?: number, returned?: number, status: 'queued' | 'claimed' | 'canceled' | 'delivered' | 'unknown' }} InboxRecord */
    /** @typedef {{ id: string, requestId?: string, target?: InboxTarget, text: string, status: InboxRecord['status'] | 'accepted', lastStatus?: 'queued' | 'claimed' | 'accepted', returned?: number, admission?: EventPosition, observedAt?: number, waitMs?: number, postmark?: Postmark, responseConfirmed?: boolean, parts?: readonly string[], queue?: QueueEntry, fragment?: InputFragment, evidenceAvailable: boolean, deliveredSteering?: boolean }} Letter */
    /** @typedef {ReturnType<typeof observeLetters>['observeContext']} ObserveContext */
    /** @typedef {'collect' | 'deliver' | 'return'} CourierMotion */
    /** @typedef {({ kind: 'deliver', step: string } | { kind: 'collect' | 'return', step?: undefined }) & { seq: number, ids: string[] }} MotionCue */
    /** @typedef {MotionCue & { beat: number, startedAt: number }} CourierAction */
    /** @typedef {{ letters: Letter[], reconciling: boolean, partial: boolean, action?: CourierAction, queueRevision?: number, pendingOrder: string[] }} Mailbox */

    const courierDuration = { collect: 1600, deliver: 1200, return: 1000 };
    const courierStatus = { collect: 'claimed', return: 'queued' };

    /** @param {Letter[]} letters @param {ReadonlyMap<string, InboxRecord>} known @param {number} through
     * @param {ReadonlySet<string>} playedDeliveries @param {string | undefined} activeDelivery */
    function newestMotion(letters, known, through, playedDeliveries, activeDelivery) {
      /** @type {MotionCue[]} */
      const cues = [];
      for (const letter of letters) {
        if (letter.target === undefined) continue;
        const postmark = letter.postmark;
        const claim = known.get(letter.id)?.claim;
        if (postmark !== undefined && postmark.seq > through) {
          const step = stepKey(postmark);
          if (step === activeDelivery || !playedDeliveries.has(step)) {
            cues.push({ kind: 'deliver', seq: postmark.seq, step, ids: [letter.id] });
          }
        } else if (letter.status === courierStatus.collect && claim !== undefined && claim > through) {
          cues.push({ kind: 'collect', seq: claim, ids: [letter.id] });
        } else if (letter.status === courierStatus.return && letter.returned !== undefined && letter.returned > through) {
          cues.push({ kind: 'return', seq: letter.returned, ids: [letter.id] });
        }
      }
      const latest = cues.reduce((first, cue) => cue.seq > first.seq ? cue : first, cues[0]);
      if (latest === undefined) return undefined;
      const ids = cues.filter(cue => cue.kind === latest.kind
        && (latest.step === undefined ? cue.seq === latest.seq : cue.step === latest.step)).flatMap(cue => cue.ids);
      return { ...latest, ids };
    }

    function createLetterHistory() {
      return {
        inboxBaseline: /** @type {{ seq: number, inbox: Inbox } | undefined} */ (undefined),
        known: /** @type {Map<string, InboxRecord>} */ (new Map()),
        observed: /** @type {Map<string, number>} */ (new Map()),
        acceptedEchoes: /** @type {Map<string, PendingSubmission>} */ (new Map()),
        confirmedCancellations: /** @type {Map<string, number>} */ (new Map()),
        confirmedResponses: /** @type {Set<string>} */ (new Set()),
      };
    }

    const inboxTargets = /** @type {const} */ (['next-step', 'next-turn']);
    const maxInactiveLetterHistories = 20;
    const fragmentLimit = 600;

    /** @param {StepLocation} location */
    const stepKey = ({ turn, step }) => `${turn}:${step}`;

    /** @param {InboxMessage} message */
    function preview(message) {
      const text = message.content.filter(block => block.type === 'text').map(block => block.text).join('\n').trim();
      const attachment = message.content.some(block => block.type === 'file' || block.type === 'image');
      return [text, attachment ? '含附件' : ''].filter(Boolean).join(' · ') || '消息';
    }

    /** @param {SessionEvent['data']} data */
    function eventStep({ turn, step }) {
      return turn === undefined || step === undefined ? undefined : { turn, step };
    }

    /** @param {ReceiptTool} tool @param {SessionEvent['data']['meta']} meta */
    function fileEffect(tool, meta) {
      // DSH's native write/edit attach this metadata only after the filesystem operation returns.
      if (tool.result?.outcome !== 'success' || !nonEmpty(meta?.path)) return undefined;
      if (tool.name === 'write' && (meta?.operation === 'create' || meta?.operation === 'update')) return 'file-written';
      if (tool.name === 'edit' && Array.isArray(meta?.diffs) && meta.diffs.length > 0) return 'file-edited';
      return undefined;
    }

    /** @param {{ type: string, text?: string, name?: string } | undefined} block @returns {ActionKind | undefined} */
    function visibleBlock(block) {
      if (block?.type === 'tool-call' && nonEmpty(block.name)) return 'tool-preparing';
      if ((block?.type === 'text' || block?.type === 'reasoning') && nonEmpty(block.text)) return block.type;
      return undefined;
    }

    /** @param {import('./dsh-contract').ModelChunk | undefined} chunk @returns {ActionKind | undefined} */
    function visibleChunk(chunk) {
      if (chunk?.type === 'block-end') return visibleBlock(chunk.block);
      if (chunk?.type === 'tool-call-delta' && nonEmpty(chunk.name)) return 'tool-preparing';
      if (chunk?.type === 'text-delta' && nonEmpty(chunk.text)) return 'text';
      if (chunk?.type === 'reasoning-delta' && nonEmpty(chunk.text)) return 'reasoning';
      return undefined;
    }

    /** @param {SessionEvent} event @returns {ReceiptAction | undefined} */
    function firstSettledAction({ data, seq, time }) {
      for (const record of data.stream ?? []) {
        if (record.type === 'chunk') {
          const kind = visibleChunk(record.chunk);
          if (kind !== undefined) return { seq, time: record.time, kind };
        } else if (record.type === 'tool-call-chunks') {
          if (nonEmpty(record.name)) return { seq, time: record.time0, kind: 'tool-preparing' };
        } else {
          const at = firstStreamContentTime(record);
          if (at !== undefined) return { seq, time: at, kind: record.type === 'text-chunks' ? 'text' : 'reasoning' };
        }
      }
      for (const block of data.message?.content ?? []) {
        const kind = visibleBlock(block);
        if (kind !== undefined) return { seq, time, kind };
      }
      return undefined;
    }

    /** @param {boolean} complete */
    function foldContext(complete) {
      /** @type {Map<number, ReceiptMoment>} */
      const admissions = new Map();
      /** @type {Map<number, ReceiptMoment>} */
      const deliveries = new Map();
      /** @type {Map<number, InputFragment>} */
      const written = new Map();
      /** @type {Map<string, { actions: ReceiptAction[], liveAction?: ReceiptAction, closed: boolean }>} */
      const steps = new Map();
      /** @type {Map<number, ReceiptTool>} */
      const calls = new Map();
      /** @type {Map<string, ReceiptTool>} */
      const callsById = new Map();
      /** @type {ReceiptTool[]} */
      const resultsWithoutStart = [];
      /** @type {Set<ReceiptTool>} */
      const active = new Set();
      /** @type {StepLocation | undefined} */
      let step;
      /** @type {number | undefined} */
      let turn;
      let phaseKnown = complete;

      /** @param {EventPosition} position @returns {ReceiptMoment} */
      function moment(position) {
        const activity = active.size > 0 ? 'tool' : step !== undefined ? 'step'
          : turn !== undefined ? 'turn' : phaseKnown ? 'idle' : 'unknown';
        return { ...position, location: step, activity, toolCount: active.size || undefined };
      }

      return {
        written,
        /** @param {SessionEvent} event */
        append(event) {
          const { data, type, seq, time } = event;
          const position = { seq, time };
          const location = eventStep(data);
          const key = location === undefined ? undefined : stepKey(location);
          const current = key === undefined ? undefined : steps.get(key);
          if (type === 'turn/start') {
            turn = data.turn;
            step = undefined;
          } else if (type === 'step/start' && key !== undefined && location !== undefined) {
            turn = location.turn;
            step = location;
            steps.set(key, { actions: [], closed: false });
          } else if (type === 'step/end' || type === 'turn/end') {
            const ending = current ?? (step === undefined || (type === 'turn/end' && data.turn !== turn)
              ? undefined : steps.get(stepKey(step)));
            if (ending !== undefined) ending.closed = true;
            for (const tool of active) {
              if (tool.location.turn !== data.turn || (type === 'step/end' && stepKey(tool.location) !== key)) continue;
              tool.stepClosedAt = seq;
              active.delete(tool);
            }
            if (type === 'turn/end' && data.turn === turn) {
              phaseKnown = true;
              turn = undefined;
              step = undefined;
            } else if (step !== undefined && key === stepKey(step)) {
              step = undefined;
            }
            return ending !== undefined;
          } else if (type === 'agent/inbox/spliced' && data.inserted?.some(item => item.source.kind === 'user')) {
            admissions.set(seq, moment(position));
          } else if (type === 'user/message' && event.surfaceOp === 'append' && data.source?.kind === 'user') {
            deliveries.set(seq, moment(position));
            if (data.content !== undefined) {
              const textBlocks = data.content.filter(block => block.type === 'text' && typeof block.text === 'string');
              const text = textBlocks.map(block => block.text).join('\n');
              written.set(seq, {
                text: text.slice(0, fragmentLimit),
                omittedBlocks: textBlocks.length < data.content.length,
                truncated: text.length > fragmentLimit,
              });
            }
          } else if (type === 'session/end-seed' && data.inherited === true) {
            admissions.clear();
            deliveries.clear();
            written.clear();
            steps.clear();
            calls.clear();
            callsById.clear();
            resultsWithoutStart.length = 0;
            active.clear();
            step = undefined;
            turn = undefined;
            phaseKnown = true;
          } else if (type === 'tool/call' && location !== undefined && data.callId !== undefined) {
            const tool = { id: String(seq), callId: data.callId, name: data.name, location, start: position };
            calls.set(seq, tool);
            callsById.set(JSON.stringify([key, data.callId]), tool);
            active.add(tool);
            if (current?.closed === false) current.actions.push({ ...position, kind: 'tool' });
            return true;
          } else if (type === 'tool/result' && location !== undefined && data.message?.toolCallId !== undefined
            && event.surfaceOp === 'append') {
            const { toolCallId, isError } = data.message;
            const source = event.sourceEventSeqs?.[0];
            const call = source === undefined ? callsById.get(JSON.stringify([key, toolCallId])) : calls.get(source);
            /** @type {ReceiptTool} */
            const tool = call?.callId === toolCallId && stepKey(call.location) === key
              ? call : { id: String(seq), callId: toolCallId, location, sourceSeq: source };
            if (tool.result !== undefined) return false;
            tool.result = { ...position, outcome: isError === true ? 'error' : isError === false ? 'success' : 'unknown' };
            tool.effect = fileEffect(tool, data.meta);
            active.delete(tool);
            if (tool.start === undefined) resultsWithoutStart.push(tool);
            if (current?.closed === false) current.actions.push({ ...position, kind: 'tool-result' });
            return true;
          } else if (current?.closed === false && type === 'assistant/live-chunk' && current.liveAction === undefined) {
            const kind = visibleChunk(data.chunk);
            if (kind !== undefined) {
              current.liveAction = { ...position, kind, live: true };
              return true;
            }
          } else if (current?.closed === false && (type === 'assistant/attempt'
            || (type === 'assistant/message' && event.surfaceOp === 'append'))) {
            const action = firstSettledAction(event);
            current.liveAction = undefined;
            if (action !== undefined) current.actions.push(action);
            return true;
          } else if (current !== undefined && type === 'llm/retry') {
            current.liveAction = undefined;
            return true;
          }
          return false;
        },
        discardLiveAction() {
          const current = step === undefined ? undefined : steps.get(stepKey(step));
          if (current !== undefined) current.liveAction = undefined;
        },
        /** @param {InboxRecord} row @returns {ContextReceipt | undefined} */
        receipt({ admission, postmark, steering, steeringAt }) {
          if (postmark === undefined || !steering) return undefined;
          const sent = admission === undefined ? undefined : admissions.get(admission.seq);
          const nearest = steeringAt === undefined ? undefined : admissions.get(steeringAt.seq);
          const sentPosition = sent ?? nearest;
          const observableSent = sentPosition === undefined ? undefined : { ...sentPosition, observed: true };
          const delivered = deliveries.get(postmark.seq) ?? {
            ...postmark, location: { turn: postmark.turn, step: postmark.step }, activity: 'unknown',
          };
          const key = stepKey(postmark);
          const deliveryStep = steps.get(key);
          const firstDurable = deliveryStep?.actions.find(action => action.seq > postmark.seq);
          const live = deliveryStep?.liveAction;
          const firstAction = live !== undefined && live.seq > postmark.seq && live.seq < (firstDurable?.seq ?? Infinity)
            ? live : firstDurable;
          const tools = [...calls.values(), ...resultsWithoutStart].filter(tool => {
            if (stepKey(tool.location) === key) return true;
            const start = tool.start?.seq ?? tool.sourceSeq;
            const end = tool.result?.seq ?? tool.stepClosedAt;
            if (start === undefined) return end !== undefined && end > (observableSent?.seq ?? postmark.seq) && end < postmark.seq;
            return start < postmark.seq && (end === undefined || end > (observableSent?.seq ?? postmark.seq));
          }).map(tool => ({ ...tool }));
          return {
            sent: observableSent, delivered, firstAction, tools,
            actionStatus: deliveryStep?.closed === true ? 'none' : deliveryStep === undefined ? 'unknown' : 'waiting',
            historyLimited: !complete || sent === undefined || !deliveries.has(postmark.seq),
          };
        },
      };
    }

    /** @param {boolean} complete @param {ReadonlyMap<string, InboxRecord>} known */
    function foldInbox(complete, known) {
      /** @type {Map<string, InboxRecord>} */
      const records = new Map();
      /** @type {Record<InboxTarget, (string | undefined)[]>} */
      const queues = { 'next-step': [], 'next-turn': [] };
      /** @type {Set<string>} */
      const claims = new Set();
      /** @type {Set<string>} */
      const respondedSteps = new Set();
      /** @type {Set<string>} */
      const inheritedIds = new Set();
      let inheritedThrough = -1;
      let inboxSeq = -1;
      let journalSeq = -1;
      /** @type {StepLocation | undefined} */
      let step;

      return {
        records,
        respondedSteps,
        get inheritedThrough() { return inheritedThrough; },
        get inboxSeq() { return inboxSeq; },
        get journalSeq() { return journalSeq; },
        /** @param {Inbox} projection */
        seedPending(projection) {
          // Ignore a projection update that disagrees with already observed splices.
          if (inboxTargets.some(target => queues[target].some((id, index) =>
            id !== undefined && id !== projection[target][index]?.id))) return false;
          for (const target of inboxTargets) {
            queues[target] = projection[target].map(message => message.id);
          }
          return true;
        },
        /** @param {SessionEvent} event */
        append(event) {
          const { type, seq, time, data } = event;
          journalSeq = Math.max(journalSeq, seq);
          if (type === 'agent/inbox/spliced' && data.target !== undefined && data.start !== undefined) {
            inboxSeq = seq;
            const { target, start, removedCount = 0, inserted = [] } = data;
            const queue = queues[target];
            // A history page may start in the middle of a queue's lifetime.
            // Unseen positions stay empty until a splice identifies what's there.
            queue.length = Math.max(queue.length, start + removedCount);
            const removed = queue.splice(start, removedCount, ...inserted.map(message => message.id));
            for (const id of removed) {
              if (id === undefined) continue;
              const cached = known.get(id);
              const row = records.get(id) ?? (cached?.seq === undefined || cached.seq < seq ? cached : undefined);
              if (row === undefined || row.postmark !== undefined) continue;
              const canceled = data.outcome === 'canceled';
              records.set(id, { ...row, seq, status: canceled ? 'canceled' : 'claimed', claim: canceled ? undefined : seq });
              if (canceled) claims.delete(id);
              else claims.add(id);
            }
            for (const message of inserted) {
              if (message.source.kind !== 'user') continue;
              const cached = known.get(message.id);
              const previous = records.get(message.id) ?? (cached?.seq !== undefined && cached.seq < seq
                && cached.seq > inheritedThrough ? cached : undefined);
              if (previous?.postmark !== undefined) continue;
              // The host puts a returned claim back at the head of the next-turn queue.
              const returned = target === 'next-turn' && start === 0 && removedCount === 0
                && previous?.claim !== undefined && previous.message.source.rpcId === message.source.rpcId;
              records.set(message.id, {
                message, target, seq, revision: seq, status: 'queued', returned: returned ? seq : previous?.returned,
                admission: previous === undefined && complete && !inheritedIds.has(message.id)
                  ? { seq, time } : previous?.admission,
                steering: previous?.steering || target === 'next-step',
                steeringAt: previous?.steeringAt ?? (target === 'next-step' && !inheritedIds.has(message.id) ? { seq, time } : undefined),
              });
              claims.delete(message.id);
            }
            return;
          }
          if (type === 'session/end-seed' && data.inherited === true) {
            // A fork may inherit queue items, but the parent's receipts stay in the parent.
            for (const id of records.keys()) inheritedIds.add(id);
            records.clear();
            claims.clear();
            respondedSteps.clear();
            inheritedThrough = seq;
            step = undefined;
          } else if (type === 'turn/start') {
            step = undefined;
          } else if (type === 'step/start' && data.turn !== undefined && data.step !== undefined) {
            step = { turn: data.turn, step: data.step };
          } else if (type === 'step/end') {
            step = undefined;
          } else if (type === 'turn/end') {
            step = undefined;
            for (const id of claims) {
              const row = records.get(id);
              if (row?.status === 'claimed') records.set(id, { ...row, seq, status: 'unknown' });
            }
            claims.clear();
          } else if (type === 'user/message' && event.surfaceOp === 'append' && data.id !== undefined) {
            if (data.source?.kind !== 'user') return;
            const previous = records.get(data.id) ?? known.get(data.id);
            const requestId = previous?.message.source.rpcId;
            if (requestId !== undefined && data.source.rpcId !== undefined && requestId !== data.source.rpcId) return;
            if ((previous?.postmark?.seq ?? -1) > inheritedThrough || seq <= inheritedThrough) return;
            // The write itself identifies the message when the first enqueue is outside the visible window.
            const message = data.content === undefined && previous !== undefined ? previous.message
              : { id: data.id, source: data.source, content: data.content ?? [] };
            records.set(data.id, {
              ...previous,
              message, seq, claim: undefined,
              status: step === undefined ? 'unknown' : 'delivered',
              postmark: step === undefined ? undefined : { ...step, seq, time },
            });
            claims.delete(data.id);
          } else if ((type === 'assistant/attempt' || (type === 'assistant/message' && event.surfaceOp === 'append'))
            && data.turn !== undefined && data.step !== undefined) {
            const key = stepKey({ turn: data.turn, step: data.step });
            if (!respondedSteps.has(key) && settledTiming(event).responseAt !== undefined) respondedSteps.add(key);
          }
        },
      };
    }

    /** @param {import('./dsh-contract').SessionBinding} binding @param {ClientContext} ctx @param {string} sessionId @param {ReturnType<typeof createLetterHistory>} history */
    function observeLetters({ session, eventSource }, { connection, remote, uiSession }, sessionId, history) {
      const inbox = session.projections.faceOf('inbox');
      /** @type {Set<() => void>} */
      const listeners = new Set();
      const { known, observed, acceptedEchoes, confirmedCancellations, confirmedResponses } = history;
      /** @type {Mailbox} */
      let mailbox = { letters: [], reconciling: true, partial: false, pendingOrder: [] };
      let fold = foldInbox(false, known);
      let context = foldContext(false);
      /** @type {Map<string, { snapshot: ContextReceipt | undefined, listeners: Set<() => void> }>} */
      const openedContexts = new Map();
      let evidenceAvailable = false;
      let canFollow = false;
      let needsQueueBaseline = false;
      let historyGeneration = session.getSnapshot().openState === 'open' ? connection.generation.getSnapshot()?.id : undefined;
      let cancellationGeneration = connection.generation.getSnapshot()?.id;
      let cancellationCheckedThrough = -1;
      let cancellationReadThrough = -1;
      /** @type {AbortController | undefined} */
      let cancellationRead;
      let scheduled = false;
      let disposed = false;
      let motionThrough = -1;
      let beat = 0;
      /** @type {Set<string>} */
      const playedDeliveries = new Set();
      /** @type {CourierAction | undefined} */
      let action;
      /** @type {ReturnType<typeof setTimeout> | undefined} */
      let motionTimer;

      function notify() {
        for (const listener of listeners) listener();
      }

      function clearMotion() {
        clearTimeout(motionTimer);
        motionTimer = undefined;
        action = undefined;
      }

      /** @param {Letter[]} letters @param {boolean} current @param {boolean} synchronized */
      function updateMotion(letters, current, synchronized) {
        if (!current) {
          clearMotion();
          motionThrough = fold.journalSeq;
          return;
        }
        const now = performance.now();
        if (action !== undefined && now - action.startedAt >= courierDuration[action.kind]) clearMotion();
        const cue = newestMotion(letters, known, motionThrough, playedDeliveries, action?.step);
        if (cue !== undefined) {
          motionThrough = cue.seq;
          // One delivery can arrive in several frames for the same turn and step.
          if (cue.kind === 'deliver' && action?.kind === cue.kind && action.step === cue.step) {
            action = { ...action, ids: [...action.ids, ...cue.ids] };
            return;
          }
          clearMotion();
          if (cue.kind === 'deliver') playedDeliveries.add(cue.step);
          action = { ...cue, beat: ++beat, startedAt: now };
          motionTimer = setTimeout(() => {
            clearMotion();
            mailbox = { ...mailbox, action: undefined };
            notify();
          }, courierDuration[cue.kind]);
        } else if (action?.kind === 'collect' || action?.kind === 'return') {
          const expected = courierStatus[action.kind];
          const actors = new Set(action.ids);
          // While the streams are catching up, only a matching journal transition can displace a confirmed actor.
          const ids = letters.filter(({ id, status }) => actors.has(id) && (status === expected
            || (!synchronized && status === 'unknown' && fold.records.get(id)?.status === expected))).map(({ id }) => id);
          if (ids.length === 0) clearMotion();
          else if (ids.length !== action.ids.length) action = { ...action, ids };
        }
      }

      /** @param {number} seq */
      async function checkCancellationCut(seq) {
        if (cancellationRead !== undefined || seq <= cancellationCheckedThrough) return;
        cancellationCheckedThrough = seq;
        const request = new AbortController();
        cancellationRead = request;
        try {
          // A native queue move records two splices in one command. Read after the command completes.
          const result = await remote.session.projections({ sessionId }, request.signal);
          if (!request.signal.aborted && result.ok && result.value?.kind === 'sequenced' && result.value.values.inbox !== undefined) {
            cancellationReadThrough = result.value.asOfSeq;
          }
        } catch {
          // Leave the removal unconfirmed until another host baseline is available.
        } finally {
          if (!request.signal.aborted) {
            cancellationRead = undefined;
            schedule();
          }
        }
      }

      /** @param {string} id */
      function readContext(id) {
        const record = evidenceAvailable ? known.get(id) : undefined;
        return record === undefined ? undefined : context.receipt(record);
      }

      function publish() {
        const { pendingSubmissions, openState, running, subagent } = session.getSnapshot();
        const generation = connection.generation.getSnapshot()?.id;
        if (generation !== cancellationGeneration) {
          cancellationGeneration = generation;
          cancellationCheckedThrough = -1;
          cancellationReadThrough = -1;
          cancellationRead?.abort();
          cancellationRead = undefined;
        }
        const current = openState === 'open' && connection.state.getSnapshot() === 'connected'
          && generation !== undefined && generation === historyGeneration;
        evidenceAvailable = current && canFollow;
        const projectionSeq = session.projections.seqOf('inbox');
        // An inbox snapshot may arrive on its own stream before or after the matching journal records.
        const synchronized = current && projectionSeq !== undefined && projectionSeq >= fold.inboxSeq && projectionSeq <= fold.journalSeq;
        const projection = synchronized ? inbox.getSnapshot() : undefined;
        if (projection !== undefined && projectionSeq !== undefined) {
          history.inboxBaseline = { seq: projectionSeq, inbox: projection };
          if (needsQueueBaseline) needsQueueBaseline = !fold.seedPending(projection);
        }
        for (const echo of pendingSubmissions) acceptedEchoes.set(echo.requestId, echo);
        /** @type {Map<string, { message: InboxMessage, target: InboxTarget, index: number }>} */
        const pending = new Map();
        for (const target of inboxTargets) {
          projection?.[target].forEach((message, index) => {
            if (message.source.kind === 'user') pending.set(message.id, { message, target, index });
          });
        }

        for (const [id, record] of known) {
          if (record.postmark !== undefined && record.postmark.seq <= fold.inheritedThrough) {
            known.delete(id);
            confirmedCancellations.delete(id);
            confirmedResponses.delete(id);
          }
        }
        for (const [id, row] of fold.records) {
          const earlier = known.get(id);
          const oldAdmission = earlier?.admission;
          const admission = oldAdmission !== undefined && oldAdmission.seq > fold.inheritedThrough
            && (row.admission === undefined || oldAdmission.seq <= row.admission.seq) ? oldAdmission : row.admission;
          const latest = earlier !== undefined && (earlier.postmark !== undefined || (earlier.seq ?? -1) > (row.seq ?? -1))
            ? earlier : row;
          const returned = (earlier?.returned ?? -1) > (row.returned ?? -1) ? earlier?.returned : row.returned;
          known.set(id, {
            ...latest, admission, returned,
            steering: row.steering || earlier?.steering || (row.message.source.rpcId !== undefined
              && acceptedEchoes.get(row.message.source.rpcId)?.placement === 'steering'),
            steeringAt: row.steeringAt ?? earlier?.steeringAt,
          });
        }
        for (const [id, pendingRow] of pending) {
          if (!known.has(id) && !fold.records.has(id)) known.set(id, {
            ...pendingRow, status: 'queued', steering: pendingRow.target === 'next-step',
          });
        }

        const now = performance.now();
        const lastSeq = eventSource.getSnapshot().entries.findLast(entry => entry.type === 'event')?.event.seq;
        /** @type {Letter[]} */
        const next = [];
        for (const id of new Set([...pending.keys(), ...known.keys()])) {
          const record = known.get(id);
          if (record === undefined) continue;
          const pendingRow = pending.get(id);
          const { admission, postmark } = record;
          const cancellation = record.status === 'canceled' ? record.seq : undefined;
          if (cancellation === undefined || pendingRow !== undefined) {
            confirmedCancellations.delete(id);
          } else if (synchronized && fold.records.get(id)?.seq === cancellation && confirmedCancellations.get(id) !== cancellation) {
            if (cancellation <= cancellationReadThrough && cancellationReadThrough <= fold.journalSeq) {
              confirmedCancellations.set(id, cancellation);
            } else if (cancellation > cancellationReadThrough) {
              void checkCancellationCut(cancellation);
            }
          }
          const cancelConfirmed = cancellation !== undefined && cancellation === confirmedCancellations.get(id);
          const status = postmark !== undefined ? 'delivered' : cancelConfirmed ? 'canceled' : !current ? 'unknown'
            : pendingRow !== undefined ? 'queued'
            : fold.records.get(id)?.status === 'claimed' && (projectionSeq ?? -1) <= fold.journalSeq ? 'claimed' : 'unknown';
          const lastStatus = status !== 'unknown' ? undefined : record.claim !== undefined ? 'claimed'
            : record.status === 'queued' ? 'queued' : undefined;
          const message = status === 'queued' ? pendingRow?.message ?? record.message : record.message;
          const target = status === 'queued' ? pendingRow?.target ?? record.target : record.target;
          const content = message.content.map(block => block.type === 'text' ? block.text : undefined);
          const parts = content.length > 0 && content.every(part => typeof part === 'string') ? content : undefined;
          const requestId = message.source.rpcId;
          if (requestId !== undefined) acceptedEchoes.delete(requestId);
          if ((status === 'queued' || status === 'claimed') && !observed.has(id)) observed.set(id, now);
          /** @type {QueueEntry | undefined} */
          let queue;
          if (status === 'queued' && pendingRow !== undefined && !subagent) {
            const { target, index } = pendingRow;
            const afterSeq = record.revision ?? lastSeq;
            if (afterSeq !== undefined) {
              const above = projection?.[target][index - 1];
              const below = projection?.[target][index + 1];
              queue = { id, target, index, afterSeq, revision: record.revision,
                above: above?.source.kind === 'user' ? above.id : undefined,
                below: below?.source.kind === 'user' ? below.id : undefined,
                parts,
              };
            }
          }
          if (postmark !== undefined && fold.respondedSteps.has(stepKey(postmark))) confirmedResponses.add(id);
          next.push({
            id, requestId, target, status, lastStatus, postmark, queue, parts, returned: record.returned,
            admission,
            evidenceAvailable,
            text: evidenceAvailable && (postmark === undefined || !record.steering) ? preview(message) : '',
            fragment: evidenceAvailable && postmark !== undefined ? context.written.get(postmark.seq) : undefined,
            deliveredSteering: postmark !== undefined && record.steering === true,
            responseConfirmed: confirmedResponses.has(id),
            observedAt: observed.get(id),
            waitMs: postmark !== undefined && admission !== undefined && admission.seq < postmark.seq
              && Number.isSafeInteger(admission.time) && Number.isSafeInteger(postmark.time)
              && postmark.time >= admission.time ? postmark.time - admission.time : undefined,
          });
        }
        const pendingRequests = new Set(pendingSubmissions.map(echo => echo.requestId));
        for (const echo of acceptedEchoes.values()) {
          const awaitingInbox = current && pendingRequests.has(echo.requestId);
          next.push({
            id: echo.requestId, requestId: echo.requestId, text: evidenceAvailable ? echo.text || '消息' : '', evidenceAvailable,
            target: echo.placement === 'queued' ? 'next-turn' : echo.placement === 'steering' ? 'next-step' : undefined,
            status: awaitingInbox ? 'accepted' : 'unknown', lastStatus: awaitingInbox ? undefined : 'accepted',
          });
        }
        updateMotion(next, current, synchronized);
        const updated = {
          letters: next, reconciling: !current || (projectionSeq !== undefined && !synchronized),
          partial: eventSource.getSnapshot().hasMore, action,
          queueRevision: projection === undefined ? undefined : projectionSeq, pendingOrder: [...pending.keys()],
        };
        const changed = JSON.stringify(updated) !== JSON.stringify(mailbox);
        if (changed) mailbox = updated;
        // Only mounted envelope contents subscribe to their receipt evidence.
        for (const [id, opened] of openedContexts) {
          const snapshot = readContext(id);
          if (JSON.stringify(snapshot) === JSON.stringify(opened.snapshot)) continue;
          opened.snapshot = snapshot;
          for (const listener of opened.listeners) listener();
        }
        if (changed) notify();
      }

      function schedule() {
        if (scheduled) return;
        scheduled = true;
        // The queue projection and event feed can publish in either order.
        queueMicrotask(() => {
          scheduled = false;
          if (!disposed) publish();
        });
      }

      function rebuild() {
        const { entries, hasMore } = eventSource.getSnapshot();
        fold = foldInbox(!hasMore, known);
        context = foldContext(!hasMore);
        needsQueueBaseline = hasMore;
        const baseline = history.inboxBaseline;
        const first = entries.find(entry => entry.type === 'event');
        // Reuse older queue positions only when the journal contains every later splice.
        let restoreBaseline = hasMore && baseline !== undefined && first !== undefined && first.event.seq <= baseline.seq + 1;
        for (const { type, event } of entries) {
          context.append(event);
          if (type !== 'event') continue;
          if (restoreBaseline && baseline !== undefined && event.seq > baseline.seq) {
            needsQueueBaseline = !fold.seedPending(baseline.inbox);
            restoreBaseline = false;
          }
          fold.append(event);
        }
      }

      const subscriptions = [session.subscribe(schedule), inbox.subscribe(schedule), connection.state.subscribe(() => {
        if (connection.state.getSnapshot() !== 'connected') context.discardLiveAction();
        schedule();
      }),
        connection.generation.subscribe(schedule),
        uiSession.whenAccess(sessionId, 'session/follow', () => {
          canFollow = true;
          schedule();
          return () => {
            canFollow = false;
            if (!disposed) publish();
          };
        }),
        eventSource.subscribe(() => {
          const { change } = eventSource.getSnapshot();
          if (change.kind === 'replace' || change.kind === 'prepend') {
            if (change.kind === 'replace') historyGeneration = connection.generation.getSnapshot()?.id;
            rebuild();
            if (change.kind === 'replace') {
              clearMotion();
              motionThrough = fold.journalSeq;
            }
            schedule();
          } else if (change.kind === 'append') {
            for (const entry of change.entries) {
              if (entry.type === 'event') fold.append(entry.event);
              if (context.append(entry.event) || entry.type === 'event') schedule();
            }
          } else if (change.kind === 'settle-assistant') {
            context.discardLiveAction();
            if (change.entry !== undefined) {
              fold.append(change.entry.event);
              context.append(change.entry.event);
            }
            schedule();
          }
        })];
      rebuild();
      motionThrough = fold.journalSeq;
      publish();
      return {
        getSnapshot: () => mailbox,
        /** @param {string} id */
        observeContext(id) {
          return {
            getSnapshot: () => openedContexts.get(id)?.snapshot,
            /** @param {() => void} listener */
            subscribe(listener) {
              const opened = openedContexts.get(id) ?? { snapshot: readContext(id), listeners: new Set() };
              openedContexts.set(id, opened);
              opened.listeners.add(listener);
              return () => {
                opened.listeners.delete(listener);
                if (opened.listeners.size === 0) openedContexts.delete(id);
              };
            },
          };
        },
        readCurrent() {
          if (!disposed) publish();
          return mailbox;
        },
        /** @param {() => void} listener */
        subscribe(listener) {
          listeners.add(listener);
          return () => { listeners.delete(listener); };
        },
        dispose() {
          disposed = true;
          cancellationRead?.abort();
          clearMotion();
          for (const unsubscribe of subscriptions) unsubscribe();
          listeners.clear();
          openedContexts.clear();
        },
      };
    }

    /** @param {QueueEntry} original @param {QueueEntry | undefined} current */
    function sameQueuedText(original, current) {
      return current !== undefined && original.id === current.id
        && original.target === current.target && original.index === current.index
        && (current.revision ?? -1) <= original.afterSeq
        && JSON.stringify(original.parts) === JSON.stringify(current.parts);
    }

    const queueResults = {
      applied: 'DSH 已确认操作。队列顺序以宿主更新为准。',
      changed: '原条内容或队列位置已变，请核对最新状态。',
      missing: '原条已离开原队列，请核对最新状态。',
      unknown: '操作结果待核实，请先查看 DSH 当前队列。',
      unavailable: '当前宿主或会话权限不允许此操作。',
      invalid: 'DSH 拒绝了这次操作。',
    };

    const mergeFallback = {
      queues: '所选原信分布在不同队列，可逐条核对与处理。',
      span: '所选原信之间有其他消息，可逐条核对与处理。',
      unsupported: '当前宿主无法一次替换所选原信，可逐条核对与处理。',
      snapshot: '宿主未能核实所选原信的队列记录，本次未合并。请查看每封原信的最新状态，再逐条处理。',
    };

    /**
     * @param {Letter | undefined} letter
     * @returns {MergeSelection | undefined}
     */
    function mergeSelection(letter) {
      const queue = letter?.queue;
      return queue?.parts === undefined ? undefined : { ...queue, parts: queue.parts };
    }

    /**
     * @param {import('./dsh-contract').SessionBinding} binding
     * @param {ClientContext} ctx
     * @param {ReturnType<typeof observeLetters>} letters
     */
    function manageLetters({ session }, ctx, letters) {
      const { sessionId } = session;
      const storageKey = 'whale-express:queue-drafts:' + sessionId;
      /** @type {{ draft?: QueueDraft, merge?: MergeDraft }} */
      let saved = {};
      try {
        const stored = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null');
        if (stored?.draft?.original && typeof stored.draft.text === 'string') saved.draft = stored.draft;
        if (Array.isArray(stored?.merge?.originals) && Array.isArray(stored.merge.selections)
          && typeof stored.merge.text === 'string') saved.merge = stored.merge;
      } catch {
        // Storage may be unavailable. A merge is dispatched only after saving its permit.
      }
      const lifetime = new AbortController();
      /** @type {Set<() => void>} */
      const listeners = new Set();
      /** @type {{ access: 'checking' | 'unavailable' | 'ready', reorder: boolean, busy: boolean, draft?: QueueDraft, selected: readonly string[], merge?: MergeDraft, notice: string }} */
      let state = { access: 'checking', reorder: false, busy: false, draft: saved.draft,
        selected: [], merge: saved.merge, notice: '' };
      let active = false;
      let probeId = 0;

      /** @param {Partial<typeof state>} changes @param {boolean} [requireSaved] */
      function publish(changes, requireSaved = false) {
        if (lifetime.signal.aborted) return false;
        const next = { ...state, ...changes };
        if (next.draft !== state.draft || next.merge !== state.merge) {
          try {
            if (next.draft === undefined && next.merge === undefined) sessionStorage.removeItem(storageKey);
            else sessionStorage.setItem(storageKey, JSON.stringify({ draft: next.draft, merge: next.merge }));
          } catch {
            if (requireSaved) return false;
            next.notice = '浏览器无法保存草稿，当前页面仍保留内容。';
          }
        }
        state = next;
        for (const listener of listeners) listener();
        return true;
      }

      /** @param {import('./dsh-contract').QueueRequest} request */
      async function call(request) {
        try {
          const result = await ctx.connection.rpc.call('/whale-express', 'queue', request,
            AbortSignal.any([lifetime.signal, AbortSignal.timeout(8000)]));
          if (result.ok && result.value !== null && typeof result.value === 'object' && 'kind' in result.value) return result.value;
        } catch {
          // A lost acknowledgement leaves the operation uncertain. Do not retry it.
        }
        return { kind: 'unknown' };
      }

      async function probe() {
        if (!active) return;
        const id = ++probeId;
        if (ctx.connection.state.getSnapshot() !== 'connected' || session.getSnapshot().subagent) {
          publish({ access: 'unavailable', reorder: false });
          return;
        }
        publish({ access: 'checking', reorder: false });
        const result = await call({ sessionId, kind: 'capabilities' });
        if (active && id === probeId) {
          publish(result.kind === 'capabilities' && 'edit' in result && result.edit === true
            ? { access: 'ready', reorder: 'reorder' in result && result.reorder === true }
            : { access: 'unavailable', reorder: false });
        }
      }

      /** @param {string} id */
      const current = id => letters.getSnapshot().letters.find(letter => letter.id === id)?.queue;

      /** @param {readonly string[]} ids */
      function selectedNow(ids) {
        const selected = new Set(ids);
        // Mailbox order follows the host inbox: next step first, then next turn.
        return letters.getSnapshot().letters.flatMap(letter => {
          const entry = selected.has(letter.id) ? mergeSelection(letter) : undefined;
          return entry === undefined ? [] : [entry];
        });
      }

      function ready() {
        return active && !state.busy && state.access === 'ready' && letters.getSnapshot().queueRevision !== undefined
          && session.getSnapshot().openState === 'open'
          && ctx.connection.state.getSnapshot() === 'connected';
      }

      async function confirmMerge() {
        const { merge } = state;
        if (!ready() || !merge || merge.outcome !== 'review') return;
        if (!nonEmpty(merge.text)) {
          publish({ merge: { ...merge, note: '整理草稿不能全为空白。' } });
          return;
        }
        publish({ busy: true, notice: '' });
        const prepared = await call({ sessionId, kind: 'prepare-merge', selections: merge.selections, text: merge.text });
        if (prepared.kind !== 'merge-ready' || !('permit' in prepared) || typeof prepared.permit !== 'string'
          || !('afterSeq' in prepared) || typeof prepared.afterSeq !== 'number'
          || !('spanVerified' in prepared) || typeof prepared.spanVerified !== 'boolean') {
          publish({ busy: false, notice: '无法开始合并，草稿已保留。' });
          return;
        }
        const attempt = { permit: prepared.permit, afterSeq: prepared.afterSeq, spanVerified: prepared.spanVerified };
        const pending = /** @type {MergeDraft} */ ({ ...merge, attempt, outcome: 'unknown', note: undefined });
        if (!publish({ merge: pending }, true)) {
          publish({ busy: false, notice: '浏览器无法保存核对记录，本次未提交。' });
          return;
        }
        finishMerge(pending, await call({ sessionId, kind: 'merge', permit: attempt.permit }));
      }

      /** @param {MergeDraft} merge @param {Awaited<ReturnType<typeof call>>} result */
      function finishMerge(merge, result) {
        if (state.merge !== merge) return;
        if (result.kind === 'merge-applied') {
          publish({ busy: false, merge: { ...merge, attempt: undefined, outcome: 'applied', note: 'DSH 已确认合并，结果保留在第一封原信的位置。' } });
        } else if (result.kind === 'merge-conflict' && 'conflicts' in result && Array.isArray(result.conflicts)) {
          publish({ busy: false, merge: { ...merge, attempt: undefined, outcome: 'conflict', conflicts: result.conflicts,
            note: '队列已变化，本次未合并。请核对每封原信的最新状态，整理草稿已保留。' } });
        } else if (result.kind === 'merge-manual' && 'reason' in result
          && typeof result.reason === 'string' && Object.hasOwn(mergeFallback, result.reason)) {
          const reason = /** @type {keyof typeof mergeFallback} */ (result.reason);
          publish({ busy: false, merge: { ...merge, attempt: undefined, outcome: 'manual', note: mergeFallback[reason] } });
        } else if (result.kind === 'merge-not-applied') {
          publish({ busy: false, merge: { ...merge, attempt: undefined, outcome: 'manual',
            note: 'DSH 已核对原提交，本次未合并。请逐条核对后手动处理。' } });
        } else {
          publish({ busy: false, merge: { ...merge, outcome: 'unknown',
            note: '合并结果待核实。请先核对每条原信和整理草稿。' } });
        }
      }

      /** @param {string} id @param {string} notice */
      function manualResult(id, notice) {
        const { merge } = state;
        if (merge?.outcome !== 'manual' || !merge.originals.some(original => original.id === id)) return merge;
        return { ...merge, manualResults: { ...merge.manualResults, [id]: notice } };
      }

      function reconcileDraft() {
        const { draft, busy } = state;
        if (draft && !busy && !draft.blocked && !letters.getSnapshot().reconciling && !sameQueuedText(draft.original, current(draft.original.id))) {
          publish({ draft: { ...draft, blocked: true }, notice: '原条已有变化，当前草稿已保留。' });
        }
      }

      /** @param {QueueEntry} original @param {QueueAction} action */
      async function mutate(original, action) {
        if (state.busy || state.access !== 'ready' || ctx.connection.state.getSnapshot() !== 'connected') return;
        if (!sameQueuedText(original, current(original.id))) {
          publish({ notice: queueResults.changed, merge: manualResult(original.id, queueResults.changed) });
          reconcileDraft();
          return;
        }
        publish({ busy: true, notice: '' });
        const result = await call({ sessionId, kind: 'mutate', selection: original, action });
        const key = result.kind;
        const notice = typeof key === 'string' && Object.hasOwn(queueResults, key)
          ? queueResults[/** @type {keyof typeof queueResults} */ (key)] : queueResults.unknown;
        const draft = state.draft;
        publish({ busy: false, notice, merge: manualResult(original.id, notice),
          draft: action.kind !== 'edit' || draft === undefined ? draft
          : key === 'applied' ? undefined : { ...draft, blocked: true } });
      }

      const subscriptions = [letters.subscribe(reconcileDraft), ctx.connection.state.subscribe(probe)];
      let running = session.getSnapshot().running;
      subscriptions.push(session.subscribe(() => {
        const nextRunning = session.getSnapshot().running;
        if (running === nextRunning) return;
        running = nextRunning;
        void probe();
      }));
      reconcileDraft();
      return {
        getSnapshot: () => state,
        /** @param {() => void} listener */
        subscribe(listener) {
          listeners.add(listener);
          return () => { listeners.delete(listener); };
        },
        activate() {
          active = true;
          void probe();
          return () => { active = false; };
        },
        /** @param {string} id */
        toggleSelection(id) {
          if (!ready() || state.draft || state.merge) return;
          const selected = state.selected.includes(id) ? state.selected.filter(item => item !== id)
            : current(id)?.parts === undefined ? state.selected : [...state.selected, id];
          if (selected !== state.selected) publish({ selected });
        },
        startMerge() {
          if (!ready() || state.draft || state.merge) return;
          const originals = selectedNow(state.selected);
          if (originals.length < 2) return;
          publish({ selected: [], notice: '', merge: { originals, selections: originals,
            text: originals.map(original => original.parts.join('\n')).join('\n\n'), outcome: 'review' } });
        },
        /** @param {string} text */
        writeMerge(text) {
          const { merge } = state;
          if (merge && !state.busy && merge.outcome !== 'applied' && merge.outcome !== 'unknown') publish({ merge: { ...merge, text } });
        },
        confirmMerge,
        reviewMerge() {
          const { merge } = state;
          if (!ready() || !merge || merge.outcome !== 'conflict') return;
          const selections = selectedNow(merge.originals.map(original => original.id));
          publish({ merge: { ...merge, selections, conflicts: undefined,
            outcome: selections.length < 2 ? 'manual' : 'review',
            note: selections.length < 2 ? '仍待处理的纯文本不足两条，可核对后逐条处理。'
              : '已按当前队列重新选入待发纯文本。草稿仍保留，请核对已领取或改动的内容后再确认。' } });
        },
        async reconcileMerge() {
          const { merge } = state;
          if (!ready() || merge?.outcome !== 'unknown' || merge.attempt === undefined) return;
          publish({ busy: true });
          finishMerge(merge, await call({ kind: 'merge-status', sessionId, ...merge.attempt,
            selections: merge.selections, text: merge.text }));
        },
        async copyMerge() {
          const { merge } = state;
          if (!ready() || !merge || merge.outcome !== 'manual' || !nonEmpty(merge.text)) return;
          let notice;
          try {
            await navigator.clipboard.writeText(merge.text);
            notice = '已复制整理草稿。';
          } catch {
            notice = '请在整理草稿中手动选中文字并复制。';
          }
          if (state.merge === merge) publish({ notice });
        },
        closeMerge() {
          if (!state.busy && !state.draft && state.merge?.outcome !== 'unknown') publish({ merge: undefined, notice: '' });
        },
        /** @param {QueueEntry} original */
        edit(original) {
          if (!original.parts || state.draft || state.busy || state.access !== 'ready'
            || (state.merge && state.merge.outcome !== 'manual')) return;
          publish({ draft: { original, text: original.parts.join('\n') }, notice: '' });
          reconcileDraft();
        },
        /** @param {string} text */
        write(text) {
          if (state.draft && !state.busy) publish({ draft: { ...state.draft, text } });
        },
        discard() {
          if (!state.busy) publish({ draft: undefined, notice: '' });
        },
        review() {
          const { draft, busy } = state;
          if (!draft?.blocked || busy) return;
          const original = current(draft.original.id);
          if (original?.parts) publish({ draft: { original, text: draft.text }, notice: '' });
        },
        save() {
          const { draft } = state;
          if (draft === undefined || draft.blocked) return;
          if (!nonEmpty(draft.text)) {
            publish({ notice: '待发内容不能全为空白。' });
          } else {
            void mutate(draft.original, { kind: 'edit', text: draft.text });
          }
        },
        /** @param {QueueEntry} original @param {Exclude<QueueAction, { kind: 'edit' }>} action */
        change(original, action) {
          if (!state.draft && (!state.merge || state.merge.outcome === 'manual')) void mutate(original, action);
        },
        dispose() {
          lifetime.abort();
          for (const unsubscribe of subscriptions) unsubscribe();
          listeners.clear();
        },
      };
    }

    const letterStatus = {
      accepted: 'DSH 已接收，等待收件箱确认', queued: 'DSH 已接收，等待领取', claimed: '已领取，等待写入',
      canceled: '已从队列撤回', delivered: '已写入', unknown: '当前状态待核实',
    };

    const lastLetterStatus = { accepted: 'DSH 已接收', queued: '仍在排队', claimed: '已领取' };
    /** @param {InboxTarget} target */
    const queueLabel = target => target === 'next-step' ? '本轮下一步' : '下一轮';

    /** @param {StepLocation} location */
    const stepLabel = ({ turn, step }) => `第 ${turn} 轮第 ${step} 步`;

    const receiptActivity = {
      tool: '正在处理工具调用', step: '步骤正在进行', turn: '轮次正在进行', idle: '会话空闲', unknown: '任务状态未确认',
    };

    const receiptOutcome = { success: '工具报告成功', error: '工具报告错误', unknown: '工具已返回，结果状态未确认' };
    const receiptEffect = { 'file-written': '有文件写入证据', 'file-edited': '有文件修改证据' };
    const receiptAction = {
      text: '出现可见正文', reasoning: '出现推理记录', 'tool-preparing': '出现待处理工具调用',
      tool: '开始处理工具调用', 'tool-result': '工具结果已返回',
    };
    const receiptActionEmpty = { waiting: '等待该步的可见动作', none: '该步没有后续可见动作', unknown: '该步的首个后续可见动作未确认' };

    /** @param {ReceiptMoment | undefined} moment */
    function momentLabel(moment) {
      if (moment === undefined) return '发出时的任务状态未确认';
      const location = moment.location === undefined ? '' : ` · ${stepLabel(moment.location)}`;
      const activity = moment.activity === 'tool' && moment.toolCount !== undefined
        ? `正在处理 ${moment.toolCount} 个工具调用` : receiptActivity[moment.activity];
      return `${moment.observed ? '最近可确认位置 · ' : ''}${activity}${location}`;
    }

    /** @param {EventPosition | undefined} position */
    function evidenceLabel(position) {
      if (position === undefined) return '记录缺失';
      if ('live' in position) return clock(position.time) + ' · 本页实时观测';
      return `${clock(position.time)} · 事件 #${position.seq}`;
    }

    /** @param {{ letter: Letter, batch: Letter[], context: ContextReceipt }} props */
    function ReceiptEvidence({ letter, batch, context }) {
      const [open, setOpen] = useState(() => false);
      const { sent, delivered, firstAction, tools, historyLimited } = context;
      return createElement('details', {
        'data-whale-context-advanced': true,
        onToggle: (/** @type {{ currentTarget: HTMLDetailsElement }} */ event) => setOpen(event.currentTarget.open),
      }, createElement('summary', { style: { cursor: 'pointer' } }, '高级证据'),
      !open ? null : createElement('div', { style: { paddingInlineStart: '0.75rem' } },
        historyLimited ? createElement('p', null, '会话历史已截断或不完整，部分证据可能缺失。') : null,
        createElement('dl', { style: { marginBlock: '0.5rem' } },
          createElement('dt', null, '发出时的 DSH 入队观察'), createElement('dd', null, evidenceLabel(sent)),
          createElement('dt', null, '实际送达'), createElement('dd', null, evidenceLabel(delivered)),
          createElement('dt', null, '该步首个可见动作'), createElement('dd', null,
            firstAction === undefined ? receiptActionEmpty[context.actionStatus] : evidenceLabel(firstAction))),
        createElement('p', null, `该步可见消息片段（${batch.length} 封）`),
        createElement('ol', null, ...batch.map(item => {
          const fragment = item.evidenceAvailable ? item.fragment : undefined;
          const writtenText = fragment?.text;
          return createElement('li', { key: item.id },
            createElement('strong', null, item === letter ? '本封消息' : '同批消息'),
            createElement('div', null, `入队 ${evidenceLabel(item.admission)}`),
            createElement('div', null, `写入 ${evidenceLabel(item.postmark)}`),
            writtenText === undefined || writtenText.length === 0
              ? createElement('div', null, '当前会话未提供此消息的可见文本片段。')
              : createElement('div', { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } },
                writtenText, fragment?.truncated ? '…（片段已截断）' : null),
            fragment?.omittedBlocks ? createElement('div', null, '已省略非文本或不可用的内容块。') : null);
        })),
        createElement('p', null, '以上片段来自 DSH 已写入该步的用户消息。完整模型请求内容未提供。'),
        tools.length === 0 ? createElement('p', null, '当前记录没有可关联的工具证据。')
          : createElement('ol', null, ...tools.map(tool => createElement('li', { key: tool.id },
          createElement('strong', null, tool.name ?? '工具名称未确认'),
          createElement('div', null, `开始 ${evidenceLabel(tool.start)}`),
          createElement('div', null, `结果 ${evidenceLabel(tool.result)}`))))));
    }

    /** @param {{ letter: Letter, batch: Letter[], observeContext: ObserveContext }} props */
    function EnvelopeContents({ letter, batch, observeContext }) {
      const source = useMemo(() => observeContext(letter.id), [observeContext, letter.id]);
      const context = useSyncExternalStore(source.subscribe, source.getSnapshot);
      if (context === undefined) return null;
      const { sent, delivered, firstAction, tools } = context;
      const panels = [
        { key: 'sent', title: '发出时', detail: momentLabel(sent), time: sent?.time },
        { key: 'delivered', title: '送达时', detail: momentLabel(delivered), time: delivered.time },
        { key: 'after', title: '该步随后', detail: firstAction === undefined
          ? receiptActionEmpty[context.actionStatus] : receiptAction[firstAction.kind], time: firstAction?.time },
      ];
      return createElement('div', { style: { marginBlock: '0.5rem' } },
        createElement('dl', {
          style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 10rem), 1fr))', gap: '0.35rem', margin: 0 },
        }, ...panels.map(({ key, title, detail, time }) => createElement('div', {
          key, 'data-whale-context-phase': key,
          style: { minWidth: 0, padding: '0.45rem', borderRadius: '0.35rem', background: 'color-mix(in srgb, currentColor 7%, transparent)' },
        }, createElement('dt', { style: { fontWeight: 600 } }, title),
        createElement('dd', { style: { margin: 0 } }, detail,
          time === undefined ? null : createElement('div', null, clock(time)))))),
        tools.length === 0 ? null : createElement('ol', {
          'aria-label': '相关工具', style: { paddingInlineStart: '1.2rem' },
        }, ...tools.map(tool => {
          const { start, result, location, effect } = tool;
          const startSeq = start?.seq ?? tool.sourceSeq;
          const earlier = startSeq !== undefined && startSeq < delivered.seq;
          const returned = result === undefined ? '未确认' : `${clock(result.time)} · ${result.seq > delivered.seq ? '送达后返回' : '送达前已返回'} · ${receiptOutcome[result.outcome]}`;
          return createElement('li', { key: tool.id, 'data-whale-context-tool': true },
            createElement('div', null, earlier ? '送达前开始处理的工具调用' : '相关工具调用', ` · ${stepLabel(location)}`),
            createElement('div', null, `开始 ${start === undefined ? '时刻未确认' : clock(start.time)}`),
            createElement('div', null, `结果 ${returned}`),
            createElement('div', null, `效果 ${effect === undefined ? '实际效果未确认' : receiptEffect[effect]}`));
        })),
        createElement(ReceiptEvidence, { letter, batch, context }));
    }

    /** @param {{ letter: Letter, batch: Letter[], observeContext: ObserveContext }} props */
    function YellowEnvelope({ letter, batch, observeContext }) {
      const [open, setOpen] = useState(() => false);
      return createElement('details', {
        'data-whale-envelope': true, style: { marginBlock: '0.35rem' },
        onToggle: (/** @type {{ currentTarget: HTMLDetailsElement }} */ event) => setOpen(event.currentTarget.open),
      }, createElement('summary', { style: { cursor: 'pointer' } },
        createElement('span', {
          style: {
            display: 'inline-block', padding: '0.1rem 0.45rem', borderRadius: '0.3rem',
            background: '#f5cb5c', color: '#382b07', fontWeight: 600,
          },
        }, createElement('span', { 'aria-hidden': 'true' }, '✉ '), '黄信封')),
      !open ? null : letter.evidenceAvailable
        ? createElement(EnvelopeContents, { letter, batch, observeContext })
        : createElement('p', null, '当前无法从 DSH 核对上下文证据。'));
    }

    /** @param {Letter[]} letters */
    function groupLetters(letters) {
      /** @type {Map<string, Letter[]>} */
      const byStep = new Map();
      /** @type {Letter[][]} */
      const groups = [];
      for (const letter of letters) {
        const key = letter.postmark === undefined ? undefined : stepKey(letter.postmark);
        const batch = key === undefined ? undefined : byStep.get(key);
        if (batch !== undefined) {
          batch.push(letter);
        } else {
          const newGroup = [letter];
          groups.push(newGroup);
          if (key !== undefined) byStep.set(key, newGroup);
        }
      }
      return groups;
    }

    /** @typedef {ReturnType<typeof manageLetters>} QueueManagement */
    /** @typedef {ReturnType<QueueManagement['getSnapshot']>} QueueManagementState */

    /** @param {string} label @param {() => void} onClick @param {boolean} [disabled] */
    function queueButton(label, onClick, disabled = false) {
      return createElement('button', {
        type: 'button', onClick, disabled,
        style: { color: 'inherit', padding: '0.1rem 0.45rem', borderRadius: '0.35rem',
          border: '1px solid color-mix(in srgb, currentColor 25%, transparent)', opacity: disabled ? 0.55 : 1 },
      }, label);
    }

    /** @param {Letter} letter @param {number} now @param {ObserveContext} observeContext @param {{ expanded?: boolean, stamp?: boolean, actions?: unknown, batch?: Letter[] }} [options] */
    function renderLetter(letter, now, observeContext, { expanded = false, stamp = true, actions = null, batch = [letter] } = {}) {
      const { id, target, text, status, lastStatus, returned, admission, postmark, responseConfirmed, observedAt, waitMs, requestId, deliveredSteering } = letter;
      const active = status === 'queued' || status === 'claimed';
      const wait = waitMs !== undefined ? `入队至写入 ${waitMs} ms`
        : active && observedAt !== undefined ? `距本页首次观察约 ${Math.floor(Math.max(0, now - observedAt) / 1000)} 秒` : '等待时间未知';
      const destination = target === undefined ? undefined : target === 'next-step' ? '本轮下一步' : '下一轮';
      const written = postmark === undefined ? undefined : `已写入${stepLabel(postmark)}`;
      return createElement(expanded ? 'article' : 'li', {
        key: `letter:${id}`, 'data-whale-letter': expanded ? undefined : id,
        'data-whale-open-letter': expanded ? id : undefined, 'data-whale-request': requestId,
        'data-whale-target': target, 'data-whale-status': status, 'data-whale-wait-ms': waitMs,
        'data-whale-returned': returned === undefined ? undefined : true,
        style: { paddingBlock: '0.25rem' },
      }, deliveredSteering ? createElement('div', null, '已送达插话') : text === '' ? null : createElement('div', {
        title: text, style: expanded ? { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }
          : { textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' },
      }, text), createElement('div', null,
        destination === undefined ? null : `${destination} · `,
        written === undefined ? letterStatus[status] : stamp
          ? createElement('strong', { 'data-whale-postmark': true }, `邮戳 · ${written}`) : written,
        ` · ${wait}`,
        returned === undefined ? null : ' · 曾退回队列',
        returned !== undefined && active && admission !== undefined
          ? ` · 首次入队 ${new Date(admission.time).toLocaleTimeString()}` : null,
        lastStatus === undefined ? null : ` · 最后确认：${lastLetterStatus[lastStatus]}`),
      postmark === undefined ? null : createElement('div', null, responseConfirmed ? '该步模型服务已响应' : '该步模型回音待确认'),
      deliveredSteering ? createElement(YellowEnvelope, { letter, batch, observeContext }) : null,
      actions);
    }

    /** @param {Letter} letter @param {QueueManagement} management @param {QueueManagementState} controls */
    function renderQueueActions({ id, queue }, management, controls) {
      const selecting = controls.merge === undefined;
      const locked = controls.busy || controls.draft !== undefined || (!selecting && controls.merge?.outcome !== 'manual');
      return queue === undefined || controls.access !== 'ready' ? null : createElement('div', {
        style: { display: 'flex', alignItems: 'baseline', gap: '0.35rem', flexWrap: 'wrap', marginBlock: '0.2rem' },
      }, selecting && queue.parts !== undefined ? createElement('label', {
        style: { display: 'inline-flex', alignItems: 'center', gap: '0.25rem' },
      }, createElement('input', {
        type: 'checkbox', checked: controls.selected.includes(id), disabled: locked,
        onChange: () => management.toggleSelection(id),
      }), '选入整理') : null,
      queue.parts === undefined ? '含附件或其他非文本内容，已保留原条' : queueButton('编辑', () => management.edit(queue), locked),
      queue.parts === undefined ? null : queueButton('撤回', () => management.change(queue, { kind: 'remove' }), locked),
      controls.reorder && queue.above !== undefined ? queueButton('上移', () => management.change(queue, { kind: 'move', direction: 'above' }), locked) : null,
      controls.reorder && queue.below !== undefined ? queueButton('下移', () => management.change(queue, { kind: 'move', direction: 'below' }), locked) : null);
    }

    /** @param {{ letters: Letter[], management: QueueManagement, controls: QueueManagementState }} props */
    function QueueEditor({ letters, management, controls }) {
      const { draft, busy, access } = controls;
      if (draft === undefined) return null;
      const latest = letters.find(letter => letter.id === draft.original.id);
      const changed = draft.blocked || !sameQueuedText(draft.original, latest?.queue);
      const columns = { display: 'grid', gap: '0.5rem', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 11rem), 1fr))' };
      const preserve = { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0, maxHeight: '4rem', overflowY: 'auto' };
      return createElement('section', { 'aria-label': '待发消息编辑', style: { marginBlock: '0.4rem', display: 'grid', gap: '0.35rem' } },
        createElement('div', { style: columns },
          createElement('div', null, createElement('strong', null, `原文 · ${queueLabel(draft.original.target)}`),
            createElement('p', { style: preserve }, draft.original.parts?.join('\n'))),
          createElement('div', null, createElement('strong', null, '最新状态'),
            createElement('p', { style: preserve }, latest === undefined ? letterStatus.unknown : letterStatus[latest.status],
              latest?.target === undefined ? '' : ` · ${queueLabel(latest.target)}`),
            changed && latest?.queue?.parts ? createElement('p', { style: preserve }, latest.queue.parts.join('\n')) : null),
          createElement('label', null, createElement('strong', null, '编辑草稿'), createElement('textarea', {
            'aria-label': '编辑草稿', rows: 3, value: draft.text, readOnly: busy,
            style: { display: 'block', width: '100%', resize: 'vertical', background: 'transparent', color: 'inherit',
              border: '1px solid color-mix(in srgb, currentColor 35%, transparent)', borderRadius: '0.35rem', padding: '0.25rem' },
            onChange(/** @type {{ currentTarget: HTMLTextAreaElement }} */ event) { management.write(event.currentTarget.value); },
          }))),
        createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '0.4rem' } },
          queueButton('保存编辑', management.save, changed || busy || access !== 'ready'),
          changed && latest?.queue?.parts ? queueButton('以最新原条继续', management.review, busy || access !== 'ready') : null,
          queueButton('放弃草稿', management.discard, busy)));
    }

    const conflictLabel = {
      missing: '已离开原队列', target: '已转入其他队列', position: '队列位置已变化',
      content: '内容已变化', revision: '队列记录已变化',
    };

    /** @param {MergeSelection} original @param {Letter | undefined} latest */
    function mergeRowChange(original, latest) {
      const queue = latest?.queue;
      if (queue === undefined) {
        const status = latest?.status;
        return status === 'claimed' || status === 'delivered' || status === 'canceled' ? conflictLabel.missing : '';
      }
      if (queue.target !== original.target) return conflictLabel.target;
      if (JSON.stringify(queue.parts) !== JSON.stringify(original.parts)) return conflictLabel.content;
      if (queue.index !== original.index) return conflictLabel.position;
      return sameQueuedText(original, queue) ? '' : conflictLabel.revision;
    }

    /** @param {{ letters: Letter[], management: QueueManagement, controls: QueueManagementState }} props */
    function MergeEditor({ letters, management, controls }) {
      const { merge, busy, access, draft } = controls;
      if (merge === undefined) return null;
      const byId = new Map(letters.map(letter => [letter.id, letter]));
      const conflicts = new Map(merge.conflicts?.map(conflict => [conflict.id, conflict]));
      const included = new Set(merge.selections.map(selection => selection.id));
      const applied = merge.outcome === 'applied';
      const columns = { display: 'grid', gap: '0.6rem', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 11rem), 1fr))' };
      const preserve = { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 };
      return createElement('section', { 'aria-label': '整理待发消息', 'data-whale-merge-outcome': merge.outcome, style: { marginBlock: '0.4rem', display: 'grid', gap: '0.45rem' } },
        createElement('div', { style: columns },
          createElement('div', null, createElement('strong', null, '原文与最新状态'),
            createElement('ol', { style: { marginBlock: '0.2rem', paddingInlineStart: '1.25rem', maxHeight: '10rem', overflowY: 'auto' } },
              ...merge.originals.map(original => {
                const latest = byId.get(original.id);
                const conflict = conflicts.get(original.id);
                const change = mergeRowChange(original, latest);
                const previousReason = conflict === undefined ? '' : conflictLabel[conflict.kind];
                const position = latest?.queue === undefined ? '' : ' · ' + (latest.queue.index + 1) + ' 位';
                const currentText = latest?.parts?.join('\n') ?? latest?.text;
                const originalText = original.parts.join('\n');
                return createElement('li', { key: original.id, 'data-whale-merge-original': original.id, style: { paddingBlock: '0.2rem' } },
                  createElement('div', null, queueLabel(original.target), ' · ', original.index + 1, ' 位'),
                  createElement('p', { style: preserve }, originalText),
                  createElement('div', null, '当前 · ', letterStatus[latest?.status ?? 'unknown'],
                    latest?.target === undefined ? '' : ' · ' + queueLabel(latest.target), position),
                  change && (!applied || change !== conflictLabel.missing) ? createElement('div', null, change) : null,
                  previousReason && previousReason !== change ? createElement('div', null, '上次确认时 · ', previousReason) : null,
                  currentText !== undefined && currentText !== originalText
                    ? createElement('p', { style: preserve }, '当前原信 ', currentText) : null,
                  included.has(original.id) ? null : createElement('div', null, '未选入本次确认'),
                  applied && included.has(original.id) ? createElement('div', null,
                    original.id === merge.selections[0]?.id ? '此处保留合并后的待发消息' : '已合入整理稿，原条已撤回') : null,
                  merge.manualResults?.[original.id] ? createElement('div', null, merge.manualResults[original.id]) : null);
              }))),
          createElement('label', null, createElement('strong', null, '整理草稿'), createElement('textarea', {
            'aria-label': '整理草稿', rows: 5, value: merge.text, readOnly: busy || applied || merge.outcome === 'unknown',
            style: { display: 'block', width: '100%', resize: 'vertical', background: 'transparent', color: 'inherit',
              border: '1px solid color-mix(in srgb, currentColor 35%, transparent)', borderRadius: '0.35rem', padding: '0.25rem' },
            onChange(/** @type {{ currentTarget: HTMLTextAreaElement }} */ event) { management.writeMerge(event.currentTarget.value); },
          }))),
        createElement('div', { role: 'status' }, busy && merge.outcome === 'unknown' ? '正在核对宿主队列。'
          : merge.note ?? (merge.outcome === 'unknown' ? '合并结果待核实。请先核对当前原信。' : '')),
        merge.outcome === 'manual' ? createElement('p', { style: { margin: 0 } },
          '可用下方队列中的编辑和撤回逐条处理。核对原信去向后，可复制草稿并在 DSH 输入框按需发送。') : null,
        createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '0.35rem' } },
          (merge.outcome === 'review' || merge.outcome === 'conflict' || (busy && merge.outcome === 'unknown'))
            ? queueButton('确认合并', management.confirmMerge, merge.outcome !== 'review' || busy || access !== 'ready') : null,
          merge.outcome === 'conflict' ? queueButton('以当前队列重新核对', management.reviewMerge, busy || access !== 'ready') : null,
          merge.outcome === 'unknown' && !busy ? queueButton('向 DSH 核对原合并', management.reconcileMerge, access !== 'ready' || merge.attempt === undefined) : null,
          merge.outcome === 'manual' ? queueButton('复制整理稿', management.copyMerge, busy || access !== 'ready' || !nonEmpty(merge.text)) : null,
          queueButton(applied ? '完成核对' : '放弃整理草稿', management.closeMerge, busy || draft !== undefined || merge.outcome === 'unknown')));
    }

    /** @param {Mailbox & { selected?: Letter, closeLetter: () => void, detailId: string, management: QueueManagement, observeContext: ObserveContext }} props */
    function LetterList({ letters, reconciling, queueRevision, partial, selected, closeLetter, detailId, management, observeContext }) {
      const [open, setOpen] = useState(() => false);
      const [now, setNow] = useState(() => performance.now());
      const queueControls = useSyncExternalStore(management.subscribe, management.getSnapshot);
      const controls = queueRevision === undefined ? { ...queueControls, access: /** @type {const} */ ('checking') } : queueControls;
      useEffect(() => open ? management.activate() : undefined, [open, management]);
      const groups = groupLetters(letters);
      /** @param {Letter} letter @param {Letter[]} batch */
      const renderRow = (letter, batch) => renderLetter(letter, now, observeContext, { batch, stamp: open || letter.id !== selected?.id, actions: renderQueueActions(letter, management, controls) });
      const ticking = selected?.status === 'queued' || selected?.status === 'claimed'
        || (open && letters.some(({ status }) => status === 'queued' || status === 'claimed'));
      useEffect(() => {
        if (!ticking) return;
        setNow(performance.now());
        const timer = setInterval(() => setNow(performance.now()), 1000);
        return () => clearInterval(timer);
      }, [ticking]);
      const selectedCount = letters.filter(letter => controls.selected.includes(letter.id) && letter.queue?.parts !== undefined).length;
      let availability;
      if (letters.some(letter => letter.status === 'queued')) {
        if (controls.access === 'checking') availability = '正在核对队列操作权限。';
        else if (controls.access === 'unavailable' || !letters.some(letter => letter.queue)) {
          availability = '当前宿主或会话权限未提供可确认的队列操作。';
        } else if (!controls.reorder) availability = '当前宿主未提供调整顺序能力。';
      }
      return createElement('div', null, selected === undefined ? null : createElement('section', {
        id: detailId, className: 'whale-express-open-letter', 'aria-label': '瓶中信件',
      }, createElement('button', {
        type: 'button', className: 'whale-express-close-letter', 'aria-label': '关闭瓶中信件', onClick: closeLetter,
      }, '×'), renderLetter(selected, now, observeContext, { expanded: true, stamp: !open, batch: groups.find(group => group.includes(selected)) })), createElement('details', {
        'data-whale-letters': true, 'data-whale-reconciling': reconciling ? true : undefined, open,
      }, createElement('summary', {
        onClick(/** @type {{ preventDefault(): void }} */ event) {
          event.preventDefault();
          setOpen(!open);
        },
      }, `消息追踪与送达回执（${letters.length}）${reconciling ? ' · 正在核对会话记录' : ''}`),
      partial ? createElement('div', null, '会话历史未全部加载，部分消息状态待核实。') : null,
      availability ? createElement('p', { style: { marginBlock: '0.3rem' } }, availability) : null,
      controls.notice ? createElement('div', { role: 'status' }, controls.notice) : null,
      createElement(QueueEditor, { letters, management, controls }),
      createElement(MergeEditor, { letters, management, controls }),
      selectedCount > 0 ? queueButton('整理所选消息', management.startMerge,
        selectedCount < 2 || controls.busy || controls.draft !== undefined || controls.access !== 'ready') : null,
      createElement('ol', { style: { maxHeight: 'min(22rem, 38vh)', overflowY: 'auto', margin: '0.35rem 0', paddingInlineStart: '1.6rem' } },
        ...groups.map(group => {
          const [first] = group;
          if (group.length === 1 || first.postmark === undefined) return renderRow(first, group);
          const key = stepKey(first.postmark);
          return createElement('li', {
            key: `batch:${key}`, 'data-whale-batch': key, style: { paddingBlock: '0.25rem' },
          }, createElement('strong', null, `同批回执 · ${stepLabel(first.postmark)} · ${group.length} 封`),
          createElement('ol', { style: { paddingInlineStart: '1.2rem' } }, ...group.map(letter => renderRow(letter, group))));
        }))));
    }

    // The DSH theme presenter sets color-scheme on the document. Keep colors
    // in CSS so a theme change leaves both the receipt and animations in place.
    const dockStyles = `
      .whale-express-receipt-row {
        display: flex;
        align-items: center;
        gap: 0.65rem;
      }
      [data-whale-express] {
        min-width: 0;
        font-size: 0.83rem;
        overflow-wrap: anywhere;
      }
      .whale-express-time {
        display: block;
        font-size: 0.75rem;
        font-variant-numeric: tabular-nums;
      }
      [data-whale-ocean] {
        flex: 0 1 min(11.5rem, 44%);
        min-width: min(5rem, 34%);
        border-radius: 0.65rem;
        background:
          radial-gradient(ellipse at 26% 0%, light-dark(#fff9e8, #3666b5), transparent 68%),
          linear-gradient(155deg, light-dark(#e7f4e7, #132851), light-dark(#acd8cf, #10152f));
      }
      [data-whale-ocean]:not(:has([data-whale-bottle])) { flex-basis: min(7.5rem, 36%); }
      .whale-express-bottles {
        display: flex;
        flex-wrap: wrap;
        gap: 0.15rem;
        padding: 0 0.25rem 0.25rem;
        max-height: 5.5rem;
        overflow: auto;
      }
      [data-whale-bottle] {
        display: grid;
        place-items: center;
        width: 1.65rem;
        min-height: 1.65rem;
        padding: 0;
        color: light-dark(#1b4d57, #b8f7ff);
        border: 1px solid transparent;
        border-radius: 0.4rem;
        background: transparent;
        cursor: pointer;
      }
      [data-whale-bottle]:is(:hover, [aria-expanded="true"]) {
        border-color: currentColor;
        background: light-dark(#fff8e4aa, #102446aa);
      }
      [data-whale-bottle]:focus-visible { outline: 2px solid currentColor; outline-offset: -1px; }
      .whale-express-bottle {
        position: relative;
        display: grid;
        place-items: center;
        width: 0.9rem;
        height: 0.58rem;
        border: 1px solid currentColor;
        border-radius: 0.22rem 0.29rem 0.29rem 0.22rem;
        background: light-dark(#96d8d4, #39749d);
        animation: whale-express-drift 2.6s ease-in-out infinite;
      }
      .whale-express-bottle::before {
        content: '';
        position: absolute;
        inset-inline-start: -0.28rem;
        width: 0.25rem;
        height: 0.28rem;
        border: 1px solid currentColor;
        border-radius: 0.12rem;
        background: light-dark(#bc8255, #e6af69);
      }
      .whale-express-bottle::after {
        content: '';
        width: 0.43rem;
        height: 0.29rem;
        border-radius: 0.07rem;
        background: light-dark(#fff5db, #ffe49a);
      }
      @keyframes whale-express-drift {
        0%, 100% { transform: translateY(1px) rotate(10deg); }
        50% { transform: translateY(-1px) rotate(-7deg); }
      }
      .whale-express-open-letter {
        margin-block: 0.3rem;
        padding: 0.25rem 0.55rem;
        border-radius: 0.45rem;
        background: color-mix(in srgb, currentColor 7%, transparent);
      }
      .whale-express-close-letter { float: inline-end; margin-inline-start: 0.4rem; }
      .whale-express-art {
        --whale-back-light: light-dark(#80adbf, #79b6f0);
        --whale-back: light-dark(#467ea3, #385eb5);
        --whale-shadow: light-dark(#325e83, #192c68);
        --whale-belly: light-dark(#f5ebd3, #a0b6de);
        --whale-letter-light: light-dark(#f7eedb, #ffe2a1);
        --whale-ink: light-dark(#2c5676, #82ecff);
        --whale-wash: light-dark(#91b9cb, #6596ec);
        --whale-cap: light-dark(#23446a, #1b2963);
        --whale-reef: light-dark(#87b4a3, #5574cb);
        --whale-coral: light-dark(#c8868e, #b695f9);
        --whale-bubble: light-dark(#3d807e, #8bf2f8);
        --whale-grain: light-dark(#4d53655c, transparent);
        display: block;
        width: 100%;
        height: auto;
        pointer-events: none;
      }
      .whale-express-art .bubble {
        filter: drop-shadow(0 0 2px light-dark(transparent, #84eeff));
      }
      .whale-express-art .courier {
        filter: drop-shadow(0 0 4px light-dark(transparent, #4799eb99));
        transform-origin: 60px 29px;
        animation: whale-express-patrol 4.5s ease-in-out infinite;
      }
      .whale-express-art .tail {
        transform-origin: 40px 32px;
        animation: whale-express-tail 1.25s ease-in-out infinite;
      }
      .whale-express-art .fin {
        transform-origin: 62px 33px;
        animation: whale-express-fin 1.85s ease-in-out infinite;
      }
      .whale-express-art .letter {
        filter: drop-shadow(0 0 3px light-dark(transparent, #ffc658bb));
        transform-origin: 88px 32px;
        transform: rotate(12deg);
      }
      .whale-express-art .mouth { transform-origin: 86px 32px; }
      [data-whale-ocean]:has([data-whale-bottle]):not([data-whale-action]) .letter { opacity: 0; }
      [data-whale-submit-motion="submitting"] .courier {
        animation: whale-express-submit 500ms ease-out both;
      }
      [data-whale-submit-motion="accepted"] .courier {
        animation: whale-express-accept 1150ms ease-in-out both;
      }
      [data-whale-bottle-motion="deliver"] { color: light-dark(#815024, #ffe4a2); }
      [data-whale-bottle-motion="deliver"] .whale-express-bottle {
        background: light-dark(#ffe29d, #754d31);
      }
      @media (prefers-reduced-motion: no-preference) {
        [data-whale-action="collect"] { --courier-duration: ${courierDuration.collect}ms; }
        [data-whale-action="deliver"] { --courier-duration: ${courierDuration.deliver}ms; }
        [data-whale-action="return"] { --courier-duration: ${courierDuration.return}ms; }
        [data-whale-action-beat="0"] { --courier-motion: whale-express-motion-even; }
        [data-whale-action-beat="1"] { --courier-motion: whale-express-motion-odd; }
        [data-whale-action] :is(.courier, .tail, .fin, .mouth, .letter),
        [data-whale-bottle-motion] .whale-express-bottle {
          --motion-start: none;
          --motion-mid: none;
          --motion-end: none;
          --motion-opacity-start: 1;
          --motion-opacity-end: 1;
          animation: var(--courier-motion) var(--courier-duration) ease-in-out both;
        }
        [data-whale-action="collect"] .courier {
          --motion-mid: translate(5px, 7px) rotate(8deg);
          --motion-end: translate(3px, -2px);
        }
        [data-whale-action="deliver"] .courier {
          --motion-mid: translate(7px, -7px) rotate(-12deg);
        }
        [data-whale-action="return"] .courier {
          --motion-mid: translate(2px, 5px) rotate(7deg);
        }
        [data-whale-action="collect"] .tail { --motion-mid: rotate(-19deg); }
        [data-whale-action="deliver"] .tail { --motion-mid: rotate(24deg); }
        [data-whale-action="return"] .tail { --motion-mid: rotate(-13deg); }
        [data-whale-action="collect"] .fin { --motion-mid: rotate(17deg); }
        [data-whale-action="deliver"] .fin { --motion-mid: rotate(-27deg); }
        [data-whale-action="return"] .fin { --motion-mid: rotate(10deg); }
        [data-whale-action="collect"] .mouth { --motion-mid: scaleY(1.8); }
        [data-whale-action="deliver"] .mouth { --motion-mid: scaleY(2.1); }
        [data-whale-action="return"] .mouth { --motion-mid: scaleY(1.4); }
        [data-whale-action="collect"] .letter {
          --motion-start: translate(3px, 14px) rotate(22deg) scale(.64);
          --motion-mid: translate(0, 4px) rotate(16deg);
          --motion-end: rotate(12deg);
          --motion-opacity-start: 0;
        }
        [data-whale-action="deliver"] .letter {
          --motion-start: rotate(12deg);
          --motion-mid: translate(7px, -7px) rotate(-9deg);
          --motion-end: translate(13px, -12px) rotate(-22deg) scale(.72);
          --motion-opacity-end: 0;
        }
        [data-whale-action="return"] .letter {
          --motion-start: rotate(12deg);
          --motion-mid: translate(1px, 6px) rotate(16deg) scale(.85);
          --motion-end: translate(3px, 13px) rotate(22deg) scale(.64);
          --motion-opacity-end: 0;
        }
        [data-whale-bottle-motion="collect"] .whale-express-bottle {
          --motion-mid: translateY(-4px) rotate(-18deg);
        }
        [data-whale-bottle-motion="deliver"] .whale-express-bottle {
          --motion-mid: translateY(-5px) rotate(-9deg) scale(1.14);
          --motion-end: translateY(-6px) scale(.88);
          --motion-opacity-end: 0;
        }
        [data-whale-bottle-motion="return"] .whale-express-bottle {
          --motion-start: translateY(-5px) rotate(-13deg);
          --motion-mid: translateY(2px) rotate(18deg);
        }
      }
      /* Alternate the animation names so a second action can restart on the same whale. */
      @keyframes whale-express-motion-even {
        from { transform: var(--motion-start, none); opacity: var(--motion-opacity-start, 1); }
        48% { transform: var(--motion-mid, none); opacity: 1; }
        to { transform: var(--motion-end, none); opacity: var(--motion-opacity-end, 1); }
      }
      @keyframes whale-express-motion-odd {
        from { transform: var(--motion-start, none); opacity: var(--motion-opacity-start, 1); }
        48% { transform: var(--motion-mid, none); opacity: 1; }
        to { transform: var(--motion-end, none); opacity: var(--motion-opacity-end, 1); }
      }
      @keyframes whale-express-patrol {
        0%, 100% { transform: translate(-3px, 1px) rotate(-2deg); }
        50% { transform: translate(3px, -2px) rotate(2deg); }
      }
      @keyframes whale-express-tail {
        0%, 100% { transform: rotate(-7deg); }
        50% { transform: rotate(11deg); }
      }
      @keyframes whale-express-fin {
        0%, 100% { transform: rotate(5deg); }
        50% { transform: rotate(-15deg); }
      }
      @keyframes whale-express-submit {
        from { transform: translate(-2px, 0); }
        to { transform: translate(4px, -1px) rotate(-5deg); }
      }
      @keyframes whale-express-accept {
        0% { transform: translate(4px, -1px) rotate(-5deg); }
        35% { transform: translate(8px, -4px) rotate(-13deg); }
        65% { transform: translate(5px, 2px) rotate(8deg); }
        100% { transform: translate(0, 0); }
      }
      @media (prefers-reduced-motion: reduce) {
        .whale-express-bottle,
        .whale-express-art .courier,
        .whale-express-art .tail,
        .whale-express-art .fin { animation: none; }
      }
    `;

    /** @param {string} id */
    function drawCourier(id) {
      return `
      <defs>
        <linearGradient id="${id}-back" x2=".3" y2="1">
          <stop stop-color="var(--whale-back-light)"/>
          <stop offset=".29" stop-color="var(--whale-back)"/>
          <stop offset="1" stop-color="var(--whale-shadow)"/>
        </linearGradient>
        <radialGradient id="${id}-belly" cx=".91" cy=".05" r=".72">
          <stop stop-color="var(--whale-letter-light)"/>
          <stop offset="1" stop-color="var(--whale-belly)"/>
        </radialGradient>
        <linearGradient id="${id}-water" x2="1" y2="1">
          <stop stop-color="var(--whale-bubble)" stop-opacity=".22"/>
          <stop offset="1" stop-color="var(--whale-bubble)" stop-opacity="0"/>
        </linearGradient>
        <filter id="${id}-paper">
          <feTurbulence type="fractalNoise" baseFrequency=".82" numOctaves="3" seed="6"/>
          <feColorMatrix type="saturate" values="0"/>
          <feComposite in2="SourceGraphic" operator="in"/>
        </filter>
      </defs>
      <path d="M8 0 H19 L52 54 H45Z M26 0 H31 L68 53 H61Z" fill="url(#${id}-water)"/>
      <path d="M0 45 Q18 40 31 47 Q41 53 58 47 T88 50 T120 43 V58 H0Z"
        fill="var(--whale-reef)" opacity=".15"/>
      <path d="M0 47 Q20 42 36 49 T75 50 T120 45 V58 H0Z" fill="var(--whale-reef)" opacity=".35"/>
      <path d="M12 57 Q16 48 10 44 M15 57 Q19 51 22 50 M108 57 Q102 48 105 44
               M109 57 Q108 50 115 45 M111 57 Q114 52 118 52"
        fill="none" stroke="var(--whale-coral)" stroke-width="1.35" stroke-linecap="round"/>
      <g class="bubble" stroke="var(--whale-bubble)" fill="none" opacity=".65">
        <circle cx="14" cy="24" r="2.6"/><circle cx="21" cy="16" r="1.25"/>
        <circle cx="103" cy="16" r="2"/><circle cx="111" cy="10" r=".8"/>
        <path d="M9 34h.3m28 8h.4m59-31h.3m16 27h.3m-17 8h.4" stroke-linecap="round"/>
      </g>
      <g class="courier" stroke="var(--whale-ink)" stroke-width="1.25" stroke-linejoin="round">
        <path class="tail" fill="url(#${id}-back)"
          d="M43 34 C33 37 28 31 25 26 C18 27 13 22 14 17
             C20 16 24 19 26 21 C27 16 31 13 36 14 C38 20 34 25 31 26 C34 30 40 28 44 28Z"/>
        <path fill="url(#${id}-back)"
          d="M33 31 C41 33 40 22 49 18 C58 11 74 11 84 17 C93 22 97 32 91 38
             C85 45 69 47 55 43 C45 40 40 36 33 33Z"/>
        <path fill="url(#${id}-belly)" stroke="none"
          d="M45 35 C56 39 65 40 77 37 C82 36 88 31 93 33 C92 40 80 45 67 44 C56 44 49 41 45 35Z"/>
        <path d="M49 23 Q58 16 69 16 M54 23 Q61 19 66 19"
          fill="none" stroke="var(--whale-wash)" stroke-linecap="round" opacity=".88"/>
        <path d="M43 31l4-3m-1 5l5-4m-1 5l4-3m16 10l3-2m1 3l3-2"
          fill="none" stroke="var(--whale-wash)" stroke-width=".6" stroke-linecap="round" opacity=".6"/>
        <path d="M56 17 Q55 11 60 7 Q68 4 74 10 L75 14 Q77 14 80 15
             Q79 18 73 17 L58 19Z" fill="var(--whale-cap)"/>
        <circle cx="70" cy="12" r="1.9" fill="#ffc658" stroke="none"/>
        <ellipse cx="78.5" cy="24" rx="2.3" ry="2.6" fill="#142440" stroke="none"/>
        <circle cx="79.1" cy="23.3" r=".8" fill="#fff8e6" stroke="none"/>
        <ellipse cx="76" cy="29" rx="3.6" ry="1.7" fill="#f1a6a6" stroke="none"/>
        <path class="fin" fill="url(#${id}-back)"
          d="M61 31 Q67 34 64 38 Q61 42 54 42 Q53 38 57 34"/>
        <g class="letter" stroke="#935c2d" stroke-width=".9">
          <rect x="87" y="30" width="17" height="12" rx="1.6" fill="#ffd15e"/>
          <path d="M88 31 L95.5 37 L103 31" fill="#ffe69a"/>
          <circle cx="95.5" cy="37" r="1.45" fill="#cc6250" stroke="none"/>
        </g>
        <path class="mouth" d="M83 31 Q86 34 89 31" fill="none" stroke="#253354" stroke-linecap="round"/>
      </g>
      <rect width="120" height="58" fill="var(--whale-grain)" filter="url(#${id}-paper)"/>
      `;
    }

    function Courier() {
      const id = useId();
      // Preserve the SVG descendants and their animation timelines on receipt updates.
      const [art] = useState(() => ({ __html: drawCourier(id) }));
      return createElement('svg', {
        className: 'whale-express-art',
        viewBox: '0 0 120 58',
        width: 120,
        height: 58,
        'aria-hidden': 'true',
        focusable: 'false',
        dangerouslySetInnerHTML: art,
      });
    }

    /** @param {{ letters: Letter[], action?: CourierAction, receipt: Receipt, selectedId?: string, detailId: string, selectLetter: (id: string) => void }} props */
    function CourierScene({ letters, action, receipt, selectedId, detailId, selectLetter }) {
      const ocean = useRef(/** @type {HTMLDivElement | null} */ (null));
      const submission = receipt?.stage === 'accepted' ? receipt.evidence
        : receipt?.stage === 'submitting' ? receipt : undefined;
      const previousSubmission = useRef(/** @type {typeof submission} */ (undefined));
      const stage = receipt?.stage;
      useLayoutEffect(() => {
        const scene = ocean.current;
        if (scene === null) return;
        const fresh = submission !== previousSubmission.current;
        previousSubmission.current = submission;
        if (action !== undefined) {
          delete scene.dataset.whaleSubmitMotion;
          // A bottle that joins an active delivery uses the same document timeline as the whale.
          for (const animation of scene.getAnimations({ subtree: true })) {
            if (animation instanceof CSSAnimation && animation.animationName.startsWith('whale-express-motion-')) {
              animation.startTime = action.startedAt;
            }
          }
        } else if (submission === undefined) {
          delete scene.dataset.whaleSubmitMotion;
        } else if (fresh && (stage === 'submitting' || stage === 'accepted')) {
          if (scene.dataset.whaleSubmitMotion === stage) {
            // React can commit two accepted submissions without painting the intermediate sending phase.
            delete scene.dataset.whaleSubmitMotion;
            scene.getAnimations({ subtree: true });
          }
          scene.dataset.whaleSubmitMotion = stage;
        }
      }, [action, stage, submission]);
      const actors = new Set(action?.ids);
      const bottles = letters.filter(({ id, status, target, lastStatus }) => status === 'queued' || status === 'claimed'
        || (status === 'unknown' && target !== undefined && lastStatus !== 'accepted')
        || (status === 'delivered' && action?.kind === 'deliver' && actors.has(id)));
      return createElement('div', {
        ref: ocean, 'data-whale-ocean': true, 'data-whale-action': action?.kind, 'data-whale-action-step': action?.step,
        'data-whale-action-beat': action === undefined ? undefined : action.beat % 2,
      }, createElement(Courier, {}),
        bottles.length === 0 ? null : createElement('div', { className: 'whale-express-bottles' },
          ...bottles.map(({ id, status, target, text }, index) => createElement('button', {
            key: id, type: 'button', 'data-whale-bottle': id, 'data-whale-status': status, 'data-whale-target': target,
            'data-whale-bottle-motion': actors.has(id) ? action?.kind : undefined,
            'aria-label': `${target === 'next-step' ? '本轮插话' : '下一轮'}漂流瓶 ${index + 1} · ${letterStatus[status]} · ${text.slice(0, 40)}`,
            'aria-expanded': selectedId === id, 'aria-controls': selectedId === id ? detailId : undefined,
            onClick: () => selectLetter(id),
          }, createElement('span', { className: 'whale-express-bottle', 'aria-hidden': 'true' })))));
    }

    /** @param {{ since: number }} props */
    function WaitingDuration({ since }) {
      const elapsed = () => Math.floor((performance.now() - since) / 1000);
      const [seconds, setSeconds] = useState(elapsed);
      useEffect(() => {
        const timer = setInterval(() => setSeconds(elapsed()), 1000);
        return () => clearInterval(timer);
      }, [since]);
      return createElement('time', { className: 'whale-express-time', dateTime: `PT${seconds}S` }, `已等待 ${seconds} 秒`);
    }

    /** @typedef {import('./dsh-contract').SessionBinding} SessionBinding */
    /** @typedef {{ turn: number, startSeq: number, deadline: number, received?: boolean, outcome?: string }} StopRequest */
    /** @typedef {{ mode: 'urgent' | 'queue', accepted?: boolean, canceled?: boolean, postmark?: StepLocation }} UrgentSubmission */
    /** @typedef {{ id: string, text: string, submission: UrgentSubmission }} PriorUrgentDraft */
    /** @typedef {{ id: string, text: string, oldIds: string[], stop?: StopRequest, submission?: UrgentSubmission, previous?: PriorUrgentDraft[] }} UrgentDraft */
    /** @typedef {{ sessionId: string, binding: SessionBinding, connection: ClientContext['connection'] }} UrgentSession */

    const urgentStopTimeout = 10_000;

    /** @param {ReturnType<SessionBinding['eventSource']['getSnapshot']>['entries']} entries */
    function activeTurn(entries) {
      const event = entries.findLast(entry => entry.type === 'event'
        && (entry.event.type === 'turn/start' || entry.event.type === 'turn/end'))?.event;
      if (event?.type === 'turn/start' && event.data.turn !== undefined) {
        return { turn: event.data.turn, startSeq: event.seq };
      }
    }

    /** @param {StopRequest | undefined} request @param {boolean} running @param {boolean} ready @param {boolean} timedOut */
    function foregroundLabel(request, running, ready, timedOut) {
      if (request?.outcome === 'aborted') return 'DSH 已确认该轮前台任务停止。';
      if (request?.outcome !== undefined) return 'DSH 已确认该轮前台任务结束。';
      if (request === undefined) return !ready ? '前台状态待核实。' : running ? '前台任务正在运行。' : '当前无运行中的前台任务。';
      if (timedOut) return '等待前台停止超时，前台尚未确认停止。';
      if (request.received) return 'DSH 已受理停止请求，等待前台停止。';
      return request.received === false ? '停止请求结果待核实。' : '正在请求停止前台任务。';
    }

    /** @param {string} sessionId */
    const urgentStorageKey = sessionId => 'whale-express:urgent:' + sessionId;

    /** @param {string} sessionId @returns {UrgentDraft | undefined} */
    function loadUrgentDraft(sessionId) {
      try {
        const raw = sessionStorage.getItem(urgentStorageKey(sessionId));
        if (raw === null) return undefined;
        const draft = JSON.parse(raw);
        if (typeof draft.id === 'string' && typeof draft.text === 'string'
          && Array.isArray(draft.oldIds) && draft.oldIds.every(/** @param {unknown} id */ id => typeof id === 'string')) {
          if (Array.isArray(draft.previous)) {
            draft.previous = draft.previous.filter(/** @param {PriorUrgentDraft | null} entry */ entry => entry !== null
              && typeof entry.id === 'string' && typeof entry.text === 'string'
              && (entry.submission?.mode === 'urgent' || entry.submission?.mode === 'queue'));
          } else {
            delete draft.previous;
          }
          return draft;
        }
      } catch {
        // A browser storage failure cannot silently create a new submission for an old draft.
      }
      return undefined;
    }

    /** @param {string} sessionId @param {UrgentDraft} draft */
    function storeUrgentDraft(sessionId, draft) {
      sessionStorage.setItem(urgentStorageKey(sessionId), JSON.stringify(draft));
    }

    /** @param {Letter} letter */
    const letterIdentity = letter => letter.requestId ?? letter.id;

    /** @template T @param {import('./dsh-contract').Observable<T>} source */
    function useBoundSnapshot(source) {
      const observe = useMemo(() => ({
        subscribe: source.subscribe.bind(source),
        getSnapshot: source.getSnapshot.bind(source),
      }), [source]);
      return useSyncExternalStore(observe.subscribe, observe.getSnapshot);
    }

    /** @param {UrgentSubmission | undefined} submission @param {Letter | undefined} letter @param {boolean} reconciling */
    function urgentDeliveryLabel(submission, letter, reconciling) {
      if (submission === undefined) return '紧急稿待确认。';
      const postmark = submission.postmark ?? letter?.postmark;
      if (postmark !== undefined) return '新信已写入' + stepLabel(postmark) + '。';
      if (submission.canceled || letter?.status === 'canceled') return '新信已从队列撤回。';
      if (!reconciling && letter?.status === 'claimed') return '新信已领取，等待写入。';
      if (!reconciling && letter?.status === 'queued') return '新信已进入下一轮队列。';
      if (submission.accepted || letter?.status === 'accepted') return 'DSH 已接收新信，当前去向待核实。';
      return '新信原提交待核实。';
    }

    /** @param {UrgentSubmission} submission @param {Letter | undefined} letter */
    function reconcileUrgentSubmission(submission, letter) {
      if (letter === undefined || submission.postmark !== undefined || submission.canceled) return submission;
      if (letter.postmark !== undefined) {
        const { turn, step } = letter.postmark;
        return { ...submission, accepted: true, postmark: { turn, step } };
      }
      if (letter.status === 'canceled') return { ...submission, accepted: true, canceled: true };
      if (!submission.accepted && (letter.status !== 'unknown' || letter.lastStatus !== undefined)) {
        return { ...submission, accepted: true };
      }
      return submission;
    }

    /** @param {Mailbox} mailbox */
    function pendingLetterIds(mailbox) {
      return mailbox.letters.filter(letter => letter.status === 'queued' || letter.status === 'claimed'
        || letter.status === 'accepted' || letter.lastStatus !== undefined).map(letterIdentity);
    }

    /** @param {Mailbox} mailbox @param {UrgentDraft | undefined} draft @param {string[]} currentIds */
    function urgentReviewRows(mailbox, draft, currentIds) {
      const byId = new Map(mailbox.letters.map(letter => [letterIdentity(letter), letter]));
      const oldIds = new Set(draft?.oldIds ?? []);
      if (draft?.submission === undefined) for (const id of currentIds) oldIds.add(id);
      const byMessageId = new Map(mailbox.letters.map(letter => [letter.id, letterIdentity(letter)]));
      const orderedIds = [...new Set([
        ...mailbox.pendingOrder.map(id => byMessageId.get(id) ?? id).filter(id => oldIds.has(id)),
        ...oldIds,
      ])];
      return orderedIds.map(id => {
        const letter = byId.get(id);
        const destination = letter?.target === 'next-step' ? '本轮下一步 · ' : letter?.target === 'next-turn' ? '下一轮 · ' : '';
        const status = letter?.postmark === undefined ? letterStatus[letter?.status ?? 'unknown'] : '已写入' + stepLabel(letter.postmark);
        return { id, text: letter?.text ?? '旧消息', destination, status };
      });
    }

    /** @param {Mailbox} mailbox @param {ReturnType<typeof urgentReviewRows>} rows
     * @param {boolean} running @param {ReturnType<typeof activeTurn>} foreground @param {StopRequest | undefined} stop */
    function urgentReviewStamp(mailbox, rows, running, foreground, stop) {
      return JSON.stringify([mailbox.queueRevision, rows, running, foreground?.startSeq, stop?.startSeq, stop?.outcome]);
    }

    /** @param {UrgentSession & { mailbox: Mailbox, letters: ReturnType<typeof observeLetters> }} props */
    function UrgentDelivery({ sessionId, binding, connection, mailbox, letters }) {
      const snapshot = useBoundSnapshot(binding.session);
      const events = useBoundSnapshot(binding.eventSource);
      const ready = !mailbox.reconciling && snapshot.openState === 'open';
      const foreground = snapshot.running ? activeTurn(events.entries) : undefined;
      const [draft, setDraft] = useState(() => loadUrgentDraft(sessionId));
      const [reviewed, setReviewed] = useState(() => /** @type {string | null} */ (null));
      const [needsReview, setNeedsReview] = useState(() => false);
      const [rejectedReview, setRejectedReview] = useState(() => /** @type {string | null} */ (null));
      const [asQueue, setAsQueue] = useState(() => false);
      const [storageUnavailable, setStorageUnavailable] = useState(() => false);
      const [confirmNewDraft, setConfirmNewDraft] = useState(() => false);
      const [open, setOpen] = useState(() => draft !== undefined);
      const [now, setNow] = useState(() => Date.now());
      const stop = draft?.stop;
      const newerTurn = stop?.outcome !== undefined && foreground !== undefined && foreground.startSeq > stop.startSeq;
      const timedOut = stop !== undefined && stop.outcome === undefined && now >= stop.deadline;
      const draftRef = useRef(draft);
      const mounted = useRef(false);
      useEffect(() => {
        mounted.current = true;
        /** @param {StorageEvent} event */
        function refresh(event) {
          if (event.key !== urgentStorageKey(sessionId)) return;
          const saved = loadUrgentDraft(sessionId);
          draftRef.current = saved;
          setDraft(saved);
          setReviewed(null);
          setNeedsReview(true);
        }
        window.addEventListener('storage', refresh);
        return () => {
          mounted.current = false;
          window.removeEventListener('storage', refresh);
        };
      }, [sessionId]);
      const currentIds = useMemo(() => pendingLetterIds(mailbox), [mailbox.letters]);

      /** @param {UrgentDraft} next @param {boolean} [requireDurable] */
      function save(next, requireDurable = false) {
        let stored = false;
        try {
          storeUrgentDraft(sessionId, next);
          stored = true;
        } catch {
          // Keep the draft available in this view, but require durable identity before dispatch.
        }
        setStorageUnavailable(!stored);
        if (stored || !requireDurable) {
          draftRef.current = next;
          setDraft(next);
        }
        return stored;
      }

      useEffect(() => {
        const current = draftRef.current;
        if (current === undefined || current.submission !== undefined) return;
        const ids = [...new Set([...current.oldIds, ...currentIds])];
        if (ids.length > current.oldIds.length) save({ ...current, oldIds: ids });
      }, [currentIds]);

      useEffect(() => {
        if (stop === undefined || stop.outcome !== undefined) return;
        const timer = setTimeout(() => setNow(Date.now()), Math.max(0, stop.deadline - Date.now()));
        return () => clearTimeout(timer);
      }, [stop?.deadline, stop?.outcome]);

      useEffect(() => {
        const current = draftRef.current;
        const request = current?.stop;
        if (current === undefined || request === undefined || request.outcome !== undefined || !ready) return;
        const ending = events.entries.find(({ type, event }) => type === 'event' && event.seq > request.startSeq
          && event.type === 'turn/end' && event.data.turn === request.turn)?.event;
        if (ending?.data.reason?.kind !== undefined) {
          save({ ...current, stop: { ...request, outcome: ending.data.reason.kind } });
        }
      }, [events, ready, stop?.startSeq]);

      const byRequestId = new Map(mailbox.letters.map(letter => [letter.requestId, letter]));
      const submittedLetter = draft?.submission === undefined ? undefined : byRequestId.get(draft.id);
      useEffect(() => {
        const current = draftRef.current;
        if (current === undefined) return;
        const submission = current.submission === undefined ? undefined
          : reconcileUrgentSubmission(current.submission, byRequestId.get(current.id));
        const previous = current.previous?.map(entry => {
          const settled = reconcileUrgentSubmission(entry.submission, byRequestId.get(entry.id));
          return settled === entry.submission ? entry : { ...entry, submission: settled };
        });
        if (submission !== current.submission || previous?.some((entry, index) => entry !== current.previous?.[index])) {
          save({ ...current, submission, previous });
        }
      }, [mailbox.letters, draft?.id]);

      if (snapshot.subagent || snapshot.removed) return null;

      async function requestStop() {
        const current = draftRef.current;
        const currentSnapshot = binding.session.getSnapshot();
        const turn = activeTurn(binding.eventSource.getSnapshot().entries);
        if (current === undefined || current.submission !== undefined || foreground === undefined
          || !ready || letters.readCurrent().reconciling || connection.state.getSnapshot() !== 'connected' || !navigator.onLine
          || !currentSnapshot.running || turn?.startSeq !== foreground.startSeq
          || currentSnapshot.openState !== 'open' || currentSnapshot.removed || currentSnapshot.subagent
          || binding.session.sessionId !== sessionId
          || (current.stop !== undefined && (current.stop.outcome === undefined || turn.startSeq <= current.stop.startSeq))) return;
        const request = { ...turn, deadline: Date.now() + urgentStopTimeout };
        setAsQueue(false);
        setNow(Date.now());
        save({ ...current, stop: request });
        let received = false;
        try {
          const result = await binding.session.cancel();
          received = result.ok && result.value.accepted;
        } catch {
          // DSH cancels by session. Only the observed end of the displayed turn settles its status.
        }
        const latest = draftRef.current;
        if (mounted.current && latest?.stop?.startSeq === request.startSeq && latest.stop.deadline === request.deadline) {
          save({ ...latest, stop: { ...latest.stop, received } });
        }
      }

      const reviewRows = urgentReviewRows(mailbox, draft, currentIds);
      const reviewStamp = urgentReviewStamp(mailbox, reviewRows, snapshot.running, foreground, stop);
      const reviewCurrent = ready && reviewed === reviewStamp && rejectedReview !== reviewStamp;
      const mayConvert = newerTurn || (stop !== undefined && stop.outcome === undefined && (timedOut || stop.received === false));
      const maySend = reviewCurrent && mailbox.queueRevision !== undefined && !storageUnavailable && nonEmpty(draft?.text)
        && (asQueue ? mayConvert : !snapshot.running && (stop === undefined || stop.outcome !== undefined));

      async function submitUrgent() {
        const current = draftRef.current;
        const actual = binding.session.getSnapshot();
        if (!maySend || current === undefined || current.submission !== undefined || !nonEmpty(current.text)
          || connection.state.getSnapshot() !== 'connected' || !navigator.onLine || actual.openState !== 'open'
          || actual.subagent || actual.removed || binding.session.sessionId !== sessionId
          || (!asQueue && actual.running)) return;
        const currentMailbox = letters.readCurrent();
        const currentRows = urgentReviewRows(currentMailbox, current, pendingLetterIds(currentMailbox));
        const currentTurn = actual.running ? activeTurn(binding.eventSource.getSnapshot().entries) : undefined;
        if (currentMailbox.reconciling || currentMailbox.queueRevision === undefined
          || urgentReviewStamp(currentMailbox, currentRows, actual.running, currentTurn, current.stop) !== reviewed) return;
        const submission = /** @type {UrgentSubmission} */ ({ mode: asQueue ? 'queue' : 'urgent' });
        // Record intent before invoking DSH. The saved draft id is also the native prompt request id.
        if (!save({ ...current, submission }, true)) return;
        try {
          const result = await connection.rpc.call('/whale-express', 'queue', {
            kind: 'urgent', sessionId, text: current.text, requestId: current.id, mode: submission.mode,
            queueRevision: currentMailbox.queueRevision, turnStart: currentTurn?.startSeq ?? null,
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          }, AbortSignal.timeout(8000));
          const latest = draftRef.current;
          if (!result.ok || result.value === null || typeof result.value !== 'object' || !('kind' in result.value)) return;
          const stale = result.value.kind === 'urgent-stale';
          if (stale || result.value.kind === 'urgent-recheck') {
            if (mounted.current && latest?.id === current.id) {
              if (save({ ...latest, submission: undefined }, true)) {
                setRejectedReview(stale ? reviewed : null);
                setReviewed(null);
                setNeedsReview(true);
              }
            } else {
              const stored = loadUrgentDraft(sessionId);
              if (stored?.id === current.id && stored.submission !== undefined && !stored.submission.accepted) {
                storeUrgentDraft(sessionId, { ...stored, submission: undefined });
                window.dispatchEvent(new StorageEvent('storage', { key: urgentStorageKey(sessionId) }));
              }
            }
            return;
          }
          if (result.value.kind !== 'urgent-accepted' || !mounted.current || latest === undefined) return;
          if (latest.id === current.id && latest.submission !== undefined) {
            save({ ...latest, submission: { ...latest.submission, accepted: true } });
          } else if (latest.previous?.some(entry => entry.id === current.id)) {
            const previous = latest.previous.map(entry => entry.id === current.id
              ? { ...entry, submission: { ...entry.submission, accepted: true } } : entry);
            save({ ...latest, previous });
          }
        } catch {
          // Loss of the reply is ambiguous. The existing mailbox reconciles the original id.
        }
      }

      function startNewDraft() {
        const current = draftRef.current;
        const submission = current?.submission;
        if (current === undefined || submission === undefined) return;
        const settled = submission.postmark !== undefined || submission.canceled;
        if (!settled && !confirmNewDraft) return;
        const previous = settled ? current.previous : [
          ...current.previous ?? [], { id: current.id, text: current.text, submission },
        ];
        if (!save({ id: crypto.randomUUID(), text: '', oldIds: currentIds, previous }, true)) return;
        setReviewed(null);
        setAsQueue(false);
        setConfirmNewDraft(false);
      }

      const reviewText = reviewed === null && !needsReview ? '查看旧消息队列' : '重新核对旧消息队列';
      return createElement('details', { 'data-whale-urgent': true, open },
        createElement('summary', {
          onClick(/** @type {{ preventDefault(): void }} */ event) {
            event.preventDefault();
            setOpen(!open);
            if (draftRef.current !== undefined) return;
            save({ id: crypto.randomUUID(), text: '', oldIds: currentIds });
          },
        }, '紧急投递'),
        draft === undefined ? null : createElement('div', { style: { display: 'grid', gap: '0.4rem', paddingBlock: '0.35rem' } },
          createElement('div', { role: 'status' }, '旧消息仍可能继续执行。停止前台任务不会暂存旧信。'),
          createElement('div', { role: 'status', 'data-whale-urgent-foreground': true },
            foregroundLabel(stop, snapshot.running, ready, timedOut)),
          ready && newerTurn ? createElement('div', { role: 'status' }, '新一轮前台任务正在运行。') : null,
          stop !== undefined && stop.outcome === undefined && timedOut
            ? createElement('div', null, '可查看原生会话手动处理当前任务。') : null,
          createElement('label', null, '紧急稿', createElement('textarea', {
            value: draft.text, rows: 3, readOnly: draft.submission !== undefined, style: { display: 'block', width: '100%', boxSizing: 'border-box', resize: 'vertical' },
            onChange(/** @type {{ currentTarget: HTMLTextAreaElement }} */ event) {
              const current = draftRef.current;
              const text = event.currentTarget.value;
              if (current !== undefined && current.submission === undefined && current.text !== text) {
                // Browser tab duplication can copy the unsent draft. Different text needs a different submission identity.
                save({ ...current, id: crypto.randomUUID(), text });
              }
            },
          })),
          createElement('div', { role: 'status', 'data-whale-urgent-delivery': true },
            draft.submission?.mode === 'queue' ? '普通排队 · ' : '',
            urgentDeliveryLabel(draft.submission, submittedLetter, mailbox.reconciling)),
          storageUnavailable ? createElement('div', { role: 'status' }, '浏览器无法保存紧急稿，本页仍保留稿件。') : null,
          createElement('div', { style: { display: 'flex', gap: '0.4rem', flexWrap: 'wrap' } },
          (stop === undefined || newerTurn) && draft.submission === undefined ? createElement('button', {
            type: 'button', disabled: !ready || foreground === undefined,
            onClick: requestStop,
          }, newerTurn ? '请求停止当前前台任务' : '请求停止前台任务') : null,
          createElement('button', {
            type: 'button', disabled: !ready || reviewStamp === rejectedReview,
            onClick: () => { setReviewed(reviewStamp); setRejectedReview(null); setNeedsReview(false); },
          }, reviewText),
          mayConvert && !asQueue && draft.submission === undefined ? createElement('button', {
            type: 'button', onClick: () => setAsQueue(true),
          }, '转为普通排队') : null),
          reviewed === null ? null : createElement('div', null,
            createElement('div', null, mailbox.reconciling ? '正在核对 DSH 队列。' : '需要处理时，可使用 DSH 原生队列和聊天中的待投递插话。'),
            reviewRows.length === 0 && reviewCurrent && mailbox.queueRevision !== undefined
              ? createElement('div', null, '当前没有待处理旧信。') : null,
            createElement('ul', { style: { maxHeight: '9rem', overflowY: 'auto', marginBlock: '0.25rem' } },
              ...reviewRows.map(({ id, text, destination, status }) =>
                createElement('li', { key: id, 'data-whale-urgent-old': true }, text, ' · ', destination, status)))),
          (needsReview || (reviewed !== null && ready && !reviewCurrent)) && draft.submission === undefined
            ? createElement('div', { role: 'status' }, '会话状态有变化，请重新核对旧消息队列。') : null,
          asQueue && draft.submission === undefined && mayConvert
            ? createElement('div', { role: 'status' }, '原任务可能继续运行。确认后，新信将进入 DSH 普通队列。') : null,
          reviewed !== null && draft.submission === undefined ? createElement('div', { style: { display: 'flex', gap: '0.4rem', flexWrap: 'wrap' } },
            createElement('button', { type: 'button', disabled: !maySend, onClick: submitUrgent },
              asQueue ? '确认转为普通排队' : '确认发送紧急信'),
            asQueue ? createElement('button', { type: 'button', onClick: () => setAsQueue(false) }, '继续等待') : null,
          ) : null,
          draft.submission === undefined ? null : draft.submission.postmark !== undefined || draft.submission.canceled
            ? createElement('button', { type: 'button', onClick: startNewDraft }, '新建紧急稿')
            : confirmNewDraft ? createElement('div', null,
              createElement('p', null, '原稿将只读保留，继续核对原提交。'),
              createElement('button', { type: 'button', onClick: startNewDraft }, '确认另建空白紧急稿'),
              createElement('button', { type: 'button', onClick: () => setConfirmNewDraft(false) }, '保留当前稿件'))
              : createElement('button', { type: 'button', onClick: () => setConfirmNewDraft(true) }, '另建空白紧急稿'),
          ...(draft.previous ?? []).map(entry => createElement('div', { key: entry.id },
            createElement('label', null, '原紧急稿', createElement('textarea', {
              value: entry.text, readOnly: true, rows: 2, style: { display: 'block', width: '100%', boxSizing: 'border-box' },
            })),
            createElement('div', { role: 'status' },
              entry.submission.mode === 'queue' ? '普通排队 · ' : '',
              urgentDeliveryLabel(entry.submission, byRequestId.get(entry.id), mailbox.reconciling)))),
        ));
    }

    /** @param {{ receipts?: ReturnType<typeof observeReceipts>, letters?: ReturnType<typeof observeLetters>, management?: QueueManagement, urgent?: UrgentSession }} props */
    function ReceiptDock({ receipts, letters, management, urgent }) {
      const source = receipts ?? unavailable;
      const receipt = useSyncExternalStore(source.subscribe, source.getSnapshot);
      const letterSource = letters ?? unavailable;
      const mailbox = useSyncExternalStore(letterSource.subscribe, letterSource.getSnapshot);
      const detailId = useId();
      const [selection, setSelection] = useState(() => /** @type {{ source: typeof letterSource, id: string } | null} */ (null));
      const selected = selection?.source === letterSource
        ? mailbox?.letters.find(({ id }) => id === selection.id) : undefined;
      const closeLetter = () => setSelection(null);
      const showLetters = mailbox !== null && (mailbox.letters.length > 0 || mailbox.partial);
      const label = receipts === undefined ? '当前会话无法读取 DSH 受理状态' : labelFor(receipt);
      const waitingSince = receipt?.stage === 'accepted' ? receipt.waitingSince : undefined;
      return createElement('div', {
        'data-whale-express': receipts === undefined ? 'unavailable' : receipt?.stage ?? 'idle',
        style: label === '' && !showLetters ? undefined : {
          padding: '0.25rem 0.65rem', borderRadius: '0.65rem',
          background: 'color-mix(in srgb, currentColor 6%, transparent)',
        },
      }, createElement('div', { className: 'whale-express-receipt-row' },
        receipts === undefined ? null : createElement(CourierScene, {
          letters: mailbox?.letters ?? [], action: mailbox?.action, receipt, selectedId: selected?.id, detailId,
          selectLetter: id => setSelection(id === selected?.id ? null : { source: letterSource, id }),
        }),
        createElement('div', null,
          createElement('div', { role: 'status', 'aria-atomic': 'true' }, label),
          waitingSince === undefined ? null : createElement(WaitingDuration, { key: waitingSince, since: waitingSince }),
        )),
      receipt?.stage === 'accepted' ? createElement(TimingDetails, { timing: receipt.timing }) : null,
      mailbox !== null && management !== undefined && letters !== undefined ? createElement(LetterList, {
        ...mailbox, selected, closeLetter, detailId, management, observeContext: letters.observeContext,
      }) : null,
      urgent === undefined || letters === undefined || mailbox === null ? null : createElement(UrgentDelivery, {
        ...urgent, mailbox, letters, key: urgent.sessionId,
      }));
    }

    /** @param {import('./dsh-contract').ClientContext} ctx */
    function apply(ctx) {
      /** @type {Map<import('./dsh-contract').SessionBinding, { receipts: ReturnType<typeof observeReceipts>, letters: ReturnType<typeof observeLetters>, management: QueueManagement, urgent: UrgentSession, stop: () => void }>} */
      const byBinding = new Map();

      /** @type {Map<string, ReturnType<typeof createLetterHistory>>} */
      const inactiveLetterHistories = new Map();

      ctx.effect(() => {
        const style = document.createElement('style');
        style.textContent = dockStyles;
        document.head.append(style);
        return () => {
          style.remove();
          for (const observer of byBinding.values()) observer.stop();
          inactiveLetterHistories.clear();
        };
      });

      ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
        name: 'conversation.input.dock',
        id: 'whale-express',
        inject(sessionId) {
          const binding = ctx.sessions.binding(sessionId);
          if (binding === undefined) return {};
          const current = byBinding.get(binding);
          if (current !== undefined) return current;

          const input = ctx.conversation.input.for(binding.ctx).state;
          const receipts = observeReceipts(binding.session, input, ctx, sessionId);
          const history = inactiveLetterHistories.get(sessionId) ?? createLetterHistory();
          inactiveLetterHistories.delete(sessionId);
          const letters = observeLetters(binding, ctx, sessionId, history);
          const management = manageLetters(binding, ctx, letters);
          const stop = binding.ctx.effect(() => () => {
            management.dispose();
            receipts.dispose();
            letters.dispose();
            byBinding.delete(binding);
            inactiveLetterHistories.set(sessionId, history);
            if (inactiveLetterHistories.size > maxInactiveLetterHistories) {
              const oldest = inactiveLetterHistories.keys().next();
              if (!oldest.done) inactiveLetterHistories.delete(oldest.value);
            }
          });
          const observers = { receipts, letters, management, urgent: { sessionId, binding, connection: ctx.connection }, stop };
          byBinding.set(binding, observers);
          return observers;
        },
      }, ReceiptDock));
    }

    return { inject: ['slots', 'sessions', 'conversation', 'connection', 'remote', 'remote.session', 'uiSession'], apply };
  },
});
