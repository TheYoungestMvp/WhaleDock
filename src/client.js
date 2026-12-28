// DSH's Web loader supplies its shared React runtime to this factory.
window.__ModuleLoader__.load({
  id: 'whale-express',
  factory(loadModule) {
    const { createElement, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } = loadModule('react');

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
    /** @typedef {{ stage: 'submitting' | 'unconfirmed' } | { stage: 'accepted', evidence: PendingSubmission, waitingSince?: number, timing?: Timing } | null} Receipt */
    /** @typedef {{ requestId: string, turn: number, step: number, seq: number }} Delivery */
    /** @typedef {{ receipt: Receipt, running: boolean, delivery?: Delivery }} ReceiptView */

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

    /** @param {SessionEvent} event */
    function writtenUserMessage(event) {
      const { type, surfaceOp, data } = event;
      if (type === 'user/message' && surfaceOp === 'append' && data.source?.kind === 'user') {
        return { id: data.id, requestId: data.source.rpcId };
      }
    }

    /** @param {ClientContext} ctx @param {import('./dsh-contract').SessionAddress} address
     * @param {() => void} changed @param {() => boolean} hasPendingDeliveries */
    function followRequest(ctx, address, changed, hasPendingDeliveries) {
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
      let unconfirmed = false;
      let replayFrom = Infinity;

      const selected = () => requestId === undefined ? undefined : admitted.get(requestId)?.step;

      /** @param {number | undefined} turn @param {number | undefined} step */
      const findStep = (turn, step) => steps.get(`${turn}:${step}`);

      function finishIfDone() {
        if (!closed && (unconfirmed || selected()?.closed) && !hasPendingDeliveries()) {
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
        const written = writtenUserMessage(event);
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
        } else if (written !== undefined && openStep !== undefined) {
          const { requestId } = written;
          if (requestId !== undefined && !admitted.has(requestId)) {
            admitted.set(requestId, { step: openStep, seq });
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
        changed();
        finishIfDone();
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
        ignoreSubmission() {
          unconfirmed = true;
          finishIfDone();
        },
        /** @param {string} id @returns {Delivery | undefined} */
        deliveryFor(id) {
          const match = admitted.get(id);
          if (match !== undefined) return { requestId: id, turn: match.step.turn, step: match.step.step, seq: match.seq };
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
      /** @type {Set<string>} */
      const pendingDeliveries = new Set();
      /** @type {readonly PendingSubmission[]} */
      let previousEchoes = [];
      let wasSending = false;
      /** @type {Receipt} */
      let receipt = null;
      let running = false;
      /** @type {ReceiptView} */
      let view = { receipt, running };
      /** @type {ReturnType<typeof followRequest> | undefined} */
      let follower;
      let lastTiming = '';

      /** @param {Receipt} next @param {Delivery} [delivery] */
      function publish(next, delivery = view.delivery) {
        if (next === receipt && running === view.running && delivery === view.delivery) return;
        receipt = next;
        view = { receipt, running, delivery };
        for (const listener of listeners) listener();
      }

      function publishTiming() {
        if (follower === undefined) return;
        let delivery = view.delivery;
        for (const id of pendingDeliveries) {
          const match = follower.deliveryFor(id);
          if (match === undefined) continue;
          pendingDeliveries.delete(id);
          if (delivery === undefined || match.seq > delivery.seq) delivery = match;
        }
        let next = receipt;
        if (receipt?.stage === 'accepted') {
          const timing = follower.snapshot();
          const serialized = JSON.stringify(timing);
          if (serialized !== lastTiming) {
            lastTiming = serialized;
            next = { ...receipt, timing };
          }
        }
        publish(next, delivery);
      }

      function update() {
        const snapshot = session.getSnapshot();
        const sending = input.getSnapshot().phase === 'sending';
        const turnPending = snapshot.awaitingFirstTurn || snapshot.running;
        running = turnPending;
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
          follower = followRequest(ctx, snapshot.subagent?.address ?? { kind: 'session', sessionId }, publishTiming,
            () => pendingDeliveries.size > 0);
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
          if (next.stage === 'accepted') {
            const { requestId, placement } = next.evidence;
            if (placement !== 'transcript') pendingDeliveries.add(requestId);
            follower?.track(requestId);
          } else follower?.ignoreSubmission();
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
        getSnapshot: () => view,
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
    function deliveredStep(receipt) {
      if (receipt?.stage !== 'accepted' || receipt.evidence.placement === 'transcript') return undefined;
      const { turn, step } = receipt.timing ?? {};
      if (turn !== undefined && step !== undefined) return `已送达第 ${turn} 轮第 ${step} 步`;
    }

    /** @param {Receipt} receipt */
    function labelFor(receipt) {
      if (receipt?.stage === 'submitting') return '正在提交';
      if (receipt?.stage === 'unconfirmed') return 'DSH 受理未确认，请查看会话记录';
      if (receipt?.stage === 'accepted') {
        const attempts = receipt.timing?.attempts ?? [];
        const current = attempts.at(-1);
        const delivered = deliveredStep(receipt);
        const status = delivered === undefined ? 'DSH 已接收' : `DSH 已接收 · ${delivered}`;
        const attemptLabel = attempts.length > 1 ? ` · 第 ${attempts.length} 次调用` : '';
        if (current?.failure !== undefined) {
          const { title } = failureGuidance[current.failure];
          const uncertainty = current.failure === 'timeout' || current.failure === 'unknown' ? ' · 原因未确认' : '';
          return `${status}${attemptLabel} · ${title}${uncertainty} · 最后确认：${lastPhase(current)}`;
        }
        if (current?.outcome === 'stopped') return `${status}${attemptLabel} · 模型调用已停止 · 最后确认：${lastPhase(current)}`;
        if (current?.bodyAt !== undefined) return `${status}${attemptLabel} · 模型服务已响应 · 正文已开始`;
        if (current?.responseAt !== undefined) return `${status}${attemptLabel} · 模型服务已响应`;
        if (current?.outcome === 'running') return `${status}${attemptLabel} · 正在请求模型`;
        if (current !== undefined || receipt.timing?.unavailable) return `${status}${attemptLabel} · 模型回音未确认`;
        if (delivered !== undefined) return status;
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

    const decorationPoints = { none: 0, shell: 2, star: 4 };
    /** @typedef {keyof typeof decorationPoints} Decoration */
    /** @typedef {{ id: string, time: number, followUp: boolean }} GrowthDelivery */
    /** @typedef {{ points: number, deliveries: number, shells: number, firstFollowUp: boolean, equipped: Decoration }} SavedGrowth */
    /** @typedef {{ deliveries: number, shellPicked: boolean }} GrowthDay */
    /** @typedef {SavedGrowth & { shellAvailable: boolean }} GrowthProgress */
    /** @typedef {{ status: 'loading' | 'ready' | 'error', progress: GrowthProgress }} GrowthSnapshot */
    /** @typedef {{ kind: 'shell' } | { kind: 'equip', decoration: Decoration }} GrowthChange */

    /** @type {SavedGrowth} */
    const emptyGrowth = { points: 0, deliveries: 0, shells: 0, firstFollowUp: false, equipped: 'none' };

    /** @template T @param {IDBRequest<T>} request @returns {Promise<T>} */
    function readGrowthRequest(request) {
      return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    }

    /** @param {number} time */
    const growthDay = time => new Date(time).toLocaleDateString('sv-SE');

    /** @param {IDBTransaction} tx @param {string} today @param {readonly GrowthDelivery[]} deliveries
     * @param {GrowthChange} [change] */
    async function updateGrowth(tx, today, deliveries, change) {
      const progress = tx.objectStore('progress');
      const ledger = tx.objectStore('deliveries');
      const [saved, savedDay] = await Promise.all([
        /** @type {Promise<SavedGrowth | undefined>} */ (readGrowthRequest(progress.get('whale'))),
        /** @type {Promise<GrowthDay | undefined>} */ (readGrowthRequest(progress.get(today))),
      ]);
      const state = { ...(saved ?? emptyGrowth) };
      const todayState = savedDay ?? { deliveries: 0, shellPicked: false };
      const days = new Map([[today, todayState]]);
      let changed = false;

      for (const { id, time, followUp } of deliveries) {
        if (await readGrowthRequest(ledger.getKey(id)) !== undefined) continue;
        // The reward and its unique host identity commit together across windows.
        ledger.add(true, id);
        changed = true;
        const date = growthDay(time);
        let day = days.get(date);
        if (day === undefined) {
          day = /** @type {GrowthDay | undefined} */ (await readGrowthRequest(progress.get(date)))
            ?? { deliveries: 0, shellPicked: false };
          days.set(date, day);
        }
        if (day.deliveries < 2) {
          day.deliveries += 1;
          state.points += 1;
          progress.put(day, date);
        }
        if (state.deliveries === 0) state.points += 1;
        state.deliveries += 1;
        if (followUp && !state.firstFollowUp) {
          state.firstFollowUp = true;
          state.points += 1;
        }
      }

      if (change?.kind === 'shell' && !todayState.shellPicked) {
        todayState.shellPicked = true;
        progress.put(todayState, today);
        state.shells += 1;
        state.points += 1;
        changed = true;
      } else if (change?.kind === 'equip' && state.equipped !== change.decoration
        && state.points >= decorationPoints[change.decoration]) {
        state.equipped = change.decoration;
        changed = true;
      }

      if (changed) progress.put(state, 'whale');
      return { progress: { ...state, shellAvailable: !todayState.shellPicked }, changed };
    }

    function createGrowthStore() {
      const databaseName = 'whale-express-growth';
      const channel = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel(databaseName);
      /** @type {Set<() => void>} */
      const listeners = new Set();
      /** @type {Map<string, GrowthDelivery>} */
      const unsavedDeliveries = new Map();
      /** @type {GrowthSnapshot} */
      let snapshot = { status: 'loading', progress: { ...emptyGrowth, shellAvailable: false } };
      let pending = Promise.resolve();
      let disposed = false;
      let dayTimer = 0;

      /** @param {GrowthSnapshot} next */
      function publish(next) {
        if (disposed) return;
        snapshot = next;
        for (const listener of listeners) listener();
      }

      /** @param {GrowthChange} [change] */
      function schedule(change) {
        pending = pending.then(async () => {
          if (disposed) return;
          /** @type {IDBDatabase | undefined} */
          let db;
          try {
            const request = indexedDB.open(databaseName, 1);
            request.onupgradeneeded = () => {
              request.result.createObjectStore('progress');
              request.result.createObjectStore('deliveries');
            };
            db = await readGrowthRequest(request);
            if (disposed) return;

            const deliveries = [...unsavedDeliveries.values()];
            const writable = change !== undefined || deliveries.length > 0;
            const tx = db.transaction(['progress', 'deliveries'], writable ? 'readwrite' : 'readonly');
            const complete = new Promise((resolve, reject) => {
              tx.oncomplete = () => resolve(undefined);
              tx.onabort = () => reject(tx.error);
            });
            const update = updateGrowth(tx, growthDay(Date.now()), deliveries, change).catch(error => {
              try { tx.abort(); } catch { /* IndexedDB already aborted the transaction. */ }
              throw error;
            });
            const [{ progress, changed }] = await Promise.all([update, complete]);
            // Retain verified writes until commit so focus or the next operation can retry them.
            for (const { id } of deliveries) unsavedDeliveries.delete(id);
            publish({ status: 'ready', progress });
            if (changed && !disposed) channel?.postMessage(null);
          } catch {
            publish({ status: 'error', progress: snapshot.progress });
          } finally {
            db?.close();
          }
        });
        return pending;
      }

      function refresh() {
        const now = new Date();
        const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
        window.clearTimeout(dayTimer);
        dayTimer = window.setTimeout(refresh, tomorrow.getTime() - now.getTime());
        void schedule();
      }

      if (channel !== undefined) channel.onmessage = refresh;
      window.addEventListener('focus', refresh);
      refresh();
      return {
        getSnapshot: () => snapshot,
        /** @param {() => void} listener */
        subscribe(listener) {
          listeners.add(listener);
          return () => { listeners.delete(listener); };
        },
        /** @param {readonly GrowthDelivery[]} deliveries */
        recordDeliveries(deliveries) {
          if (deliveries.length === 0) return;
          for (const delivery of deliveries) {
            if (!unsavedDeliveries.has(delivery.id)) unsavedDeliveries.set(delivery.id, delivery);
          }
          void schedule();
        },
        pickShell: () => schedule({ kind: 'shell' }),
        /** @param {Decoration} decoration */
        equip: decoration => schedule({ kind: 'equip', decoration }),
        dispose() {
          disposed = true;
          window.clearTimeout(dayTimer);
          window.removeEventListener('focus', refresh);
          channel?.close();
          listeners.clear();
          unsavedDeliveries.clear();
        },
      };
    }

    /** @param {import('./dsh-contract').SessionBinding['eventSource']} events
     * @param {ReturnType<typeof createGrowthStore>} growth */
    function observeGrowth(events, growth) {
      /** @type {number | undefined} */
      let openStep;

      /** @param {ReturnType<typeof events.getSnapshot>['entries']} entries */
      function recordWrites(entries) {
        /** @type {GrowthDelivery[]} */
        const writes = [];
        for (const { type: entryType, event } of entries) {
          if (entryType !== 'event') continue;
          const { type, data, time } = event;
          if (type === 'session/end-seed' && data.inherited === true) {
            // A fork copies the parent's journal through this boundary.
            writes.length = 0;
            openStep = undefined;
          } else if (type === 'step/start') {
            openStep = data.turn === undefined ? undefined : data.step;
          } else if (type === 'step/end' || type === 'turn/start' || type === 'turn/end') {
            openStep = undefined;
          } else if (openStep !== undefined && Number.isSafeInteger(time)) {
            const written = writtenUserMessage(event);
            if (written?.requestId) writes.push({ id: `request:${written.requestId}`, time, followUp: openStep > 1 });
            else if (written?.id) writes.push({ id: `message:${written.id}`, time, followUp: openStep > 1 });
          }
        }
        growth.recordDeliveries(writes);
      }

      function rebuild() {
        openStep = undefined;
        recordWrites(events.getSnapshot().entries);
      }

      const unsubscribe = events.subscribe(() => {
        const { change } = events.getSnapshot();
        if (change.kind === 'replace' || change.kind === 'prepend') rebuild();
        else if (change.kind === 'append') recordWrites(change.entries);
      });
      rebuild();
      return unsubscribe;
    }

    const unavailable = {
      subscribe: () => () => {},
      getSnapshot: () => unavailableView,
    };
    const unavailableView = { receipt: null, running: false };

    // The DSH theme presenter sets color-scheme on the document. Keep colors
    // in CSS so a theme change leaves both the receipt and animations in place.
    const dockStyles = `
      [data-whale-express] {
        display: flex;
        align-items: center;
        gap: 0.65rem;
        min-width: 0;
        font-size: 0.83rem;
        overflow-wrap: anywhere;
      }
      .whale-express-time {
        display: block;
        font-size: 0.75rem;
        font-variant-numeric: tabular-nums;
      }
      .whale-express-growth-button,
      .whale-express-wardrobe button {
        border: 1px solid color-mix(in srgb, currentColor 32%, transparent);
        border-radius: 0.4rem;
        padding: 0.15rem 0.45rem;
        background: color-mix(in srgb, currentColor 7%, transparent);
        color: inherit;
        cursor: pointer;
      }
      .whale-express-growth-button { margin-inline-end: 0.4rem; }
      .whale-express-wardrobe {
        position: fixed;
        inset: 0;
        margin: auto;
        padding: 1rem;
        width: min(22rem, calc(100% - 2rem));
        max-height: calc(100dvh - 2rem);
        overflow: auto;
        border: 1px solid light-dark(#7ba9a2, #547fab);
        border-radius: 0.75rem;
        color: light-dark(#203d46, #d7f8ff);
        background: light-dark(#f1f8f2, #142749);
      }
      .whale-express-wardrobe::backdrop { background: #0a172b78; }
      .whale-express-wardrobe header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem; }
      .whale-express-wardrobe p { margin: 0.55rem 0; }
      .whale-express-wardrobe ul { list-style: none; margin: 0.35rem 0; padding: 0; }
      .whale-express-wardrobe li { display: flex; align-items: center; gap: 0.5rem; margin-block: 0.35rem; }
      .whale-express-wardrobe button[aria-pressed="true"] { border-color: currentColor; font-weight: 600; }
      .whale-express-wardrobe button:disabled { opacity: 0.65; cursor: default; }
      .whale-express-ocean {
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
        --whale-shell: light-dark(#f5b78f, #ffd4c2);
        --whale-star: light-dark(#f9c65d, #ffdd77);
        --whale-decoration-edge: light-dark(#7b4b42, #9674bf);
        position: relative;
        display: grid;
        align-items: center;
        flex: 0 0 auto;
        width: min(7.5rem, 36%);
        min-width: 4.5rem;
        min-height: 3rem;
        aspect-ratio: 120 / 58;
        border-radius: 0.65rem;
        background:
          radial-gradient(ellipse at 26% 0%, light-dark(#fff9e8, #3666b5), transparent 68%),
          linear-gradient(155deg, light-dark(#e7f4e7, #132851), light-dark(#acd8cf, #10152f));
      }
      .whale-express-art {
        display: block;
        width: calc(100% - 1.25rem);
        height: auto;
        margin-left: 1.25rem;
        pointer-events: none;
      }
      .whale-express-ocean button {
        position: absolute;
        min-width: 24px;
        min-height: 24px;
        padding: 0;
        border: 0;
        border-radius: 0.4rem;
        background: transparent;
        cursor: pointer;
      }
      .whale-express-ocean button:focus-visible {
        outline: 2px solid var(--whale-bubble);
        outline-offset: -2px;
      }
      .whale-express-ocean [aria-disabled="true"] { cursor: default; }
      .whale-express-pet { inset: 3% 0 8% 1.5rem; }
      .whale-express-pop {
        display: grid;
        place-items: center;
        inset: 0 auto auto 0;
        width: 1.5rem;
        height: 50%;
      }
      [data-whale-mode="idle"] .whale-express-pop:not(:focus) { visibility: hidden; }
      .whale-express-shell {
        display: grid;
        place-items: center;
        inset: auto auto 0 0;
        width: 1.5rem;
        color: var(--whale-decoration-edge);
      }
      .whale-express-shell[aria-disabled="true"] { opacity: 0.42; }
      .whale-express-shell svg { width: 1.1rem; height: 1.1rem; }
      .whale-express-art [data-whale-wearable] { display: none; }
      .whale-express-art[data-whale-decoration="shell"] [data-whale-wearable="shell"],
      .whale-express-art[data-whale-decoration="star"] [data-whale-wearable="star"] { display: inline; }
      .whale-express-bubble {
        display: block;
        width: 0.9rem;
        aspect-ratio: 1;
        border: 1.5px solid var(--whale-bubble);
        border-radius: 50%;
        background: radial-gradient(circle at 32% 27%, #fff 0 8%, transparent 12%),
          color-mix(in srgb, var(--whale-bubble) 20%, transparent);
        box-shadow: 0 0 5px color-mix(in srgb, var(--whale-bubble) 48%, transparent);
      }
      .whale-express-feedback {
        position: absolute;
        inset: auto 0.2rem 0.12rem auto;
        border-radius: 0.4rem;
        background: light-dark(#f3faf3, #17284c);
        color: light-dark(#214f58, #c8f3ff);
        font-size: 0.68rem;
        line-height: 1.25;
        pointer-events: none;
      }
      .whale-express-feedback:not(:empty) { padding: 0.12rem 0.24rem; }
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
      }
      .whale-express-ocean[data-whale-action="submit"] .courier {
        animation: whale-express-submit var(--whale-action-duration) ease-out both;
      }
      .whale-express-ocean[data-whale-action="accept"] .courier {
        animation: whale-express-accept var(--whale-action-duration) ease-in-out both;
      }
      .whale-express-ocean[data-whale-action="deliver"] .courier {
        animation: whale-express-deliver var(--whale-action-duration) ease-in-out both;
      }
      .whale-express-ocean[data-whale-action="notice"] .courier { animation: none; }
      .whale-express-ocean[data-whale-action="idle"] .courier {
        animation: whale-express-wave var(--whale-action-duration) ease-in-out both;
      }
      .whale-express-ocean[data-whale-action="waiting"] .courier {
        animation: whale-express-nod var(--whale-action-duration) ease-in-out both;
      }
      .whale-express-ocean[data-whale-action="delivering"] .fin {
        animation: whale-express-guard var(--whale-action-duration) ease-in-out both;
      }
      .whale-express-ocean[data-whale-action="bubble"] .whale-express-bubble {
        animation: whale-express-pop var(--whale-action-duration) ease-out both;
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
      @keyframes whale-express-deliver {
        0%, 100% { transform: translateX(0); }
        55% { transform: translate(10px, -3px) rotate(-5deg); }
      }
      @keyframes whale-express-wave {
        0%, 100% { transform: translateY(0); }
        40% { transform: translateY(-5px) rotate(-9deg); }
        70% { transform: translateY(-2px) rotate(5deg); }
      }
      @keyframes whale-express-nod {
        0%, 100% { transform: rotate(0); }
        45% { transform: translateY(3px) rotate(10deg); }
      }
      @keyframes whale-express-guard {
        0%, 100% { transform: rotate(0); }
        40%, 70% { transform: rotate(-36deg); }
      }
      @keyframes whale-express-pop {
        0%, 100% { transform: scale(1); opacity: 1; }
        35%, 75% { transform: scale(1.55); opacity: 0; }
      }
      @media (prefers-reduced-motion: reduce) {
        .whale-express-ocean .whale-express-art .courier,
        .whale-express-ocean .whale-express-art .tail,
        .whale-express-ocean .whale-express-art .fin,
        .whale-express-ocean .whale-express-pop .whale-express-bubble { animation: none; }
        .whale-express-ocean[data-whale-action="bubble"] .whale-express-pop .whale-express-bubble { opacity: 0.25; }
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
        <g data-whale-wearable="shell" stroke="var(--whale-decoration-edge)" stroke-width=".7"
          transform="translate(60 10) rotate(-12) scale(.70)">
          <path d="M0 5C-3 5-8 1-7-2Q-6-4-4-3Q-3-6 0-4Q3-6 4-3Q6-4 7-2C8 1 3 5 0 5Z"
            fill="var(--whale-shell)"/>
          <path d="M0 4L-4-1M0 4V-3M0 4L4-1" fill="none"/>
        </g>
        <path data-whale-wearable="star" fill="var(--whale-star)" stroke="var(--whale-decoration-edge)"
          d="M63 2l1.9 3.8 4.2.6-3.1 3 .8 4.2-3.8-2-3.8 2 .8-4.2-3.1-3 4.2-.6Z"/>
        <ellipse cx="78.5" cy="24" rx="2.3" ry="2.6" fill="#142440" stroke="none"/>
        <circle cx="79.1" cy="23.3" r=".8" fill="#fff8e6" stroke="none"/>
        <ellipse cx="76" cy="29" rx="3.6" ry="1.7" fill="#f1a6a6" stroke="none"/>
        <path class="fin" fill="url(#${id}-back)"
          d="M61 31 Q67 34 64 38 Q61 42 54 42 Q53 38 57 34"/>
        <g class="letter" transform="rotate(12 88 32)" stroke="#935c2d" stroke-width=".9">
          <rect x="87" y="30" width="17" height="12" rx="1.6" fill="#ffd15e"/>
          <path d="M88 31 L95.5 37 L103 31" fill="#ffe69a"/>
          <circle cx="95.5" cy="37" r="1.45" fill="#cc6250" stroke="none"/>
        </g>
        <path d="M83 31 Q86 34 89 31" fill="none" stroke="#253354" stroke-linecap="round"/>
      </g>
      <rect width="120" height="58" fill="var(--whale-grain)" filter="url(#${id}-paper)"/>
      `;
    }

    /** @param {{ decoration: Decoration }} props */
    function Courier({ decoration }) {
      const id = useId();
      // Preserve the SVG descendants and their animation timelines on receipt updates.
      const [art] = useState(() => ({ __html: drawCourier(id) }));
      return createElement('svg', {
        className: 'whale-express-art',
        'data-whale-decoration': decoration,
        viewBox: '0 0 120 58',
        width: 120,
        height: 58,
        'aria-hidden': 'true',
        focusable: 'false',
        dangerouslySetInnerHTML: art,
      });
    }

    const reactions = {
      idle: '你好！', waiting: '陪你等', delivering: '护好信封', bubble: '啵！',
    };
    /** @typedef {keyof typeof reactions} Reaction */
    /** @typedef {{ kind: 'submit' | 'notice' | 'accept' | 'deliver', priority: true } | { kind: Reaction, priority: false }} OceanAction */

    /** @param {ReceiptView & { decoration: Decoration, canPickShell: boolean, onPickShell: () => void }} props */
    function Ocean({ receipt, running, delivery, decoration, canPickShell, onPickShell }) {
      const requestId = receipt?.stage === 'accepted' ? receipt.evidence.requestId : undefined;
      const delivered = deliveredStep(receipt) !== undefined;
      const deliverySeq = delivery?.seq;
      const timing = receipt?.stage === 'accepted' ? receipt.timing : undefined;
      const outcome = timing?.attempts.at(-1)?.outcome;
      const submitting = receipt?.stage === 'submitting';
      const notice = receipt?.stage === 'unconfirmed' ? 'unconfirmed'
        : outcome === 'failed' || outcome === 'stopped' ? `${outcome}:${timing?.attempts.length}`
          : timing?.unavailable ? 'unavailable' : undefined;
      const carryingLetter = running && receipt?.stage === 'accepted' && receipt.evidence.placement !== 'transcript'
        && !delivered && !timing?.unavailable;
      const mode = carryingLetter ? 'delivering' : running ? 'waiting' : 'idle';
      const whaleButton = useRef(/** @type {HTMLButtonElement | null} */ (null));
      const bubbleButton = useRef(/** @type {HTMLButtonElement | null} */ (null));

      const [activity, setActivity] = useState(() => ({
        mode, requestId, deliverySeq, submitting, notice,
        action: /** @type {OceanAction | undefined} */ (undefined),
      }));
      let action = activity.action;
      // Cancel local play on a delivery or error in the same render as the receipt.
      if (mode !== activity.mode || requestId !== activity.requestId || deliverySeq !== activity.deliverySeq
        || submitting !== activity.submitting || notice !== activity.notice) {
        if (notice !== undefined && notice !== activity.notice) action = { kind: 'notice', priority: true };
        else if (deliverySeq !== undefined && deliverySeq !== activity.deliverySeq) action = { kind: 'deliver', priority: true };
        else if (submitting && !activity.submitting) action = { kind: 'submit', priority: true };
        else if (requestId !== undefined && requestId !== activity.requestId) action = { kind: 'accept', priority: true };
        else if (!action?.priority) action = undefined;
        setActivity({ mode, requestId, deliverySeq, submitting, notice, action });
      }

      const duration = action?.kind === 'accept' ? 1150 : action?.kind === 'submit' ? 500 : 700;
      useEffect(() => {
        if (action === undefined) return;
        const timer = setTimeout(() => setActivity(current => current.action === action
          ? { ...current, action: undefined } : current), duration);
        return () => clearTimeout(timer);
      }, [action, duration]);

      useLayoutEffect(() => {
        if (mode === 'idle' && document.activeElement === bubbleButton.current) whaleButton.current?.focus();
      }, [mode]);

      const paused = submitting || action?.priority === true;
      /** @param {Reaction} kind */
      function play(kind) {
        if (paused || action?.kind === kind) return;
        setActivity(current => ({ ...current, action: { kind, priority: false } }));
      }

      return createElement('div', {
        className: 'whale-express-ocean', 'data-whale-mode': mode, 'data-whale-action': action?.kind,
        style: { '--whale-action-duration': `${duration}ms` },
      }, createElement(Courier, { decoration }),
      createElement('button', {
        ref: whaleButton, type: 'button', className: 'whale-express-pet', 'aria-label': '摸摸小鲸',
        'aria-disabled': paused, onClick: () => play(mode),
      }), createElement('button', {
        ref: bubbleButton, type: 'button', className: 'whale-express-pop', 'aria-label': '戳气泡',
        tabIndex: mode === 'idle' ? -1 : 0, 'aria-disabled': paused || mode === 'idle',
        onClick: () => { if (mode !== 'idle') play('bubble'); },
      }, createElement('span', { className: 'whale-express-bubble', 'aria-hidden': true })),
      createElement('button', {
        type: 'button', className: 'whale-express-shell', 'aria-label': '拾取贝壳',
        'aria-disabled': !canPickShell,
        onMouseDown: (/** @type {MouseEvent} */ event) => { if (event.button === 0) event.preventDefault(); },
        onClick: () => { if (canPickShell) onPickShell(); },
      }, createElement('svg', { viewBox: '-9 -7 18 15', 'aria-hidden': 'true' },
        createElement('path', {
          d: 'M0 6C-4 6-9 1-8-3Q-7-5-5-4Q-3-7 0-5Q3-7 5-4Q7-5 8-3C9 1 4 6 0 6Z',
          fill: 'var(--whale-shell)', stroke: 'currentColor',
        }),
        createElement('path', { d: 'M0 5L-5-2M0 5V-4M0 5L5-2', fill: 'none', stroke: 'currentColor' }))),
      createElement('span', { className: 'whale-express-feedback', 'aria-live': 'polite' },
        action?.priority === false ? reactions[action.kind] : null));
    }

    const decorationNames = { none: '不佩戴', shell: '贝壳徽章', star: '海星发夹' };

    /** @param {{ snapshot: GrowthSnapshot, growth: ReturnType<typeof createGrowthStore> }} props */
    function Wardrobe({ snapshot: { status, progress }, growth }) {
      const dialog = useRef(/** @type {HTMLDialogElement | null} */ (null));
      const ready = status === 'ready';
      const { points, deliveries, shells, firstFollowUp, equipped, shellAvailable } = progress;

      /** @param {Decoration} decoration */
      function option(decoration) {
        const unlockAt = decorationPoints[decoration];
        const unlocked = points >= unlockAt;
        const selected = decoration === equipped;
        return createElement('li', { key: decoration },
          createElement('button', {
            type: 'button', disabled: !ready || !unlocked, 'aria-pressed': selected,
            onClick: () => { void growth.equip(decoration); },
          }, decorationNames[decoration]),
          selected ? '已佩戴' : unlocked ? '已解锁' : `${unlockAt} 成长值解锁`);
      }

      return createElement('div', { 'data-whale-growth': status },
        createElement('button', {
          type: 'button', className: 'whale-express-growth-button', 'aria-haspopup': 'dialog',
          onClick: () => dialog.current?.showModal(),
        }, '成长与换装'),
        createElement('span', { role: 'status', 'aria-atomic': 'true', 'data-whale-points': ready ? points : undefined },
          ready ? `成长值 ${points}` : null),
        createElement('dialog', { ref: dialog, className: 'whale-express-wardrobe', 'aria-label': '成长与换装' },
          createElement('header', null, createElement('strong', null, '成长与换装'),
            createElement('button', { type: 'button', onClick: () => dialog.current?.close() }, '关闭成长与换装')),
          ready ? createElement('div', null,
            createElement('p', null, `成长值 ${points} · `,
              createElement('span', { 'data-whale-deliveries': deliveries }, `已送达 ${deliveries} 封`), ' · ',
              createElement('span', { 'data-whale-shells': shells }, `已拾取 ${shells} 枚贝壳`)),
            createElement('p', null, shellAvailable ? '今天可以拾取 1 枚贝壳。' : '今天的贝壳已拾取。'),
            createElement('strong', null, '成就'),
            createElement('ul', null,
              createElement('li', null, `第一封信 · ${deliveries > 0 ? '已达成' : '等待首次送达'}`),
              createElement('li', null, `本轮续信 · ${firstFollowUp ? '已达成' : '等待送达同轮的后续步骤'}`)),
            createElement('strong', null, '装饰'),
            createElement('ul', null, option('none'), option('shell'), option('star')))
            : createElement('p', { role: 'status' }, status === 'loading' ? '正在读取成长存档…' : '暂时无法保存成长，请检查站点存储权限。')));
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

    /** @param {{ receipts?: ReturnType<typeof observeReceipts> & { id: number }, growth: ReturnType<typeof createGrowthStore> }} props */
    function ReceiptDock({ receipts, growth }) {
      const source = receipts ?? unavailable;
      const { receipt, running, delivery } = useSyncExternalStore(source.subscribe, source.getSnapshot);
      const snapshot = useSyncExternalStore(growth.subscribe, growth.getSnapshot);
      const receiptLabel = receipts === undefined ? '当前会话无法读取 DSH 受理状态' : labelFor(receipt);
      const earlierDelivery = delivery !== undefined && (receipt?.stage !== 'accepted' || delivery.requestId !== receipt.evidence.requestId)
        ? `最近一封信已送达第 ${delivery.turn} 轮第 ${delivery.step} 步` : undefined;
      const label = earlierDelivery === undefined ? receiptLabel : `${receiptLabel} · ${earlierDelivery}`;
      const waitingSince = receipt?.stage === 'accepted' ? receipt.waitingSince : undefined;
      return createElement('div', {
        'data-whale-express': receipts === undefined ? 'unavailable' : receipt?.stage ?? 'idle',
      }, receipts === undefined ? null : createElement(Ocean, {
        key: receipts.id, receipt, running, delivery, decoration: snapshot.progress.equipped,
        canPickShell: snapshot.status === 'ready' && snapshot.progress.shellAvailable,
        onPickShell: () => { void growth.pickShell(); },
      }), createElement('div', null,
        createElement('div', { role: 'status', 'aria-atomic': 'true' }, label),
        waitingSince === undefined ? null : createElement(WaitingDuration, { key: waitingSince, since: waitingSince }),
        receipt?.stage === 'accepted' ? createElement(TimingDetails, { timing: receipt.timing }) : null,
        receipts === undefined ? null : createElement(Wardrobe, { snapshot, growth }),
      ));
    }

    /** @param {import('./dsh-contract').ClientContext} ctx */
    function apply(ctx) {
      /** @type {Map<import('./dsh-contract').SessionBinding, ReturnType<typeof observeReceipts> & { id: number, stop: () => void }>} */
      const byBinding = new Map();
      const growth = createGrowthStore();
      let nextId = 0;

      ctx.effect(() => {
        const style = document.createElement('style');
        style.textContent = dockStyles;
        document.head.append(style);
        return () => {
          style.remove();
          for (const observer of byBinding.values()) observer.stop();
          growth.dispose();
        };
      });

      ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
        name: 'conversation.input.dock',
        id: 'whale-express',
        inject(sessionId) {
          const binding = ctx.sessions.binding(sessionId);
          if (binding === undefined) return { growth };
          const current = byBinding.get(binding);
          if (current !== undefined) return { receipts: current, growth };

          const input = ctx.conversation.input.for(binding.ctx).state;
          const observer = observeReceipts(binding.session, input, ctx, sessionId);
          const unsubscribeGrowth = observeGrowth(binding.eventSource, growth);
          const stop = binding.ctx.effect(() => () => {
            unsubscribeGrowth();
            observer.dispose();
            byBinding.delete(binding);
          });
          const receipts = { ...observer, id: nextId++, stop };
          byBinding.set(binding, receipts);
          return { receipts, growth };
        },
      }, ReceiptDock));
    }

    return { inject: ['slots', 'sessions', 'conversation', 'remote', 'remote.session'], apply };
  },
});
