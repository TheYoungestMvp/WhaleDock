// DSH's Web loader supplies its shared React runtime to this factory.
window.__ModuleLoader__.load({
  id: 'whale-express',
  factory(loadModule) {
    const { createElement, useEffect, useMemo, useRef, useState, useSyncExternalStore } = loadModule('react');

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
    /** @typedef {{ stage: 'submitting' | 'unconfirmed' } | { stage: 'accepted', evidence: Pick<PendingSubmission, 'requestId' | 'placement'>, waiting: boolean, timing?: Timing } | null} Receipt */

    /** @param {unknown} value */
    const nonEmpty = value => typeof value === 'string' && /\S/u.test(value);

    /** @param {OutputTimes} times @param {import('./dsh-contract').ModelChunk} chunk @param {number} at @param {boolean} visible */
    function recordOutput(times, chunk, at, visible) {
      if (!Number.isSafeInteger(at)) return;
      const block = chunk.type === 'block-end' ? chunk.block : undefined;
      const body = (chunk.type === 'text-delta' && nonEmpty(chunk.text))
        || (block?.type === 'text' && nonEmpty(block.text));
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
    /** @typedef {import('./dsh-contract').Inbox} Inbox */
    /** @typedef {{ turn: number, step: number }} StepLocation */
    /** @typedef {{ seq: number, time: number }} EventPosition */
    /** @typedef {StepLocation & EventPosition} Postmark */
    /** @typedef {{ message: InboxMessage, target?: InboxTarget, admission?: EventPosition, postmark?: Postmark, seq?: number, claim?: number, returned?: number, status: 'queued' | 'claimed' | 'canceled' | 'delivered' | 'unknown' }} InboxRecord */
    /** @typedef {{ id: string, requestId?: string, target?: InboxTarget, text: string, status: InboxRecord['status'] | 'accepted', lastStatus?: 'queued' | 'claimed' | 'accepted', returned?: number, admissionTime?: number, observedAt?: number, waitMs?: number, postmark?: Postmark, responseConfirmed?: boolean, actions?: string }} Letter */
    /** @typedef {{ letters: Letter[], reconciling: boolean, partial: boolean, queueRevision?: number, pendingOrder: string[] }} Mailbox */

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

    /** @param {StepLocation} location */
    const stepKey = ({ turn, step }) => `${turn}:${step}`;

    /** @param {InboxMessage} message */
    function preview(message) {
      const text = message.content.filter(block => block.type === 'text').map(block => block.text).join('\n').trim();
      const attachment = message.content.some(block => block.type === 'file' || block.type === 'image');
      return [text, attachment ? '含附件' : ''].filter(Boolean).join(' · ') || '消息';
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
                message, target, seq, status: 'queued', returned: returned ? seq : previous?.returned,
                admission: previous === undefined && complete && !inheritedIds.has(message.id)
                  ? { seq, time } : previous?.admission,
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
    function observeLetters({ session, eventSource }, { connection, remote }, sessionId, history) {
      const inbox = session.projections.faceOf('inbox');
      /** @type {Set<() => void>} */
      const listeners = new Set();
      const { known, observed, acceptedEchoes, confirmedCancellations, confirmedResponses } = history;
      /** @type {Mailbox} */
      let mailbox = { letters: [], reconciling: true, partial: false, pendingOrder: [] };
      let fold = foldInbox(false, known);
      let needsQueueBaseline = false;
      let historyGeneration = session.getSnapshot().openState === 'open' ? connection.generation.getSnapshot()?.id : undefined;
      let cancellationGeneration = connection.generation.getSnapshot()?.id;
      let cancellationCheckedThrough = -1;
      let cancellationReadThrough = -1;
      /** @type {AbortController | undefined} */
      let cancellationRead;
      let scheduled = false;
      let disposed = false;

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
        const projectionSeq = session.projections.seqOf('inbox');
        // An inbox snapshot may arrive on its own stream before or after the matching journal records.
        const synchronized = current && projectionSeq !== undefined && projectionSeq >= fold.inboxSeq && projectionSeq <= fold.journalSeq;
        const projection = synchronized ? inbox.getSnapshot() : undefined;
        if (projection !== undefined && projectionSeq !== undefined) {
          history.inboxBaseline = { seq: projectionSeq, inbox: projection };
          if (needsQueueBaseline) needsQueueBaseline = !fold.seedPending(projection);
        }
        for (const echo of pendingSubmissions) acceptedEchoes.set(echo.requestId, echo);
        /** @type {Map<string, { message: InboxMessage, target: InboxTarget }>} */
        const pending = new Map();
        for (const target of inboxTargets) {
          for (const message of projection?.[target] ?? []) {
            if (message.source.kind === 'user') pending.set(message.id, { message, target });
          }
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
          known.set(id, { ...latest, admission, returned });
        }
        for (const [id, pendingRow] of pending) {
          if (!known.has(id) && !fold.records.has(id)) known.set(id, { ...pendingRow, status: 'queued' });
        }

        const now = performance.now();
        /** @type {Letter[]} */
        const next = [];
        for (const [id, record] of known) {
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
          const requestId = message.source.rpcId;
          if (requestId !== undefined) acceptedEchoes.delete(requestId);
          if ((status === 'queued' || status === 'claimed') && !observed.has(id)) observed.set(id, now);
          const mutable = !subagent || subagent.address.mode === 'continuable';
          const editable = message.content.every(block => block.type === 'text');
          const actions = status !== 'queued' ? undefined : target === 'next-step' ? '可在聊天中查看待投递插话'
            : target !== 'next-turn' || !mutable ? '可在 DSH 原生队列中查看'
            : `DSH 原生队列可${editable ? '编辑、' : ''}撤回${running ? '、改为本轮插话' : ''}`;
          if (postmark !== undefined && fold.respondedSteps.has(stepKey(postmark))) confirmedResponses.add(id);
          next.push({
            id, requestId, target, status, lastStatus, postmark, actions, returned: record.returned, text: preview(message),
            admissionTime: admission?.time,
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
            id: echo.requestId, requestId: echo.requestId, text: echo.text || '消息',
            target: echo.placement === 'queued' ? 'next-turn' : echo.placement === 'steering' ? 'next-step' : undefined,
            status: awaitingInbox ? 'accepted' : 'unknown', lastStatus: awaitingInbox ? undefined : 'accepted',
          });
        }
        const updated = {
          letters: next, reconciling: !current || (projectionSeq !== undefined && !synchronized),
          partial: eventSource.getSnapshot().hasMore,
          queueRevision: projection === undefined ? undefined : projectionSeq,
          pendingOrder: [...pending.keys()],
        };
        if (JSON.stringify(updated) === JSON.stringify(mailbox)) return;
        mailbox = updated;
        for (const listener of listeners) listener();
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
        needsQueueBaseline = hasMore;
        const baseline = history.inboxBaseline;
        const first = entries.find(entry => entry.type === 'event');
        // Reuse older queue positions only when the journal contains every later splice.
        let restoreBaseline = hasMore && baseline !== undefined && first !== undefined && first.event.seq <= baseline.seq + 1;
        for (const entry of entries) {
          if (entry.type !== 'event') continue;
          if (restoreBaseline && baseline !== undefined && entry.event.seq > baseline.seq) {
            needsQueueBaseline = !fold.seedPending(baseline.inbox);
            restoreBaseline = false;
          }
          fold.append(entry.event);
        }
      }

      const subscriptions = [session.subscribe(schedule), inbox.subscribe(schedule), connection.state.subscribe(schedule),
        connection.generation.subscribe(schedule),
        eventSource.subscribe(() => {
          const { change } = eventSource.getSnapshot();
          if (change.kind === 'replace' || change.kind === 'prepend') {
            if (change.kind === 'replace') historyGeneration = connection.generation.getSnapshot()?.id;
            rebuild();
            schedule();
          } else if (change.kind === 'append') {
            for (const entry of change.entries) if (entry.type === 'event') {
              fold.append(entry.event);
              schedule();
            }
          } else if (change.kind === 'settle-assistant' && change.entry !== undefined) {
            fold.append(change.entry.event);
            schedule();
          }
        })];
      rebuild();
      publish();
      return {
        getSnapshot: () => mailbox,
        readCurrent() {
          // The host snapshot may already contain a native acceptance before it notifies subscribers.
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

    /** @param {StepLocation} location */
    const stepLabel = ({ turn, step }) => `第 ${turn} 轮第 ${step} 步`;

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

    /** @param {Letter} letter @param {number} now */
    function renderLetter(letter, now) {
      const { id, target, text, status, lastStatus, returned, admissionTime, postmark, responseConfirmed, observedAt, waitMs, requestId, actions } = letter;
      const active = status === 'queued' || status === 'claimed';
      const wait = waitMs !== undefined ? `入队至写入 ${waitMs} ms`
        : active && observedAt !== undefined ? `距本页首次观察约 ${Math.floor(Math.max(0, now - observedAt) / 1000)} 秒` : '等待时间未知';
      const destination = target === undefined ? undefined : target === 'next-step' ? '本轮下一步' : '下一轮';
      return createElement('li', {
        key: `letter:${id}`, 'data-whale-letter': id, 'data-whale-request': requestId,
        'data-whale-target': target, 'data-whale-status': status, 'data-whale-wait-ms': waitMs,
        'data-whale-returned': returned === undefined ? undefined : true,
        style: { paddingBlock: '0.25rem' },
      }, createElement('div', {
        title: text, style: { textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' },
      }, text), createElement('div', null,
        destination === undefined ? null : `${destination} · `,
        postmark === undefined ? letterStatus[status]
          : createElement('strong', { 'data-whale-postmark': true }, `邮戳 · 已写入${stepLabel(postmark)}`),
        ` · ${wait}`,
        returned === undefined ? null : ' · 曾退回队列',
        returned !== undefined && active && admissionTime !== undefined
          ? ` · 首次入队 ${new Date(admissionTime).toLocaleTimeString()}` : null,
        lastStatus === undefined ? null : ` · 最后确认：${lastLetterStatus[lastStatus]}`),
      postmark === undefined ? null : createElement('div', null, responseConfirmed ? '该步模型服务已响应' : '该步模型回音待确认'),
      actions === undefined ? null : createElement('div', null, actions));
    }

    /** @param {Mailbox} props */
    function LetterList({ letters, reconciling, partial }) {
      const [open, setOpen] = useState(() => false);
      const [now, setNow] = useState(() => performance.now());
      const ticking = open && letters.some(({ status }) => status === 'queued' || status === 'claimed');
      useEffect(() => {
        if (!ticking) return;
        setNow(performance.now());
        const timer = setInterval(() => setNow(performance.now()), 1000);
        return () => clearInterval(timer);
      }, [ticking]);
      return createElement('details', {
        'data-whale-letters': true, 'data-whale-reconciling': reconciling ? true : undefined, open,
      }, createElement('summary', {
        onClick(/** @type {{ preventDefault(): void }} */ event) {
          event.preventDefault();
          setOpen(!open);
        },
      }, `消息追踪与送达回执（${letters.length}）${reconciling ? ' · 正在核对会话记录' : ''}`),
      partial ? createElement('div', null, '会话历史未全部加载，部分消息状态待核实。') : null,
      createElement('ol', { style: { maxHeight: '11rem', overflowY: 'auto', margin: '0.35rem 0', paddingInlineStart: '1.6rem' } },
        ...groupLetters(letters).map(group => {
          const [first] = group;
          if (group.length === 1 || first.postmark === undefined) return renderLetter(first, now);
          const key = stepKey(first.postmark);
          return createElement('li', {
            key: `batch:${key}`, 'data-whale-batch': key, style: { paddingBlock: '0.25rem' },
          }, createElement('strong', null, `同批回执 · ${stepLabel(first.postmark)} · ${group.length} 封`),
          createElement('ol', { style: { paddingInlineStart: '1.2rem' } }, ...group.map(letter => renderLetter(letter, now))));
        })));
    }

    /** @typedef {import('./dsh-contract').SessionBinding} SessionBinding */
    /** @typedef {{ turn: number, startSeq: number, deadline: number, received?: boolean, outcome?: string }} StopRequest */
    /** @typedef {{ mode: 'urgent' | 'queue', accepted?: boolean, canceled?: boolean, postmark?: StepLocation }} UrgentSubmission */
    /** @typedef {{ id: string, text: string, submission: UrgentSubmission }} PriorUrgentDraft */
    /** @typedef {{ id: string, text: string, oldIds: string[], stop?: StopRequest, submission?: UrgentSubmission, previous?: PriorUrgentDraft[] }} UrgentDraft */
    /** @typedef {Pick<ClientContext, 'connection' | 'remote' | 'uiSession'>} TaskHost */
    /** @typedef {{ sessionId: string, binding: SessionBinding, taskHost: TaskHost }} UrgentSession */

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

    /** @typedef {import('./dsh-contract').TaskAction} TaskAction */
    /** @typedef {import('./dsh-contract').JobRow} JobRow */
    /** @typedef {import('./dsh-contract').SubagentCatalogEntry} SubagentCatalogEntry */
    /** @typedef {'loading' | 'unavailable' | 'denied'} TaskReadFailure */
    /** @template T @typedef {{ state: TaskReadFailure } | { state: 'ready', value: T }} TaskRead */

    /** @param {TaskHost} host @param {string} id @param {TaskAction} action */
    function useTaskAccess({ uiSession }, id, action) {
      const [allowed, setAllowed] = useState(() => /** @type {boolean | undefined} */ (undefined));
      useEffect(() => {
        let active = true;
        setAllowed(false);
        const dispose = uiSession.whenAccess(id, action, () => {
          setAllowed(true);
          return () => { if (active) setAllowed(false); };
        });
        return () => { active = false; dispose(); };
      }, [uiSession, id, action]);
      return allowed;
    }

    /** Recheck the native permission in the same call stack as the user action.
     * @param {TaskHost} host @param {string} id @param {TaskAction} action */
    function canStopTask({ uiSession, connection }, id, action) {
      if (!navigator.onLine || connection.state.getSnapshot() !== 'connected') return false;
      let allowed = false;
      const release = uiSession.whenAccess(id, action, () => {
        allowed = true;
        return () => {};
      });
      release();
      return allowed;
    }

    /** @param {unknown} error */
    const accessDenied = error => error !== null && typeof error === 'object'
      && 'code' in error && (error.code === 'remote-access/denied' || error.code === 'gateway/interactions-forbidden');

    /** @template Frame, Value
     * @param {TaskHost['connection']} connection @param {boolean | undefined} allowed
     * @param {(signal: AbortSignal) => AsyncIterable<Frame>} open
     * @param {(previous: Value | undefined, frame: Frame) => Value | undefined} consume */
    function useTaskStream(connection, allowed, open, consume) {
      const online = useBoundSnapshot(connection.state) === 'connected';
      const generation = useBoundSnapshot(connection.generation)?.id;
      const observed = useRef(/** @type {{ generation?: number, open: typeof open, read: TaskRead<Value> } | undefined} */ (undefined));
      const [, setObserved] = useState(() => observed.current);
      useEffect(() => {
        if (!online || allowed !== true) return;
        const controller = new AbortController();
        /** @param {TaskRead<Value>} read */
        function publish(read) {
          if (controller.signal.aborted) return;
          observed.current = { generation, open, read };
          setObserved(observed.current);
        }
        publish({ state: 'loading' });
        void (async () => {
          try {
            let previous;
            for await (const frame of open(controller.signal)) {
              const next = consume(previous, frame);
              if (next !== undefined && next !== previous) publish({ state: 'ready', value: next });
              previous = next;
            }
            publish({ state: 'unavailable' });
          } catch (error) {
            publish({ state: accessDenied(error) ? 'denied' : 'unavailable' });
          }
        })();
        return () => {
          controller.abort();
          if (observed.current?.open === open) observed.current = undefined;
        };
      }, [online, generation, allowed, open, consume]);

      /** @returns {TaskRead<Value>} */
      function readCurrent() {
        if (allowed === false) return { state: 'denied' };
        if (connection.state.getSnapshot() !== 'connected') return { state: 'unavailable' };
        const current = observed.current;
        return allowed === true && current?.open === open && current.generation === connection.generation.getSnapshot()?.id
          ? current.read : { state: 'loading' };
      }
      return { read: readCurrent(), readCurrent };
    }

    /** @typedef {'requested' | 'unconfirmed' | 'denied' | 'unavailable'} TaskStopPhase */
    /** @param {string | number | undefined} attempt */
    function useTaskStop(attempt) {
      const latest = useRef(/** @type {{ attempt: string | number, phase: TaskStopPhase } | undefined} */ (undefined));
      const [request, setRequest] = useState(() => latest.current);
      return {
        phase: request?.attempt === attempt ? request?.phase : undefined,
        /** @param {() => Promise<unknown>} send */
        async dispatch(send) {
          if (attempt === undefined || latest.current?.attempt === attempt) return;
          const pending = /** @type {const} */ ({ attempt, phase: 'requested' });
          latest.current = pending;
          setRequest(pending);
          let result;
          try {
            await send();
            return;
          } catch (error) {
            result = error;
          }
          if (latest.current !== pending) return;
          const phase = accessDenied(result) ? 'denied'
            : result !== null && typeof result === 'object' && 'code' in result && result.code === 'job/not-found'
              ? 'unavailable' : 'unconfirmed';
          latest.current = { attempt, phase };
          setRequest(latest.current);
        },
      };
    }

    /** @param {TaskReadFailure} state */
    function taskReadLabel(state) {
      if (state === 'denied') return '无权查看';
      return state === 'loading' ? '正在加载' : '状态待核实';
    }

    /** @param {string} name @param {...unknown} children */
    function taskSection(name, ...children) {
      return createElement('section', { role: 'group', 'aria-label': name, style: { minWidth: 0 } },
        createElement('strong', null, name), ...children);
    }

    /** @param {{ name: string, status: string, phase?: TaskStopPhase, onStop?: () => void }} props */
    function TaskRow({ name, status, phase, onStop }) {
      const stopLabel = phase === 'denied' ? '无权停止' : phase === 'unavailable' ? '当前不可停止'
        : phase === 'unconfirmed' ? '停止结果待核实' : '停止待确认';
      return createElement('li', { style: { marginBlock: '0.25rem' } },
        createElement('span', null, name), ' · ', createElement('span', { role: 'status' }, phase === undefined ? status : stopLabel),
        onStop === undefined || phase !== undefined ? null
          : createElement('button', { type: 'button', onClick: onStop, style: { marginInlineStart: '0.35rem' } }, '请求停止'));
    }

    /** @param {{ host: TaskHost, sessionId: string, row: JobRow, name: string, allowed: boolean | undefined,
     * readCurrent: () => TaskRead<readonly JobRow[]> }} props */
    function JobTask({ host, sessionId, row, name, allowed, readCurrent }) {
      const stop = useTaskStop(row.id);
      const running = row.status === 'running';
      const stoppable = row.owner === undefined || row.owner === sessionId;
      const statuses = { running: '运行中', stopping: '停止待确认', completed: '已结束', killed: '已停止', failed: '已结束（失败）' };

      function requestStop() {
        const current = readCurrent();
        if (current.state !== 'ready' || !current.value.some(job => job.id === row.id && job.status === 'running'
          && (job.owner === undefined || job.owner === sessionId))
          || !canStopTask(host, sessionId, 'job/list') || !canStopTask(host, sessionId, 'job/kill')) return;
        void stop.dispatch(async () => {
          const result = await host.remote.job.kill({ sessionId, jobId: row.id });
          if (!result.ok) throw result.error;
        });
      }

      return createElement(TaskRow, {
        name: row.owner === undefined ? `${name} · 无所属会话` : name,
        phase: running ? stop.phase : undefined,
        status: !running ? statuses[row.status] : !stoppable ? '运行中 · 当前不可停止'
          : allowed === false ? '运行中 · 无权停止' : statuses.running,
        onStop: running && stoppable && allowed === true ? requestStop : undefined,
      });
    }

    /** @param {readonly JobRow[] | undefined} previous @param {{ readonly jobs: readonly JobRow[] }} frame */
    const acceptJobRoster = (previous, frame) => frame.jobs;

    /** @param {{ host: TaskHost, sessionId: string }} props */
    function BackgroundTasks({ host, sessionId }) {
      const visible = useTaskAccess(host, sessionId, 'job/list');
      const allowed = useTaskAccess(host, sessionId, 'job/kill');
      const open = useMemo(() => (/** @type {AbortSignal} */ signal) => host.remote.job.list({ sessionId }, signal), [host, sessionId]);
      const { read, readCurrent } = useTaskStream(host.connection, visible, open, acceptJobRoster);
      return taskSection('后台任务', read.state !== 'ready'
        ? createElement('div', { role: 'status' }, read.state === 'unavailable' ? '后台任务状态待核实。' : taskReadLabel(read.state) + '后台任务。')
        : read.value.length === 0 ? createElement('div', { role: 'status' }, '当前没有可见的后台任务。')
          : createElement('ul', { style: taskListStyle }, ...read.value.map(row => createElement(JobTask, {
            key: row.id, host, sessionId, row, allowed, readCurrent,
            name: read.value.some(other => other !== row && other.label === row.label) ? `${row.label} · ${row.id}` : row.label || row.id,
          }))));
    }

    const taskListStyle = { maxHeight: '10rem', overflowY: 'auto', marginBlock: '0.25rem', paddingInlineStart: '1.2rem' };
    /** @typedef {{ kind: 'running', since: number } | { kind: 'ended' | 'stopped' | 'idle' | 'unknown' }} ChildStatus */

    /** @param {ChildStatus | undefined} previous @param {import('./dsh-contract').FollowFrame} frame @returns {ChildStatus | undefined} */
    function readChildStatus(previous, frame) {
      if (frame.type === 'snapshot') {
        const { subagent, subagentTiming: timing } = frame.projections.values;
        if (subagent == null || timing === undefined) return { kind: 'unknown' };
        // A message-bounded opening window can omit the current turn start.
        if (timing.active !== undefined) return { kind: 'running', since: timing.active.since };
        if (timing.lastTurnCompleted === undefined) return { kind: 'idle' };
        const end = frame.records.findLast(({ event }) => event.type === 'turn/end'
          && event.seq >= subagent.seq && event.time === timing.lastTurnEndedAt)?.event;
        return { kind: end?.data.reason?.kind === 'aborted' ? 'stopped' : 'ended' };
      }
      if (frame.type !== 'event' || frame.event.data.inherited === true) return previous;
      if (frame.event.type === 'turn/start') return { kind: 'running', since: frame.event.time };
      if (frame.event.type === 'turn/end') return { kind: frame.event.data.reason?.kind === 'aborted' ? 'stopped' : 'ended' };
      return previous;
    }

    /** @param {{ host: TaskHost, sessionId: string, child: SubagentCatalogEntry, canReadCatalog: boolean }} props */
    function ChildTask({ host, sessionId, child, canReadCatalog }) {
      const visible = useTaskAccess(host, child.id, 'session/follow');
      const allowed = useTaskAccess(host, child.id, 'subagents/interruptByUser');
      const { id, mode } = child;
      const name = [child.name, child.label].filter((value, index, values) => value && index === values.indexOf(value)).join(' · ') || id;
      const open = useMemo(() => (/** @type {AbortSignal} */ signal) => host.remote.session.follow({
        address: { kind: 'subagent', parentSessionId: sessionId, childSessionId: id, mode: mode === 'external' ? 'unknown' : mode },
        maxMessages: 1, turnWindow: { minMessages: 1, minTurns: 1 },
      }, signal), [host, sessionId, id, mode]);
      const local = mode === 'one-shot' || mode === 'continuable';
      const { read, readCurrent } = useTaskStream(host.connection, local && canReadCatalog ? visible : undefined, open, readChildStatus);
      const state = read.state === 'ready' ? read.value : undefined;
      const turn = state?.kind === 'running' ? state.since : undefined;
      const stop = useTaskStop(turn);

      function requestStop() {
        const current = readCurrent();
        if (current.state !== 'ready' || current.value.kind !== 'running' || current.value.since !== turn
          || !canStopTask(host, sessionId, 'session/projections') || !canStopTask(host, id, 'session/follow')
          || !canStopTask(host, id, 'subagents/interruptByUser')) return;
        void stop.dispatch(async () => {
          const result = await host.remote.subagents.interruptByUser(id);
          if (!result.ok) throw result.error;
        });
      }

      const labels = { running: allowed === false ? '运行中 · 无权停止' : '运行中', stopped: '已停止',
        ended: '已结束', idle: '当前没有运行中的轮次', unknown: '状态待核实' };
      const status = !local ? '当前不可停止 · DSH 未提供可操作的本地子会话'
        : read.state !== 'ready' ? taskReadLabel(read.state) : labels[read.value.kind];
      return createElement(TaskRow, { name, status, phase: stop.phase, onStop: turn !== undefined && allowed === true ? requestStop : undefined });
    }

    /** @param {{ host: TaskHost, sessionId: string, binding: SessionBinding }} props */
    function ChildTasks({ host, sessionId, binding }) {
      const visible = useTaskAccess(host, sessionId, 'session/projections');
      const online = useBoundSnapshot(host.connection.state) === 'connected';
      const children = useBoundSnapshot(binding.session.projections.faceOf('subagentCatalog'));
      return taskSection('子 Agent', visible === false ? createElement('div', { role: 'status' }, '无权查看子 Agent。')
        : !online ? createElement('div', { role: 'status' }, '子 Agent 状态待核实。')
          : visible !== true || children === undefined ? createElement('div', { role: 'status' }, '正在加载子 Agent。')
            : children.length === 0 ? createElement('div', { role: 'status' }, '当前没有子 Agent。')
              : createElement('ul', { style: taskListStyle }, ...children.map(child => createElement(ChildTask, {
                key: child.id, host, sessionId, child, canReadCatalog: visible,
              }))));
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
    function UrgentDelivery({ sessionId, binding, taskHost, mailbox, letters }) {
      const { connection } = taskHost;
      const snapshot = useBoundSnapshot(binding.session);
      const events = useBoundSnapshot(binding.eventSource);
      const frontVisible = useTaskAccess(taskHost, sessionId, 'session/follow');
      const frontStoppable = useTaskAccess(taskHost, sessionId, 'session/cancel');
      const ready = !mailbox.reconciling && snapshot.openState === 'open';
      const foreground = snapshot.running ? activeTurn(events.entries) : undefined;
      const [draft, setDraft] = useState(() => loadUrgentDraft(sessionId));
      const [reviewed, setReviewed] = useState(() => /** @type {string | null} */ (null));
      const [asQueue, setAsQueue] = useState(() => false);
      const [storageUnavailable, setStorageUnavailable] = useState(() => false);
      const [confirmNewDraft, setConfirmNewDraft] = useState(() => false);
      const [open, setOpen] = useState(() => draft !== undefined);
      const [tasksOpened, setTasksOpened] = useState(() => open);
      const [now, setNow] = useState(() => Date.now());
      const stop = draft?.stop;
      const newerTurn = stop?.outcome !== undefined && foreground !== undefined && foreground.startSeq > stop.startSeq;
      const timedOut = stop !== undefined && stop.outcome === undefined && now >= stop.deadline;
      const draftRef = useRef(draft);
      const mounted = useRef(false);
      useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
      }, []);
      const currentIds = useMemo(() => pendingLetterIds(mailbox), [mailbox.letters]);

      /** @param {UrgentDraft} next @param {boolean} [requireDurable] */
      function save(next, requireDurable = false) {
        let stored = false;
        try {
          sessionStorage.setItem(urgentStorageKey(sessionId), JSON.stringify(next));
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
          || !ready || letters.readCurrent().reconciling || !canStopTask(taskHost, sessionId, 'session/follow')
          || !canStopTask(taskHost, sessionId, 'session/cancel')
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
        if (mounted.current && latest?.id === current.id && latest.stop?.startSeq === request.startSeq) {
          save({ ...latest, stop: { ...latest.stop, received } });
        }
      }

      const reviewRows = urgentReviewRows(mailbox, draft, currentIds);
      const reviewStamp = urgentReviewStamp(mailbox, reviewRows, snapshot.running, foreground, stop);
      const reviewCurrent = ready && reviewed === reviewStamp;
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
          const result = await binding.session.prompt([{ type: 'text', text: current.text }], 'queue', undefined, current.id);
          const latest = draftRef.current;
          if (!mounted.current || !result.ok || !result.value.accepted || latest === undefined) return;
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

      const reviewText = reviewed === null ? '查看旧消息队列' : '重新核对旧消息队列';
      return createElement('details', { 'data-whale-urgent': true, open },
        createElement('summary', {
          onClick(/** @type {{ preventDefault(): void }} */ event) {
            event.preventDefault();
            setOpen(!open);
            setTasksOpened(true);
            if (draftRef.current !== undefined) return;
            save({ id: crypto.randomUUID(), text: '', oldIds: currentIds });
          },
        }, '紧急投递'),
        draft === undefined ? null : createElement('div', { style: { display: 'grid', gap: '0.4rem', paddingBlock: '0.35rem' } },
          createElement('div', { role: 'status' }, '旧消息仍可能继续执行。停止前台任务不会暂存旧信。'),
          createElement('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 12rem), 1fr))', gap: '0.6rem' } },
            taskSection('前台任务',
              createElement('div', { role: 'status', 'data-whale-urgent-foreground': true },
                frontVisible === false ? '无权查看前台任务。' : foregroundLabel(stop, snapshot.running, ready && frontVisible === true, timedOut)),
              frontVisible === true && ready && newerTurn ? createElement('div', { role: 'status' }, '新一轮前台任务正在运行。') : null,
              frontVisible === true && stop !== undefined && stop.outcome === undefined && timedOut
                ? createElement('div', null, '可查看原生会话手动处理当前任务。') : null,
              frontVisible === true && ready && snapshot.running && frontStoppable === false
                ? createElement('div', { role: 'status' }, '无权停止前台任务。') : null,
              frontVisible === true && frontStoppable === true && ready && snapshot.running && foreground === undefined
                ? createElement('div', { role: 'status' }, '当前不可停止，正在核对前台轮次。') : null,
              frontVisible === true && frontStoppable === true && (stop === undefined || newerTurn) && draft.submission === undefined
                ? createElement('button', { type: 'button', disabled: !ready || foreground === undefined, onClick: requestStop },
                  newerTurn ? '请求停止当前前台任务' : '请求停止前台任务') : null),
            tasksOpened ? createElement(BackgroundTasks, { host: taskHost, sessionId }) : null,
            tasksOpened ? createElement(ChildTasks, { host: taskHost, sessionId, binding }) : null),
          createElement('label', null, '紧急稿', createElement('textarea', {
            value: draft.text, rows: 3, readOnly: draft.submission !== undefined, style: { display: 'block', width: '100%', boxSizing: 'border-box', resize: 'vertical' },
            onChange(/** @type {{ currentTarget: HTMLTextAreaElement }} */ event) {
              const current = draftRef.current;
              if (current !== undefined && current.submission === undefined) save({ ...current, text: event.currentTarget.value });
            },
          })),
          createElement('div', { role: 'status', 'data-whale-urgent-delivery': true },
            draft.submission?.mode === 'queue' ? '普通排队 · ' : '',
            urgentDeliveryLabel(draft.submission, submittedLetter, mailbox.reconciling)),
          storageUnavailable ? createElement('div', { role: 'status' }, '浏览器无法保存紧急稿，本页仍保留稿件。') : null,
          createElement('div', { style: { display: 'flex', gap: '0.4rem', flexWrap: 'wrap' } },
          createElement('button', {
            type: 'button',
            onClick: () => setReviewed(reviewStamp),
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
          reviewed !== null && draft.submission === undefined && ready && !reviewCurrent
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

    /** @param {{ receipts?: ReturnType<typeof observeReceipts>, letters?: ReturnType<typeof observeLetters>, urgent?: UrgentSession }} props */
    function ReceiptDock({ receipts, letters, urgent }) {
      const source = receipts ?? unavailable;
      const receipt = useSyncExternalStore(source.subscribe, source.getSnapshot);
      const letterSource = letters ?? unavailable;
      const mailbox = useSyncExternalStore(letterSource.subscribe, letterSource.getSnapshot);
      const showLetters = mailbox !== null && (mailbox.letters.length > 0 || mailbox.partial);
      const label = receipts === undefined ? '当前会话无法读取 DSH 受理状态' : labelFor(receipt);
      return createElement('div', {
        'data-whale-express': receipts === undefined ? 'unavailable' : receipt?.stage ?? 'idle',
        style: label === '' && !showLetters && urgent === undefined ? undefined : {
          minWidth: 0,
          padding: '0.25rem 0.65rem', borderRadius: '0.65rem',
          background: 'color-mix(in srgb, currentColor 6%, transparent)', fontSize: '0.83rem',
          overflowWrap: 'anywhere',
        },
      }, createElement('div', {
        role: 'status', 'aria-atomic': 'true',
        style: label === '' ? undefined : { display: 'flex', alignItems: 'center', gap: '0.45em' },
      }, label === '' ? null : createElement('span', { 'aria-hidden': 'true' }, '🐋✉️'), label),
      receipt?.stage === 'accepted' ? createElement(TimingDetails, { timing: receipt.timing }) : null,
      showLetters ? createElement(LetterList, mailbox) : null,
      urgent === undefined || letters === undefined || mailbox === null ? null : createElement(UrgentDelivery, {
        ...urgent, mailbox, letters, key: urgent.sessionId,
      }));
    }

    /** @param {import('./dsh-contract').ClientContext} ctx */
    function apply(ctx) {
      const { connection, uiSession, remote: { job, session, subagents } } = ctx;
      const taskHost = { connection, uiSession, remote: { job, session, subagents } };
      /** @type {Map<import('./dsh-contract').SessionBinding, { receipts: ReturnType<typeof observeReceipts>, letters: ReturnType<typeof observeLetters>, urgent: UrgentSession, stop: () => void }>} */
      const byBinding = new Map();
      /** @type {Map<string, ReturnType<typeof createLetterHistory>>} */
      const inactiveLetterHistories = new Map();

      ctx.effect(() => () => {
        for (const observer of byBinding.values()) observer.stop();
        inactiveLetterHistories.clear();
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
          const stop = binding.ctx.effect(() => () => {
            receipts.dispose();
            letters.dispose();
            byBinding.delete(binding);
            inactiveLetterHistories.set(sessionId, history);
            if (inactiveLetterHistories.size > maxInactiveLetterHistories) {
              const oldest = inactiveLetterHistories.keys().next();
              if (!oldest.done) inactiveLetterHistories.delete(oldest.value);
            }
          });
          const observers = { receipts, letters, urgent: { sessionId, binding, taskHost }, stop };
          byBinding.set(binding, observers);
          return observers;
        },
      }, ReceiptDock));
    }

    return { inject: ['slots', 'sessions', 'conversation', 'connection', 'uiSession', 'remote', 'remote.session', 'remote.job', 'remote.subagents'], apply };
  },
});
