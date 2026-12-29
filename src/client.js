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
    /** @typedef {{ stage: 'submitting' | 'unconfirmed' } | { stage: 'accepted', evidence: Pick<PendingSubmission, 'requestId' | 'placement'>, waitingSince: number | undefined, timing?: Timing } | null} Receipt */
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
    /** @typedef {{ status: 'loading' | 'ready' | 'error', progress: GrowthProgress, hasBackup: boolean }} GrowthSnapshot */
    /** @typedef {{ kind: 'shell' } | { kind: 'equip', decoration: Decoration }} GrowthChange */

    /** @type {SavedGrowth} */
    const emptyGrowth = { points: 0, deliveries: 0, shells: 0, firstFollowUp: false, equipped: 'none' };

    const growthArchiveFormat = 'whale-express-growth';
    const growthArchiveVersion = 1;
    const growthArchiveMaxBytes = 32 * 1024 * 1024;
    const canFingerprintRewards = globalThis.crypto?.subtle !== undefined;
    const archiveSecureContextMessage = '请使用本机地址或 HTTPS 打开 DSH 后使用成长存档。';
    const speciesCatalog = { shoal: { name: '海蓝鱼', rarity: '常见' } };
    /** @typedef {keyof typeof speciesCatalog} SpeciesId */
    /** @typedef {{ firstSeen: string, count: number }} Sighting */
    /** @typedef {Sighting & { id: SpeciesId }} ArchiveSighting */
    /** @typedef {GrowthDay & { date: string }} ArchiveDay */
    /** @typedef {Exclude<Decoration, 'none'>} UnlockableDecoration */
    /** @typedef {{
     *   format: typeof growthArchiveFormat, version: typeof growthArchiveVersion, savedAt: string,
     *   growth: Omit<SavedGrowth, 'equipped'>,
     *   decorations: { equipped: Decoration, unlocked: UnlockableDecoration[] },
     *   species: ArchiveSighting[],
     *   rewards: { days: ArchiveDay[], deliveries: string[], encounters: string[] },
     * }} GrowthArchive */

    class GrowthArchiveError extends Error {}

    /** @param {unknown} condition @param {string} message @returns {asserts condition} */
    function requireArchive(condition, message) {
      if (!condition) throw new GrowthArchiveError(message);
    }

    /** @param {unknown} value @returns {value is Record<string, unknown>} */
    function archiveRecord(value) {
      return typeof value === 'object' && value !== null && !Array.isArray(value);
    }

    /** @param {unknown} value @param {readonly string[]} keys @param {string} message */
    function archiveFields(value, keys, message) {
      requireArchive(archiveRecord(value) && Object.keys(value).length === keys.length
        && keys.every(key => Object.hasOwn(value, key)), message);
      return value;
    }

    /** @param {unknown} value @returns {value is number} */
    function archiveCount(value) {
      return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
    }

    /** @param {unknown} value @returns {value is string} */
    function archiveDate(value) {
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
      const time = Date.parse(value);
      return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
    }

    /** @param {number} points @returns {UnlockableDecoration[]} */
    function unlockedDecorations(points) {
      /** @type {UnlockableDecoration[]} */
      const unlockable = ['shell', 'star'];
      return unlockable.filter(decoration => points >= decorationPoints[decoration]);
    }

    /** @param {unknown} value */
    function archiveTokens(value) {
      const message = '存档的奖励去重记录无效。';
      requireArchive(Array.isArray(value), message);
      /** @type {Set<string>} */
      const tokens = new Set();
      for (const token of value) {
        requireArchive(typeof token === 'string' && /^[a-f0-9]{64}$/u.test(token) && !tokens.has(token), message);
        tokens.add(token);
      }
      return [...tokens];
    }

    /** @param {unknown} value @returns {GrowthArchive} */
    function validateGrowthArchive(value) {
      requireArchive(archiveRecord(value) && value.format === growthArchiveFormat, '这不是小鲸快递的成长存档。');
      requireArchive(value.version === growthArchiveVersion, '此存档的格式版本不受支持。');
      const fields = archiveFields(value, ['format', 'version', 'savedAt', 'growth', 'decorations', 'species', 'rewards'],
        '存档字段不完整或包含未识别的字段。');
      const { savedAt } = fields;
      requireArchive(typeof savedAt === 'string' && Number.isFinite(Date.parse(savedAt))
        && new Date(savedAt).toISOString() === savedAt, '存档的保存时间无效。');

      const growthMessage = '存档的成长进度不一致或无效。';
      const { points, deliveries, shells, firstFollowUp } = archiveFields(fields.growth,
        ['points', 'deliveries', 'shells', 'firstFollowUp'], growthMessage);
      requireArchive(archiveCount(points) && archiveCount(deliveries) && archiveCount(shells)
        && typeof firstFollowUp === 'boolean' && (!firstFollowUp || deliveries > 0), growthMessage);

      const decorationMessage = '存档的装饰或解锁记录无效。';
      const { equipped, unlocked } = archiveFields(fields.decorations, ['equipped', 'unlocked'], decorationMessage);
      const expectedUnlocked = unlockedDecorations(points);
      requireArchive(Array.isArray(unlocked) && unlocked.length === expectedUnlocked.length
        && expectedUnlocked.every(decoration => unlocked.includes(decoration)), decorationMessage);
      requireArchive(equipped === 'none' || ((equipped === 'shell' || equipped === 'star')
        && expectedUnlocked.includes(equipped)), decorationMessage);

      const speciesMessage = '存档的物种发现记录无效。';
      requireArchive(Array.isArray(fields.species), speciesMessage);
      /** @type {ArchiveSighting[]} */
      const species = [];
      for (const sighting of fields.species) {
        const { id, firstSeen, count } = archiveFields(sighting, ['id', 'firstSeen', 'count'], speciesMessage);
        requireArchive(typeof id === 'string' && Object.hasOwn(speciesCatalog, id), '此存档包含当前版本不支持的物种。');
        requireArchive(!species.some(record => record.id === id)
          && archiveDate(firstSeen) && archiveCount(count) && count > 0, speciesMessage);
        species.push({ id: /** @type {SpeciesId} */ (id), firstSeen, count });
      }

      const rewards = archiveFields(fields.rewards, ['days', 'deliveries', 'encounters'], '存档的奖励字段无效。');
      requireArchive(Array.isArray(rewards.days), growthMessage);
      /** @type {Map<string, ArchiveDay>} */
      const days = new Map();
      let awardedDeliveries = 0;
      let awardedShells = 0;
      for (const day of rewards.days) {
        const { date, deliveries: awarded, shellPicked } = archiveFields(day, ['date', 'deliveries', 'shellPicked'], growthMessage);
        requireArchive(archiveDate(date) && !days.has(date) && archiveCount(awarded) && awarded <= 2
          && typeof shellPicked === 'boolean', growthMessage);
        days.set(date, { date, deliveries: awarded, shellPicked });
        awardedDeliveries += awarded;
        awardedShells += Number(shellPicked);
      }
      const deliveryTokens = archiveTokens(rewards.deliveries);
      const encounters = archiveTokens(rewards.encounters);
      requireArchive(deliveryTokens.length === deliveries && awardedDeliveries <= deliveries && awardedShells === shells
        && points === awardedDeliveries + shells + Number(deliveries > 0) + Number(firstFollowUp), growthMessage);
      requireArchive(species.reduce((count, sighting) => count + sighting.count, 0) === encounters.length, speciesMessage);

      return {
        format: growthArchiveFormat, version: growthArchiveVersion, savedAt,
        growth: { points, deliveries, shells, firstFollowUp },
        decorations: { equipped, unlocked: expectedUnlocked },
        species,
        rewards: { days: [...days.values()], deliveries: deliveryTokens, encounters },
      };
    }

    /** @param {string} text */
    function parseGrowthArchive(text) {
      /** @type {unknown} */
      let value;
      try {
        value = JSON.parse(text);
      } catch {
        throw new GrowthArchiveError('文件不是有效的 JSON，可能已损坏。');
      }
      return validateGrowthArchive(value);
    }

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

    const growthDatabaseName = 'whale-express-growth';
    const archiveBackupKey = 'before-overwrite';
    const archiveMigrationKey = 'species-and-reward-keys-v1';
    const growthArchiveStores = ['progress', 'deliveries', 'species', 'encounters', 'archive'];
    /** @type {Promise<void> | undefined} */
    let growthDatabaseMigration;

    /** @template T @param {IDBDatabase} db @param {string[]} stores @param {IDBTransactionMode} mode
     * @param {(tx: IDBTransaction) => Promise<T>} operation @param {IDBTransactionOptions} [options] */
    async function growthTransaction(db, stores, mode, operation, options) {
      const tx = db.transaction(stores, mode, options);
      const committed = new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error ?? new Error('Growth transaction aborted'));
      });
      const result = operation(tx).catch(error => {
        try { tx.abort(); } catch { /* IndexedDB already settled the transaction. */ }
        throw error;
      });
      const [value] = await Promise.all([result, committed]);
      return value;
    }

    /** @template T @param {IDBObjectStore} store @returns {Promise<[string, T][]>} */
    async function growthEntries(store) {
      const [keys, values] = await Promise.all([
        readGrowthRequest(store.getAllKeys()),
        readGrowthRequest(store.getAll()),
      ]);
      return keys.map((key, index) => [/** @type {string} */ (key), values[index]]);
    }

    /** @param {'delivery' | 'encounter'} kind @param {string} key */
    async function rewardToken(kind, key) {
      if (!canFingerprintRewards) return key;
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([growthArchiveFormat, kind, key])));
      return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    }

    /** @param {'delivery' | 'encounter'} kind @param {string[]} keys */
    async function rewardTokens(kind, keys) {
      /** @type {string[]} */
      const tokens = [];
      // Legacy profiles can have many entries. Hash in batches outside the IndexedDB transaction.
      for (let i = 0; i < keys.length; i += 256) {
        tokens.push(...await Promise.all(keys.slice(i, i + 256).map(key => rewardToken(kind, key))));
      }
      return tokens;
    }

    async function readLegacySpecies() {
      const request = indexedDB.open('whale-express');
      let missing = false;
      request.onupgradeneeded = () => {
        // Avoid creating a legacy database for a fresh profile.
        missing = true;
        request.transaction?.abort();
      };
      /** @type {IDBDatabase | undefined} */
      let db;
      try {
        db = await readGrowthRequest(request);
        return await growthTransaction(db, ['species', 'encounters'], 'readonly', async tx => {
          const [species, encounters] = await Promise.all([
            /** @type {Promise<[SpeciesId, Sighting][]>} */ (growthEntries(tx.objectStore('species'))),
            /** @type {Promise<string[]>} */ (readGrowthRequest(tx.objectStore('encounters').getAllKeys())),
          ]);
          return { species, encounters };
        });
      } catch (error) {
        if (missing) return { species: [], encounters: [] };
        throw error;
      } finally {
        db?.close();
      }
    }

    /** @param {IDBDatabase} db */
    async function migrateGrowthArchive(db) {
      const mode = canFingerprintRewards ? true : 'local-keys';
      const migrated = await growthTransaction(db, ['archive'], 'readonly',
        async tx => readGrowthRequest(tx.objectStore('archive').get(archiveMigrationKey)));
      if (migrated === true || migrated === mode) return;

      // In a context without Web Crypto, keep existing rewards usable with local keys.
      // If crypto becomes available at the same origin, convert both ledgers before enabling archives.
      const [legacy, deliveryKeys] = await Promise.all([
        migrated === 'local-keys' ? growthTransaction(db, ['encounters'], 'readonly', async tx => ({
          species: [],
          encounters: /** @type {string[]} */ (await readGrowthRequest(tx.objectStore('encounters').getAllKeys())),
        })) : readLegacySpecies(),
        growthTransaction(db, ['deliveries'], 'readonly', async tx =>
          /** @type {Promise<string[]>} */ (readGrowthRequest(tx.objectStore('deliveries').getAllKeys()))),
      ]);
      const [deliveries, encounters] = await Promise.all([
        rewardTokens('delivery', deliveryKeys),
        rewardTokens('encounter', legacy.encounters),
      ]);
      await growthTransaction(db, growthArchiveStores, 'readwrite', async tx => {
        const archive = tx.objectStore('archive');
        if (await readGrowthRequest(archive.get(archiveMigrationKey)) !== migrated) return;
        const deliveryLedger = tx.objectStore('deliveries');
        const species = tx.objectStore('species');
        const encounterLedger = tx.objectStore('encounters');
        deliveryLedger.clear();
        encounterLedger.clear();
        for (const token of deliveries) deliveryLedger.add(true, token);
        for (const [id, sighting] of legacy.species) species.add(sighting, id);
        for (const token of encounters) encounterLedger.add(true, token);
        archive.put(mode, archiveMigrationKey);
      }, { durability: 'strict' });
    }

    async function openGrowthDatabase() {
      const request = indexedDB.open(growthDatabaseName, 2);
      request.onupgradeneeded = event => {
        const db = request.result;
        if (event.oldVersion === 0) {
          growthDatabaseMigration = undefined;
          db.createObjectStore('progress');
          db.createObjectStore('deliveries');
        }
        db.createObjectStore('species');
        db.createObjectStore('encounters');
        db.createObjectStore('archive');
      };
      const db = await readGrowthRequest(request);
      db.onversionchange = () => db.close();
      try {
        growthDatabaseMigration ??= migrateGrowthArchive(db).catch(error => {
          growthDatabaseMigration = undefined;
          throw error;
        });
        await growthDatabaseMigration;
        return db;
      } catch (error) {
        db.close();
        throw error;
      }
    }

    /** @param {IDBTransaction} tx */
    async function readGrowthArchive(tx) {
      const [progress, species, deliveryLedger, encounterLedger] = await Promise.all([
        /** @type {Promise<[string, SavedGrowth | GrowthDay][]>} */ (growthEntries(tx.objectStore('progress'))),
        /** @type {Promise<[SpeciesId, Sighting][]>} */ (growthEntries(tx.objectStore('species'))),
        /** @type {Promise<[string, boolean][]>} */ (growthEntries(tx.objectStore('deliveries'))),
        /** @type {Promise<[string, boolean][]>} */ (growthEntries(tx.objectStore('encounters'))),
      ]);
      const saved = progress.find(([key]) => key === 'whale')?.[1];
      const { points, deliveries, shells, firstFollowUp, equipped } = /** @type {SavedGrowth | undefined} */ (saved) ?? emptyGrowth;
      return validateGrowthArchive({
        format: growthArchiveFormat,
        version: growthArchiveVersion,
        savedAt: new Date().toISOString(),
        growth: { points, deliveries, shells, firstFollowUp },
        decorations: { equipped, unlocked: unlockedDecorations(points) },
        species: species.map(([id, { firstSeen, count }]) => ({ id, firstSeen, count })),
        rewards: {
          days: progress.filter(([key]) => key !== 'whale').map(([date, record]) => {
            const { deliveries, shellPicked } = /** @type {GrowthDay} */ (record);
            return { date, deliveries, shellPicked };
          }),
          deliveries: deliveryLedger.filter(([, active]) => active === true).map(([token]) => token),
          encounters: encounterLedger.filter(([, active]) => active === true).map(([token]) => token),
        },
      });
    }

    /** @param {IDBTransaction} tx @param {GrowthArchive} incoming */
    async function replaceGrowthArchive(tx, incoming) {
      const backup = await readGrowthArchive(tx);
      const progress = tx.objectStore('progress');
      const species = tx.objectStore('species');
      const deliveries = tx.objectStore('deliveries');
      const encounters = tx.objectStore('encounters');
      tx.objectStore('archive').put(backup, archiveBackupKey);
      progress.clear();
      progress.put({ ...incoming.growth, equipped: incoming.decorations.equipped }, 'whale');
      for (const { date, deliveries, shellPicked } of incoming.rewards.days) {
        progress.put({ deliveries, shellPicked }, date);
      }
      species.clear();
      for (const { id, firstSeen, count } of incoming.species) species.put({ firstSeen, count }, id);

      // Keep previously seen local tokens as replay guards, without counting or exporting them.
      for (const token of backup.rewards.deliveries) deliveries.put(false, token);
      for (const token of backup.rewards.encounters) encounters.put(false, token);
      for (const token of incoming.rewards.deliveries) deliveries.put(true, token);
      for (const token of incoming.rewards.encounters) encounters.put(true, token);
    }

    function createGrowthStore() {
      const channel = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel(growthDatabaseName);
      /** @type {Set<() => void>} */
      const listeners = new Set();
      /** @type {Set<() => void>} */
      const speciesListeners = new Set();
      /** @type {Map<string, GrowthDelivery>} */
      const unsavedDeliveries = new Map();
      /** @type {GrowthSnapshot} */
      let snapshot = { status: 'loading', progress: { ...emptyGrowth, shellAvailable: false }, hasBackup: false };
      let pending = Promise.resolve();
      let disposed = false;
      let dayTimer = 0;

      /** @param {GrowthSnapshot} next */
      function publish(next) {
        if (disposed) return;
        snapshot = next;
        for (const listener of listeners) listener();
      }

      function notifySpecies() {
        for (const listener of speciesListeners) listener();
      }

      /** @param {GrowthChange} [change] */
      function schedule(change) {
        pending = pending.then(async () => {
          if (disposed) return;
          /** @type {IDBDatabase | undefined} */
          let db;
          try {
            db = await openGrowthDatabase();
            if (disposed) return;

            const originals = [...unsavedDeliveries.values()];
            const tokens = await rewardTokens('delivery', originals.map(({ id }) => id));
            const deliveries = originals.map((delivery, index) => ({ ...delivery, id: tokens[index] }));
            const writable = change !== undefined || deliveries.length > 0;
            const result = await growthTransaction(db, ['progress', 'deliveries', 'archive'],
              writable ? 'readwrite' : 'readonly', async tx => {
                const [updated, backup] = await Promise.all([
                  updateGrowth(tx, growthDay(Date.now()), deliveries, change),
                  readGrowthRequest(tx.objectStore('archive').getKey(archiveBackupKey)),
                ]);
                return { ...updated, hasBackup: backup !== undefined };
              });
            // Retain verified writes until commit so focus or the next operation can retry them.
            for (const { id } of originals) unsavedDeliveries.delete(id);
            publish({ status: 'ready', progress: result.progress, hasBackup: result.hasBackup });
            if (result.changed && !disposed) channel?.postMessage('growth');
          } catch {
            publish({ ...snapshot, status: 'error' });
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

      /** @template T @param {string[]} stores @param {IDBTransactionMode} mode
       * @param {(tx: IDBTransaction) => Promise<T>} operation */
      async function archiveTransaction(stores, mode, operation) {
        requireArchive(canFingerprintRewards, archiveSecureContextMessage);
        await pending;
        const db = await openGrowthDatabase();
        try {
          return await growthTransaction(db, stores, mode, operation, { durability: 'strict' });
        } finally {
          db.close();
        }
      }

      if (channel !== undefined) {
        channel.onmessage = ({ data }) => {
          if (data === 'species' || data === 'archive') notifySpecies();
          if (data === 'growth' || data === 'archive') refresh();
        };
      }
      window.addEventListener('focus', refresh);
      refresh();
      return {
        getSnapshot: () => snapshot,
        /** @param {() => void} listener */
        subscribe(listener) {
          listeners.add(listener);
          return () => { listeners.delete(listener); };
        },
        /** @param {() => void} listener */
        subscribeSpecies(listener) {
          speciesListeners.add(listener);
          return () => { speciesListeners.delete(listener); };
        },
        /** @param {string | null} encounter */
        async recordSighting(encounter) {
          const { record, changed } = await loadAndRecordSighting(encounter);
          if (changed && !disposed) {
            notifySpecies();
            channel?.postMessage('species');
          }
          return record;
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
        readArchive: () => archiveTransaction(growthArchiveStores, 'readonly', readGrowthArchive),
        readArchiveBackup: () => archiveTransaction(['archive'], 'readonly', async tx =>
          /** @type {Promise<GrowthArchive | undefined>} */ (readGrowthRequest(tx.objectStore('archive').get(archiveBackupKey)))),
        /** @param {GrowthArchive} incoming */
        async replaceArchive(incoming) {
          await archiveTransaction(growthArchiveStores, 'readwrite', tx => replaceGrowthArchive(tx, incoming));
          if (!disposed) {
            notifySpecies();
            channel?.postMessage('archive');
            await schedule();
          }
        },
        dispose() {
          disposed = true;
          window.clearTimeout(dayTimer);
          window.removeEventListener('focus', refresh);
          channel?.close();
          listeners.clear();
          speciesListeners.clear();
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
    const unavailableMailbox = { subscribe: () => () => {}, getSnapshot: () => null };

    /** @typedef {import('./dsh-contract').InboxTarget} InboxTarget */
    /** @typedef {import('./dsh-contract').InboxMessage} InboxMessage */
    /** @typedef {import('./dsh-contract').Inbox} Inbox */
    /** @typedef {{ turn: number, step: number }} StepLocation */
    /** @typedef {{ seq: number, time: number }} EventPosition */
    /** @typedef {StepLocation & EventPosition} Postmark */
    /** @typedef {{ message: InboxMessage, target?: InboxTarget, admission?: EventPosition, postmark?: Postmark, seq?: number, claim?: number, returned?: number, status: 'queued' | 'claimed' | 'canceled' | 'delivered' | 'unknown' }} InboxRecord */
    /** @typedef {{ id: string, requestId?: string, target?: InboxTarget, text: string, status: InboxRecord['status'] | 'accepted', lastStatus?: 'queued' | 'claimed' | 'accepted', returned?: number, admissionTime?: number, observedAt?: number, waitMs?: number, postmark?: Postmark, responseConfirmed?: boolean, actions?: string }} Letter */
    /** @typedef {'collect' | 'deliver' | 'return'} CourierMotion */
    /** @typedef {({ kind: 'deliver', step: string } | { kind: 'collect' | 'return', step?: undefined }) & { seq: number, ids: string[] }} MotionCue */
    /** @typedef {MotionCue & { beat: number, startedAt: number }} CourierAction */
    /** @typedef {{ letters: Letter[], reconciling: boolean, partial: boolean, action?: CourierAction }} Mailbox */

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
      let mailbox = { letters: [], reconciling: true, partial: false };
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
        updateMotion(next, current, synchronized);
        const updated = {
          letters: next, reconciling: !current || (projectionSeq !== undefined && !synchronized),
          partial: eventSource.getSnapshot().hasMore, action,
        };
        if (JSON.stringify(updated) === JSON.stringify(mailbox)) return;
        mailbox = updated;
        notify();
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
            if (change.kind === 'replace') {
              clearMotion();
              motionThrough = fold.journalSeq;
            }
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
      motionThrough = fold.journalSeq;
      publish();
      return {
        getSnapshot: () => mailbox,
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
        },
      };
    }

    const letterStatus = {
      accepted: 'DSH 已接收，等待收件箱确认', queued: 'DSH 已接收，等待领取', claimed: '已领取，等待写入',
      canceled: '已从队列撤回', delivered: '已写入', unknown: '当前状态待核实',
    };

    // DSH's color-scheme drives the artwork without resetting the scene.
    const oceanStyles = `
      .whale-ocean, .whale-guide {
        position: relative;
        display: block;
        width: 100%;
        height: 120px;
        margin: 0.35rem 0 0;
        padding: 0;
        border: 1px solid light-dark(#7ba9a2, #3d6088);
        border-radius: 0.65rem;
        overflow: hidden;
        cursor: pointer;
        touch-action: manipulation;
        color: light-dark(#244f56, #d7f8ff);
        background:
          radial-gradient(ellipse at 22% -20%, light-dark(#fff7d9, #3579a7), transparent 64%),
          radial-gradient(ellipse at 79% 71%, light-dark(#d9efd5a8, #30558075), transparent 58%),
          radial-gradient(light-dark(#487e822b, transparent) 0.45px, transparent 0.7px) 0 0 / 3px 5px,
          linear-gradient(173deg, light-dark(#e1f4e8, #152d58), light-dark(#87c5c4, #10152f));
        --whale-water-light: light-dark(#fff8d8, #78ddfc);
        --whale-water-deep: light-dark(#337c87, #5782ba);
        --whale-fish: light-dark(#428c94, #59b3de);
        --whale-fish-belly: light-dark(#fdedc7, #c3f9ff);
        --whale-fish-edge: light-dark(#286773, #a2e9ff);
        --whale-pencil: light-dark(#28677370, transparent);
        --whale-plankton: light-dark(#fffbdebb, #9deaffc0);
        --whale-food: light-dark(#9b6128, #ffe39c);
      }
      .whale-guide {
        position: fixed; inset: 0; width: min(22rem, 92vw); height: auto; max-height: 85dvh; margin: auto;
        padding: 1rem; overflow: auto; cursor: auto; font-size: 0.9rem;
      }
      .whale-guide:not([open]) { display: none; }
      .whale-guide::backdrop { background: #071a334d; }
      .whale-guide header { display: flex; align-items: center; justify-content: space-between; }
      .whale-guide button, .whale-guide-open {
        border-radius: 0.5rem; padding: 0.2rem 0.55rem; font-size: 0.8rem;
        color: inherit; background: color-mix(in srgb, currentColor 9%, transparent); cursor: pointer;
      }
      .whale-guide-open { display: block; margin: 0.25rem 0 0 auto; }
      .whale-guide svg { display: block; width: 100%; max-height: 30dvh; }
      .whale-guide .whale-lights { fill: light-dark(transparent, #defeff); }
      .whale-guide [data-whale-fish] { filter: drop-shadow(0 0 1px light-dark(transparent, #68edff)); }
      .whale-guide p { margin: 0.6rem 0; line-height: 1.55; }
      @media (prefers-reduced-motion: no-preference) {
        .whale-guide[open] [data-whale-fish] { animation: whale-swim 3s ease-in-out infinite; }
        .whale-guide[open] [data-whale-tail] { transform-origin: -9px 0; animation: whale-wag 0.45s ease-in-out infinite alternate; }
        @keyframes whale-swim { 50% { transform: translate(2px, -1px) rotate(-4deg); } }
        @keyframes whale-wag { from { transform: rotate(-20deg); } to { transform: rotate(20deg); } }
      }
      .whale-ocean:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
      .whale-ocean svg { display: block; width: 100%; height: 100%; pointer-events: none; }
      .whale-ocean [data-whale-fish="near"] {
        filter: drop-shadow(0 0 2px light-dark(transparent, #69ebf6a0));
      }
      .whale-ocean > span {
        position: absolute;
        right: 0.45rem;
        bottom: 0.35rem;
        padding: 0.12rem 0.4rem;
        border-radius: 0.45rem;
        background: light-dark(#f0f9ed, #172e54);
        font-size: 0.75rem;
        pointer-events: none;
      }
    `;

    const shoals = [
      { name: 'far', count: 4, size: 0.66, speed: 24, height: 0.28 },
      { name: 'near', count: 8, size: 1, speed: 54, height: 0.59 },
    ];

    /** @param {number} value @param {number} min @param {number} max */
    const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

    /** @param {string} depth @param {number} index */
    function fishArt(depth, index) {
      const edge = 'var(--whale-fish-edge)';
      const body = 'var(--whale-fish)';
      return createElement('g', { key: `${depth}-${index}`, 'data-whale-fish': depth, visibility: depth === 'guide' ? undefined : 'hidden' },
        createElement('path', {
          'data-whale-tail': true, d: 'M-8 0 Q-13 -5 -17 -4 L-15 0 L-17 4 Q-13 5 -8 0Z',
          fill: body, stroke: edge, strokeWidth: 0.7,
        }),
        createElement('path', {
          d: 'M-10 0 Q-4 -7 4 -5 Q10 -4 12 0 Q9 5 2 5 Q-5 6 -10 0Z',
          fill: body, stroke: edge, strokeWidth: 0.7,
        }),
        createElement('path', {
          d: 'M-6 1 Q2 3 10 0 Q7 4 2 4 Q-3 4 -6 1Z', fill: 'var(--whale-fish-belly)', opacity: 0.78,
        }),
        createElement('path', {
          'data-whale-fin': true, d: 'M2 0 Q0 6 -5 4 Q-5 2 -1 0', fill: edge,
        }),
        createElement('path', {
          d: 'M-6 -1l2 -2m0 2 2 -2m0 2 1 -1', fill: 'none', stroke: 'var(--whale-pencil)', strokeWidth: 0.55,
        }),
        depth === 'guide' ? createElement('g', null,
          createElement('path', { d: 'M-6 -4 Q-3 -9 1 -8 L4 -5 Q0 -5 -6 -4Z', fill: edge }),
          createElement('path', { d: 'M4 -3 Q2 0 5 2 M-14 -2 L-11 0 L-14 2', fill: 'none', stroke: edge, strokeWidth: 0.4 }),
          createElement('g', { className: 'whale-lights' },
            createElement('circle', { cx: -7, cy: 0, r: 0.45 }),
            createElement('circle', { cx: -4, cy: -0.5, r: 0.55 }),
            createElement('circle', { cx: -1, cy: -1, r: 0.65 }),
            createElement('circle', { cx: 2, cy: -1.5, r: 0.75 }))) : null,
        createElement('circle', { cx: 7, cy: -1.4, r: 1.05, fill: '#14283f' }));
    }

    /** @param {SVGSVGElement} svg @param {HTMLButtonElement} button */
    function animateOcean(svg, button) {
      const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
      const fishNodes = Array.from(svg.querySelectorAll('[data-whale-fish]'));
      const swell = svg.querySelector('[data-whale-swell]');
      const foodArt = svg.querySelector('[data-whale-food]');
      let width = svg.clientWidth || 360;
      let height = svg.clientHeight || 120;
      let elapsed = 0;
      let lastFrame = 0;
      let frame = 0;
      let foodTimer = 0;
      /** @type {{ x: number, y: number, until: number } | undefined} */
      let food;
      /** @type {typeof food} */
      let dispersal;
      let nodeIndex = 0;
      const schools = shoals.map(shoal => ({ ...shoal, fish: Array.from({ length: shoal.count }, (_, index) => {
        const node = fishNodes[nodeIndex++];
        return {
          node, tail: node.querySelector('[data-whale-tail]'), fin: node.querySelector('[data-whale-fin]'),
          x: width * 0.29 + (index % 4 - 1.5) * 23 * shoal.size,
          y: height * shoal.height + (index < 4 ? -9 : 9) * shoal.size,
          vx: shoal.speed * 0.55, vy: 0, facing: 1, stroke: index * 1.15,
        };
      }) }));

      /** @param {number} dt */
      function draw(dt) {
        if (width === 0 || height === 0) return;
        if (food && elapsed >= food.until) {
          dispersal = { ...food, until: elapsed + 1.8 };
          food = undefined;
        }
        if (dispersal && elapsed >= dispersal.until) dispersal = undefined;
        const feeding = food && !motion.matches ? food : undefined;
        for (const school of schools) {
          const target = feeding ?? dispersal ?? {
            x: width * (0.5 + 0.34 * Math.sin(elapsed * school.speed / Math.max(width * 0.34, 1) - 0.68)),
            y: height * school.height + Math.sin(elapsed * 0.71 + school.size) * 10,
          };
          const spread = feeding ? 8 : dispersal ? 66 : 34;
          const clearance = 23 * school.size;
          const limit = feeding ? school.speed + 105 : school.speed + (dispersal ? 35 : 14);
          // Read the whole school before advancing it so avoidance is symmetric.
          const desired = school.fish.map((fish, index) => {
            const phase = index * 2.4;
            let dx = (target.x + Math.cos(phase) * spread * school.size - fish.x) * (feeding ? 3 : 1.45);
            let dy = (target.y + Math.sin(phase) * spread * 0.52 * school.size - fish.y) * (feeding ? 3 : 1.45);
            for (const neighbor of school.fish) {
              const x = fish.x - neighbor.x;
              const y = fish.y - neighbor.y;
              const distance = Math.hypot(x, y);
              if (distance > 0 && distance < clearance) {
                const strength = 9 * (clearance - distance) / distance;
                dx += x * strength;
                dy += y * strength;
              }
            }
            const scale = Math.max(1, Math.hypot(dx, dy) / limit);
            return { x: dx / scale, y: dy / scale };
          });

          const margin = Math.min(17, width / 2);
          const ease = 1 - Math.exp(-dt * 6);
          for (const [index, fish] of school.fish.entries()) {
            fish.vx += (desired[index].x - fish.vx) * ease;
            fish.vy += (desired[index].y - fish.vy) * ease;
            fish.x = clamp(fish.x + fish.vx * dt, margin, width - margin);
            fish.y = clamp(fish.y + fish.vy * dt, 13, height - 15);
            if (Math.abs(fish.vx) > 4) fish.facing += (Math.sign(fish.vx) - fish.facing) * ease;
            const travel = Math.min(1, Math.hypot(fish.vx, fish.vy) / (school.speed + 55));
            fish.stroke += dt * (6 + 16 * travel);
            const bend = 11 + 17 * travel;
            const pitch = clamp(fish.vy * Math.sign(fish.facing) * 0.38, -28, 28);
            fish.node.setAttribute('transform', `translate(${fish.x} ${fish.y}) rotate(${pitch}) scale(${school.size * fish.facing} ${school.size})`);
            fish.node.removeAttribute('visibility');
            fish.tail?.setAttribute('transform', `rotate(${Math.sin(fish.stroke) * bend} -9 0)`);
            fish.fin?.setAttribute('transform', `rotate(${Math.cos(fish.stroke) * bend * 0.6} 1 0)`);
          }
        }
        swell?.setAttribute('transform', `translate(${Math.sin(elapsed * 0.8) * 8} ${height - 18})`);
        if (food) foodArt?.setAttribute('transform', `translate(${food.x} ${food.y})`);
        foodArt?.setAttribute('visibility', food ? 'visible' : 'hidden');
      }

      /** @param {number} now */
      function tick(now) {
        const dt = lastFrame === 0 ? 0 : Math.min(0.04, (now - lastFrame) / 1000);
        lastFrame = now;
        elapsed += dt;
        draw(dt);
        frame = requestAnimationFrame(tick);
      }

      function updateMotion() {
        cancelAnimationFrame(frame);
        lastFrame = 0;
        if (document.hidden || !svg.clientWidth || !svg.clientHeight) return;
        draw(0);
        if (!motion.matches) frame = requestAnimationFrame(tick);
      }

      function updateFoodMotion() {
        clearTimeout(foodTimer);
        if (motion.matches && food) {
          foodTimer = window.setTimeout(() => {
            food = undefined;
            updateMotion();
          }, 2600);
        }
        updateMotion();
      }

      const resize = new ResizeObserver(() => {
        const nextWidth = svg.clientWidth;
        const nextHeight = svg.clientHeight;
        if (nextWidth && nextHeight && (nextWidth !== width || nextHeight !== height)) {
          for (const { fish } of schools) {
            for (const swimmer of fish) {
              swimmer.x *= nextWidth / width;
              swimmer.y *= nextHeight / height;
            }
          }
          for (const point of [food, dispersal]) {
            if (!point) continue;
            point.x *= nextWidth / width;
            point.y *= nextHeight / height;
          }
          width = nextWidth;
          height = nextHeight;
        }
        updateMotion();
      });

      /** @param {MouseEvent} event */
      function feed(event) {
        const bounds = svg.getBoundingClientRect();
        const x = clamp(event.detail === 0 ? width / 2 : event.clientX - bounds.left, 10, width - 10);
        const y = clamp(event.detail === 0 ? height / 2 : event.clientY - bounds.top, 13, height - 15);
        const crossing = Math.max(...schools.flatMap(({ fish, speed }) =>
          fish.map(swimmer => Math.hypot(swimmer.x - x, swimmer.y - y) / (speed + 80))));
        food = { x, y, until: elapsed + 2.6 + crossing };
        dispersal = undefined;
        updateFoodMotion();
      }

      resize.observe(svg);
      button.addEventListener('click', feed);
      motion.addEventListener('change', updateFoodMotion);
      document.addEventListener('visibilitychange', updateMotion);
      updateMotion();
      return () => {
        cancelAnimationFrame(frame);
        clearTimeout(foodTimer);
        resize.disconnect();
        button.removeEventListener('click', feed);
        motion.removeEventListener('change', updateFoodMotion);
        document.removeEventListener('visibilitychange', updateMotion);
      };
    }

    /** @param {{ statusRef: { current: HTMLDivElement | null } }} props */
    function OceanScene({ statusRef }) {
      const buttonRef = useRef(/** @type {HTMLButtonElement | null} */ (null));
      useLayoutEffect(() => {
        const button = buttonRef.current;
        return () => {
          if (document.activeElement === button && statusRef.current?.isConnected) {
            statusRef.current.focus({ preventScroll: true });
          }
        };
      }, [statusRef]);
      useEffect(() => {
        const button = buttonRef.current;
        const svg = button?.querySelector('svg');
        if (button && svg) return animateOcean(svg, button);
      }, []);
      return createElement('button', {
        ref: buttonRef, type: 'button', className: 'whale-ocean', 'aria-label': '投喂鱼群',
        // Pointer feeding should leave the native composer and its selection in place.
        onMouseDown: (/** @type {MouseEvent} */ event) => { if (event.button === 0) event.preventDefault(); },
      }, createElement('svg', { 'aria-hidden': 'true', focusable: 'false' },
        createElement('path', { d: 'M0 0H46L106 110H88Z M58 0H76L132 105H122Z', fill: 'var(--whale-water-light)', opacity: 0.24 }),
        createElement('rect', { y: '89%', width: '100%', height: '11%', fill: 'var(--whale-water-deep)', opacity: 0.16 }),
        createElement('g', { fill: 'var(--whale-plankton)' },
          createElement('circle', { cx: '12%', cy: '30%', r: 1.8 }),
          createElement('circle', { cx: '27%', cy: '82%', r: 1.2 }),
          createElement('circle', { cx: '59%', cy: '21%', r: 1.5 }),
          createElement('circle', { cx: '73%', cy: '76%', r: 1.7 }),
          createElement('circle', { cx: '86%', cy: '33%', r: 1.1 })),
        createElement('g', { opacity: 0.56 }, ...Array.from({ length: shoals[0].count }, (_, index) => fishArt('far', index))),
        createElement('g', { 'data-whale-swell': true, fill: 'none', stroke: 'var(--whale-water-deep)', opacity: 0.45 },
          createElement('path', { d: 'M-12 13 Q29 -3 64 8 T150 9 T242 7 T334 8 T426 8 T518 7 T610 8 T702 8 T794 8 T886 8 T978 8', strokeWidth: 1.4 }),
          createElement('path', { d: 'M20 16Q27 -1 21 -6 M26 16Q34 3 40 1 M62 18Q60 9 66 7', strokeWidth: 1.7, strokeLinecap: 'round' })),
        ...Array.from({ length: shoals[1].count }, (_, index) => fishArt('near', index)),
        createElement('g', { 'data-whale-food': true, fill: 'var(--whale-food)', visibility: 'hidden' },
          createElement('circle', { r: 2.3 }),
          createElement('circle', { cx: -5, cy: 4, r: 1.6 }),
          createElement('circle', { cx: 5, cy: -3, r: 1.5 })),
      ), createElement('span', { 'aria-hidden': 'true' }, '投喂'));
    }

    /** @typedef {import('./dsh-contract').SessionBinding['eventSource']} Events */

    // The host starts a turn before the first step and keeps its sequence
    // through tool calls, model retries and history replay.
    /** @param {Events} events */
    function currentEncounter(events) {
      const { entries } = events.getSnapshot();
      for (let i = entries.length - 1; i >= 0; i--) {
        const { event } = entries[i];
        if (event.type === 'turn/end') break;
        if (event.type === 'turn/start') return event.seq;
      }
      return null;
    }

    /** @param {string | null} encounter */
    async function loadAndRecordSighting(encounter) {
      const token = encounter === null ? null : await rewardToken('encounter', encounter);
      const db = await openGrowthDatabase();
      try {
        return await growthTransaction(db, ['species', 'encounters'], token ? 'readwrite' : 'readonly', async tx => {
          const species = tx.objectStore('species');
          const encounters = tx.objectStore('encounters');
          const record = /** @type {Sighting | undefined} */ (await readGrowthRequest(species.get('shoal')));
          if (token === null || await readGrowthRequest(encounters.getKey(token)) !== undefined) {
            return { record, changed: false };
          }
          const updated = {
            firstSeen: record?.firstSeen ?? growthDay(Date.now()),
            count: (record?.count ?? 0) + 1,
          };
          encounters.add(true, token);
          species.put(updated, 'shoal');
          return { record: updated, changed: true };
        });
      } finally {
        db.close();
      }
    }

    /** @param {{ sessionId: string, events: Events, active: boolean, growth: ReturnType<typeof createGrowthStore> }} props */
    function FishGuide({ sessionId, events, active, growth }) {
      const dialog = useRef(/** @type {HTMLDialogElement | null} */ (null));
      const [record, setRecord] = useState(() => /** @type {Sighting | undefined | null | 'loading'} */ ('loading'));
      const turn = useSyncExternalStore(
        listener => events.subscribe(listener),
        () => active ? currentEncounter(events) : null,
      );
      useEffect(() => {
        let disposed = false;
        let request = 0;
        /** @param {string | null} encounter */
        async function refresh(encounter) {
          const current = ++request;
          try {
            const saved = await growth.recordSighting(encounter);
            if (!disposed && current === request) setRecord(saved);
          } catch {
            if (!disposed && current === request) setRecord(null);
          }
        }
        const reload = () => { void refresh(null); };
        const unsubscribeSpecies = growth.subscribeSpecies(reload);
        void refresh(turn === null ? null : JSON.stringify([sessionId, turn]));
        window.addEventListener('focus', reload);
        const guide = dialog.current;
        guide?.addEventListener('toggle', reload);
        return () => {
          disposed = true;
          unsubscribeSpecies();
          window.removeEventListener('focus', reload);
          guide?.removeEventListener('toggle', reload);
        };
      }, [sessionId, turn, growth]);

      function play() {
        const fish = dialog.current?.querySelector('svg');
        if (!fish) return;
        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        fish.getAnimations().forEach(animation => animation.cancel());
        fish.animate(reduced ? [{ opacity: 0.55 }, { opacity: 1 }] : [
          { transform: 'none' }, { transform: 'translate(12%, -9%) rotate(-15deg)', offset: 0.35 },
          { transform: 'translate(-5%, 4%) rotate(8deg)' }, { transform: 'none' },
        ], { duration: reduced ? 250 : 850, easing: 'ease-in-out' });
      }

      const loading = record === 'loading';
      const sighting = loading ? undefined : record;
      const emptyMessage = loading ? '正在读取图鉴…'
        : record === null ? '图鉴存储暂时不可用，请检查站点存储权限。' : '等待任务时，留意海面游过的鱼群。';
      return createElement('div', null,
        createElement('button', {
          type: 'button', className: 'whale-guide-open', 'aria-haspopup': 'dialog',
          onClick: () => dialog.current?.showModal(),
        }, sighting ? '图鉴 · ' + speciesCatalog.shoal.name : '生物图鉴'),
        createElement('dialog', { ref: dialog, className: 'whale-guide', 'aria-label': '生物图鉴' },
          createElement('header', null, createElement('strong', null, '生物图鉴'),
            createElement('button', { type: 'button', onClick: () => dialog.current?.close() }, '关闭图鉴')),
          sighting ? createElement('article', null,
            createElement('svg', { viewBox: '-25 -11 46 22', role: 'img', 'aria-label': speciesCatalog.shoal.name }, fishArt('guide', 0)),
            createElement('header', null, createElement('strong', null, speciesCatalog.shoal.name + ' · ' + speciesCatalog.shoal.rarity),
              createElement('button', { type: 'button', onClick: play }, '逗逗它')),
            createElement('p', null, '鱼的侧线能感知水流变化。邻居一转弯，身边的鱼就能察觉，整群鱼也能很快跟着转向。'),
            createElement('p', null, '首次发现 ' + sighting.firstSeen + ' · 发现次数 ' + sighting.count))
            : createElement('p', null, emptyMessage)));
    }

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
    function renderLetter(letter, now, { expanded = false, stamp = true } = {}) {
      const { id, target, text, status, lastStatus, returned, admissionTime, postmark, responseConfirmed, observedAt, waitMs, requestId, actions } = letter;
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
      }, createElement('div', {
        title: text, style: expanded ? { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }
          : { textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' },
      }, text), createElement('div', null,
        destination === undefined ? null : `${destination} · `,
        written === undefined ? letterStatus[status] : stamp
          ? createElement('strong', { 'data-whale-postmark': true }, `邮戳 · ${written}`) : written,
        ` · ${wait}`,
        returned === undefined ? null : ' · 曾退回队列',
        returned !== undefined && active && admissionTime !== undefined
          ? ` · 首次入队 ${new Date(admissionTime).toLocaleTimeString()}` : null,
        lastStatus === undefined ? null : ` · 最后确认：${lastLetterStatus[lastStatus]}`),
      postmark === undefined ? null : createElement('div', null, responseConfirmed ? '该步模型服务已响应' : '该步模型回音待确认'),
      actions === undefined ? null : createElement('div', null, actions));
    }

    /** @param {Mailbox & { selected?: Letter, closeLetter: () => void, detailId: string }} props */
    function LetterList({ letters, reconciling, partial, selected, closeLetter, detailId }) {
      const [open, setOpen] = useState(() => false);
      const [now, setNow] = useState(() => performance.now());
      /** @param {Letter} letter */
      const renderRow = letter => renderLetter(letter, now, { stamp: open || letter.id !== selected?.id });
      const ticking = selected?.status === 'queued' || selected?.status === 'claimed'
        || (open && letters.some(({ status }) => status === 'queued' || status === 'claimed'));
      useEffect(() => {
        if (!ticking) return;
        setNow(performance.now());
        const timer = setInterval(() => setNow(performance.now()), 1000);
        return () => clearInterval(timer);
      }, [ticking]);
      return createElement('div', null, selected === undefined ? null : createElement('section', {
        id: detailId, className: 'whale-express-open-letter', 'aria-label': '瓶中信件',
      }, createElement('button', {
        type: 'button', className: 'whale-express-close-letter', 'aria-label': '关闭瓶中信件', onClick: closeLetter,
      }, '×'), renderLetter(selected, now, { expanded: true, stamp: !open })), createElement('details', {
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
          if (group.length === 1 || first.postmark === undefined) return renderRow(first);
          const key = stepKey(first.postmark);
          return createElement('li', {
            key: `batch:${key}`, 'data-whale-batch': key, style: { paddingBlock: '0.25rem' },
          }, createElement('strong', null, `同批回执 · ${stepLabel(first.postmark)} · ${group.length} 封`),
          createElement('ol', { style: { paddingInlineStart: '1.2rem' } }, ...group.map(renderRow)));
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
        inset: 8dvh 0 auto;
        margin: 0 auto;
        padding: 1rem;
        width: min(22rem, calc(100% - 2rem));
        max-height: 68dvh;
        overflow: auto;
        border: 1px solid light-dark(#7ba9a2, #547fab);
        border-radius: 0.75rem;
        color: light-dark(#203d46, #d7f8ff);
        background: light-dark(#f1f8f2, #142749);
      }
      .whale-express-wardrobe header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem; }
      .whale-express-wardrobe p { margin: 0.55rem 0; }
      .whale-express-wardrobe ul { list-style: none; margin: 0.35rem 0; padding: 0; }
      .whale-express-wardrobe li { display: flex; align-items: center; gap: 0.5rem; margin-block: 0.35rem; }
      .whale-express-wardrobe button[aria-pressed="true"] { border-color: currentColor; font-weight: 600; }
      .whale-express-wardrobe button:disabled { opacity: 0.65; cursor: default; }
      .whale-express-archive {
        margin-top: 0.75rem;
        padding-top: 0.65rem;
        border-top: 1px solid color-mix(in srgb, currentColor 28%, transparent);
      }
      .whale-express-archive-actions { display: flex; flex-wrap: wrap; gap: 0.4rem; margin: 0.5rem 0; }
      .whale-express-archive-preview {
        margin: 0.65rem 0;
        padding: 0.65rem;
        border: 1px solid color-mix(in srgb, currentColor 28%, transparent);
        border-radius: 0.5rem;
      }
      .whale-express-archive p:empty { margin: 0; }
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
        min-height: 3rem;
        aspect-ratio: 120 / 58;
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
      .whale-express-ocean[data-whale-reaction="deliver"] .courier {
        animation: whale-express-deliver var(--whale-action-duration) ease-in-out both;
      }
      .whale-express-ocean[data-whale-reaction="notice"] .courier { animation: none; }
      .whale-express-ocean[data-whale-reaction="idle"] .courier {
        animation: whale-express-wave var(--whale-action-duration) ease-in-out both;
      }
      .whale-express-ocean[data-whale-reaction="waiting"] .courier {
        animation: whale-express-nod var(--whale-action-duration) ease-in-out both;
      }
      .whale-express-ocean[data-whale-reaction="delivering"] .fin {
        animation: whale-express-guard var(--whale-action-duration) ease-in-out both;
      }
      .whale-express-ocean[data-whale-reaction="bubble"] .whale-express-bubble {
        animation: whale-express-pop var(--whale-action-duration) ease-out both;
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
        .whale-express-bottle,
        .whale-express-ocean .whale-express-art .courier,
        .whale-express-ocean .whale-express-art .tail,
        .whale-express-ocean .whale-express-art .fin,
        .whale-express-ocean .whale-express-pop .whale-express-bubble { animation: none; }
        .whale-express-ocean[data-whale-reaction="bubble"] .whale-express-pop .whale-express-bubble { opacity: 0.25; }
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

    /** @param {{ letters: Letter[], action?: CourierAction, view: ReceiptView, decoration: Decoration, canPickShell: boolean, onPickShell: () => void, selectedId?: string, detailId: string, selectLetter: (id: string) => void }} props */
    function CourierScene({ letters, action, view, decoration, canPickShell, onPickShell, selectedId, detailId, selectLetter }) {
      const ocean = useRef(/** @type {HTMLDivElement | null} */ (null));
      const { receipt } = view;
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
      }, createElement(Ocean, { ...view, courierAction: action?.kind, decoration, canPickShell, onPickShell }),
        bottles.length === 0 ? null : createElement('div', { className: 'whale-express-bottles' },
          ...bottles.map(({ id, status, target, text }, index) => createElement('button', {
            key: id, type: 'button', 'data-whale-bottle': id, 'data-whale-status': status, 'data-whale-target': target,
            'data-whale-bottle-motion': actors.has(id) ? action?.kind : undefined,
            'aria-label': `${target === 'next-step' ? '本轮插话' : '下一轮'}漂流瓶 ${index + 1} · ${letterStatus[status]} · ${text.slice(0, 40)}`,
            'aria-expanded': selectedId === id, 'aria-controls': selectedId === id ? detailId : undefined,
            onClick: () => selectLetter(id),
          }, createElement('span', { className: 'whale-express-bottle', 'aria-hidden': 'true' })))));
    }

    const reactions = {
      idle: '你好！', waiting: '陪你等', delivering: '护好信封', bubble: '啵！',
    };
    /** @typedef {keyof typeof reactions} Reaction */
    /** @typedef {{ kind: 'submit' | 'notice' | 'accept' | 'deliver', priority: true } | { kind: Reaction, priority: false }} OceanAction */

    /** @param {ReceiptView & { courierAction?: CourierAction['kind'], decoration: Decoration, canPickShell: boolean, onPickShell: () => void }} props */
    function Ocean({ receipt, running, delivery, courierAction, decoration, canPickShell, onPickShell }) {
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
        mode, requestId, deliverySeq, submitting, notice, courierAction,
        action: /** @type {OceanAction | undefined} */ (undefined),
      }));
      let action = activity.action;
      // Cancel local play on a delivery or error in the same render as the receipt.
      if (mode !== activity.mode || requestId !== activity.requestId || deliverySeq !== activity.deliverySeq
        || submitting !== activity.submitting || notice !== activity.notice || courierAction !== activity.courierAction) {
        if (courierAction !== undefined) action = undefined;
        else if (notice !== undefined && notice !== activity.notice) action = { kind: 'notice', priority: true };
        else if (deliverySeq !== undefined && deliverySeq !== activity.deliverySeq) action = { kind: 'deliver', priority: true };
        else if (submitting && !activity.submitting) action = { kind: 'submit', priority: true };
        else if (requestId !== undefined && requestId !== activity.requestId) action = { kind: 'accept', priority: true };
        else if (!action?.priority) action = undefined;
        setActivity({ mode, requestId, deliverySeq, submitting, notice, courierAction, action });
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

      const paused = submitting || courierAction !== undefined || action?.priority === true;
      /** @param {Reaction} kind */
      function play(kind) {
        if (paused || action?.kind === kind) return;
        setActivity(current => ({ ...current, action: { kind, priority: false } }));
      }

      return createElement('div', {
        className: 'whale-express-ocean', 'data-whale-mode': mode, 'data-whale-reaction': action?.kind,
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

    /** @param {GrowthArchive} archive @param {boolean} backup */
    function downloadGrowthArchive(archive, backup) {
      const type = 'application/json';
      let file = new Blob([JSON.stringify(archive, null, 2) + '\n'], { type });
      if (file.size > growthArchiveMaxBytes) file = new Blob([JSON.stringify(archive)], { type });
      requireArchive(file.size <= growthArchiveMaxBytes, '当前存档超过 32 MB，无法生成可导入的文件。');
      const link = document.createElement('a');
      const url = URL.createObjectURL(file);
      const stamp = archive.savedAt.slice(0, 19).replaceAll(':', '-');
      link.href = url;
      link.download = 'whale-express-' + (backup ? 'backup-' : '') + stamp + '.json';
      document.body.append(link);
      try {
        link.click();
      } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      }
    }

    /** @param {{ archive: GrowthArchive }} props */
    function GrowthArchivePreview({ archive }) {
      const { points, deliveries, shells, firstFollowUp } = archive.growth;
      const { equipped, unlocked } = archive.decorations;
      return createElement('div', { className: 'whale-express-archive-preview', role: 'group', 'aria-label': '待导入的成长存档' },
        createElement('strong', null, '待导入的成长存档'),
        createElement('p', null, '格式版本 ' + archive.version + ' · 保存时间 ' + new Date(archive.savedAt).toLocaleString('zh-CN')),
        createElement('p', null, '成长值 ' + points + ' · 已送达 ' + deliveries + ' 封 · 贝壳 ' + shells + ' 枚'),
        createElement('p', null, '已达成成就　' + (
          firstFollowUp ? '第一封信、本轮续信' : deliveries > 0 ? '第一封信' : '暂无')),
        createElement('p', null, '当前装饰　' + decorationNames[equipped]),
        createElement('p', null, '已解锁装饰　' + (unlocked.map(decoration => decorationNames[decoration]).join('、') || '暂无')),
        createElement('strong', null, '物种发现'),
        archive.species.length === 0 ? createElement('p', null, '暂无发现')
          : createElement('ul', null, ...archive.species.map(({ id, firstSeen, count }) => createElement('li', { key: id },
            speciesCatalog[id].name + ' · 首次发现 ' + firstSeen + ' · ' + count + ' 次'))),
        createElement('p', null, '确认后将覆盖本机成长和图鉴。本机保留最近一次覆盖前的备份。'));
    }

    /** @param {{ growth: ReturnType<typeof createGrowthStore>, ready: boolean, hasBackup: boolean }} props */
    function GrowthArchiveControls({ growth, ready, hasBackup }) {
      const input = useRef(/** @type {HTMLInputElement | null} */ (null));
      const occupied = useRef(false);
      const [busy, setBusy] = useState(() => false);
      const [archive, setArchive] = useState(() => /** @type {GrowthArchive | null} */ (null));
      const [notice, setNotice] = useState(() => '');

      /** @param {() => Promise<void>} action @param {string} failure @param {string} [failureSuffix] */
      async function run(action, failure, failureSuffix = '') {
        if (occupied.current) return;
        occupied.current = true;
        setBusy(true);
        setNotice('');
        try {
          await action();
        } catch (error) {
          setNotice((error instanceof GrowthArchiveError ? error.message : failure) + failureSuffix);
        } finally {
          occupied.current = false;
          setBusy(false);
        }
      }

      /** @param {boolean} backup */
      function save(backup) {
        void run(async () => {
          const saved = await (backup ? growth.readArchiveBackup() : growth.readArchive());
          requireArchive(saved !== undefined, '本机还没有覆盖前备份。');
          downloadGrowthArchive(saved, backup);
          setNotice(backup ? '已开始下载覆盖前备份。' : '已开始下载成长存档。');
        }, '无法导出存档，请检查站点存储权限后重试。');
      }

      /** @param {{ currentTarget: HTMLInputElement }} event */
      function selectFile(event) {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file === undefined) return;
        void run(async () => {
          setArchive(null);
          requireArchive(file.size <= growthArchiveMaxBytes, '存档文件超过 32 MB。');
          setArchive(parseGrowthArchive(await file.text()));
          setNotice('存档已通过校验，等待确认。');
        }, '无法读取文件。', '现有进度已保留。');
      }

      function cancel() {
        setArchive(null);
        setNotice('已取消覆盖，现有进度已保留。');
      }

      function confirm() {
        if (archive === null) return;
        void run(async () => {
          await growth.replaceArchive(archive);
          setArchive(null);
          setNotice('成长存档已导入。可下载覆盖前备份。');
        }, '无法保存导入结果，请检查站点存储后重试。', '现有进度已保留。');
      }

      return createElement('div', { className: 'whale-express-archive' },
        !canFingerprintRewards ? createElement('p', null, archiveSecureContextMessage) : null,
        createElement('strong', null, '本地成长存档'),
        createElement('div', { className: 'whale-express-archive-actions' },
          createElement('button', { type: 'button', disabled: !canFingerprintRewards || !ready || busy, onClick: () => save(false) }, '导出成长存档'),
          createElement('button', { type: 'button', disabled: !canFingerprintRewards || !ready || busy, onClick: () => input.current?.click() }, '导入成长存档'),
          hasBackup ? createElement('button', { type: 'button', disabled: !canFingerprintRewards || busy, onClick: () => save(true) }, '下载覆盖前备份') : null,
          createElement('input', { ref: input, type: 'file', accept: '.json,application/json', hidden: true, onChange: selectFile })),
        archive === null ? null : createElement('div', null,
          createElement(GrowthArchivePreview, { archive }),
          createElement('div', { className: 'whale-express-archive-actions' },
            createElement('button', { type: 'button', disabled: busy, onClick: cancel }, '取消覆盖'),
            createElement('button', { type: 'button', disabled: !ready || busy, onClick: confirm }, '确认覆盖'))),
        createElement('p', { role: 'status', 'aria-atomic': 'true' }, busy ? '正在处理成长存档…' : notice || null));
    }

    /** @param {{ snapshot: GrowthSnapshot, growth: ReturnType<typeof createGrowthStore> }} props */
    function Wardrobe({ snapshot: { status, progress, hasBackup }, growth }) {
      const panelId = useId();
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
          selected ? '当前使用' : unlocked ? '已解锁' : `${unlockAt} 成长值解锁`);
      }

      return createElement('div', { 'data-whale-growth': status },
        createElement('button', {
          type: 'button', className: 'whale-express-growth-button', 'aria-haspopup': 'dialog',
          popoverTarget: panelId,
        }, '成长与换装'),
        createElement('span', { role: 'status', 'aria-atomic': 'true', 'data-whale-points': ready ? points : undefined },
          ready ? `成长值 ${points}` : null),
        createElement('section', {
          id: panelId, popover: 'auto', className: 'whale-express-wardrobe', role: 'dialog', 'aria-label': '成长与换装',
        },
          createElement('header', null, createElement('strong', null, '成长与换装'),
            createElement('button', { type: 'button', popoverTarget: panelId, popoverTargetAction: 'hide' }, '关闭成长与换装')),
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
            : createElement('p', { role: 'status' }, status === 'loading' ? '正在读取成长存档…' : '暂时无法保存成长，请检查站点存储权限。'),
          createElement(GrowthArchiveControls, { growth, ready, hasBackup })));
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

    /** @param {{ receipts?: ReturnType<typeof observeReceipts>, letters?: ReturnType<typeof observeLetters>, growth: ReturnType<typeof createGrowthStore>, sceneId?: number, sessionId?: string, events?: Events }} props */
    function ReceiptDock({ receipts, letters, growth, sceneId, sessionId, events }) {
      const source = receipts ?? unavailable;
      const view = useSyncExternalStore(source.subscribe, source.getSnapshot);
      const { receipt } = view;
      const snapshot = useSyncExternalStore(growth.subscribe, growth.getSnapshot);
      const letterSource = letters ?? unavailableMailbox;
      const mailbox = useSyncExternalStore(letterSource.subscribe, letterSource.getSnapshot);
      const statusRef = useRef(/** @type {HTMLDivElement | null} */ (null));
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
          key: sceneId, letters: mailbox?.letters ?? [], action: mailbox?.action, view,
          decoration: snapshot.progress.equipped, canPickShell: snapshot.status === 'ready' && snapshot.progress.shellAvailable,
          onPickShell: () => { void growth.pickShell(); }, selectedId: selected?.id, detailId,
          selectLetter: id => setSelection(id === selected?.id ? null : { source: letterSource, id }),
        }),
        createElement('div', null,
          createElement('div', { ref: statusRef, tabIndex: -1, role: 'status', 'aria-atomic': 'true' }, label),
          waitingSince === undefined ? null : createElement(WaitingDuration, { key: waitingSince, since: waitingSince }),
          receipts === undefined ? null : createElement(Wardrobe, { snapshot, growth }),
        )),
      receipt?.stage === 'accepted' ? createElement(TimingDetails, { timing: receipt.timing }) : null,
      showLetters ? createElement(LetterList, { ...mailbox, selected, closeLetter, detailId }) : null,
      view.running ? createElement(OceanScene, { key: sceneId, statusRef }) : null,
      sessionId !== undefined && events !== undefined ? createElement(FishGuide, { sessionId, events, active: view.running, growth }) : null);
    }

    /** @param {import('./dsh-contract').ClientContext} ctx */
    function apply(ctx) {
      /** @type {Map<import('./dsh-contract').SessionBinding, { receipts: ReturnType<typeof observeReceipts>, letters: ReturnType<typeof observeLetters>, stop: () => void, sceneId: number, growth: ReturnType<typeof createGrowthStore> }>} */
      const byBinding = new Map();
      /** @type {Map<string, ReturnType<typeof createLetterHistory>>} */
      const inactiveLetterHistories = new Map();
      const growth = createGrowthStore();
      let nextId = 0;

      ctx.effect(() => {
        const style = document.createElement('style');
        style.textContent = dockStyles + oceanStyles;
        document.head.append(style);
        return () => {
          style.remove();
          for (const observer of byBinding.values()) observer.stop();
          inactiveLetterHistories.clear();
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
          const events = binding.eventSource;
          if (current !== undefined) return current;

          const input = ctx.conversation.input.for(binding.ctx).state;
          const receipts = observeReceipts(binding.session, input, ctx, sessionId);
          const history = inactiveLetterHistories.get(sessionId) ?? createLetterHistory();
          inactiveLetterHistories.delete(sessionId);
          const letters = observeLetters(binding, ctx, sessionId, history);
          const unsubscribeGrowth = observeGrowth(binding.eventSource, growth);
          const stop = binding.ctx.effect(() => () => {
            unsubscribeGrowth();
            receipts.dispose();
            letters.dispose();
            byBinding.delete(binding);
            inactiveLetterHistories.set(sessionId, history);
            if (inactiveLetterHistories.size > maxInactiveLetterHistories) {
              const oldest = inactiveLetterHistories.keys().next();
              if (!oldest.done) inactiveLetterHistories.delete(oldest.value);
            }
          });
          const observers = { receipts, letters, stop, growth, sceneId: nextId++, sessionId, events };
          byBinding.set(binding, observers);
          return observers;
        },
      }, ReceiptDock));
    }

    return { inject: ['slots', 'sessions', 'conversation', 'connection', 'remote', 'remote.session'], apply };
  },
});
