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
    /** @typedef {{ requestId: string, turn: number, step: number, seq: number }} Delivery */
    /** @typedef {{ receipt: Receipt, running: boolean, delivery?: Delivery }} ReceiptView */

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
    const dailyDeliveryRewardLimit = 2;
    /** @typedef {keyof typeof decorationPoints} Decoration */
    /** @typedef {{ id: string, time: number, followUp: boolean }} GrowthDelivery */
    /** @typedef {{ points: number, deliveries: number, shells: number, firstFollowUp: boolean, equipped: Decoration }} SavedGrowth */
    /** @typedef {{ deliveries: number, shellPicked: boolean }} GrowthDay */
    /** @typedef {SavedGrowth & { shellAvailable: boolean }} GrowthProgress */
    /** @typedef {{ status: 'loading' | 'ready' | 'error', progress: GrowthProgress, hasBackup: boolean }} GrowthSnapshot */
    /** @typedef {{ kind: 'shell' } | { kind: 'equip', decoration: Decoration }} GrowthChange */

    /** @type {SavedGrowth} */
    const emptyGrowth = { points: 0, deliveries: 0, shells: 0, firstFollowUp: false, equipped: 'none' };

    /** @param {{ deliveries?: number, shells?: number, firstDelivery?: boolean, firstFollowUp?: boolean }} rewards */
    function growthRewardPoints({ deliveries = 0, shells = 0, firstDelivery = false, firstFollowUp = false }) {
      return deliveries + shells + Number(firstDelivery) + Number(firstFollowUp);
    }

    const growthArchiveFormat = 'whale-express-growth';
    const growthArchiveVersion = 1;
    const growthArchiveMaxBytes = 32 * 1024 * 1024;
    const growthArchiveMimeType = 'application/json';
    const canFingerprintRewards = globalThis.crypto?.subtle !== undefined;
    const archiveSecureContextMessage = '请使用本机地址或 HTTPS 打开 DSH 后使用成长存档。';
    const speciesCatalog = {
      shoal: {
        name: '海蓝鱼', rarity: '常见', viewBox: '-25 -11 46 22', art: () => fishArt('guide', 0),
        fact: '鱼的侧线能感知水流变化。邻居一转弯，身边的鱼就能察觉，整群鱼也能很快跟着转向。',
        reaction: ['none', 'translate(12%, -9%) rotate(-15deg)', 'translate(-5%, 4%) rotate(8deg)', 'none'], duration: 850,
      },
      clownfish: {
        name: '小丑鱼', rarity: '常见', viewBox: '-22 -13 44 26', art: clownfishArt,
        fact: '小丑鱼常躲在海葵的触手之间。海葵提供庇护，小丑鱼也会赶走闯入的鱼。',
        reaction: ['none', 'translate(-20%, 3%) scale(0.87)', 'translate(19%, -5%) scale(1.13)', 'none'], duration: 760,
      },
      seahorse: {
        name: '海马', rarity: '少见', viewBox: '-20 -14 40 30', art: seahorseArt,
        fact: '海马靠背鳍拍动向前游。雄海马会把受精卵留在育儿袋里，直到小海马可以自己游出。',
        reaction: ['none', 'translateY(-14%) rotate(17deg)', 'translateY(-7%) rotate(-12deg)', 'none'], duration: 1100,
      },
      cuttlefish: {
        name: '乌贼', rarity: '稀有', viewBox: '-23 -12 46 24', art: cuttlefishArt,
        fact: '乌贼摆动身体两侧的长鳍来慢游。它能改变皮肤的颜色和花纹，融入周围的环境。',
        reaction: ['none', 'scale(0.82, 1.22)', 'translate(-20%, 0) scale(1.2, 0.83)', 'none'], duration: 920,
      },
      'green-turtle': {
        name: '绿海龟', rarity: '少见', viewBox: '-25 -15 50 30', art: turtleArt,
        fact: '绿海龟用宽长的前鳍划水，后鳍帮助控制方向。它们需要浮出水面呼吸。',
        feedback: '绿海龟划动前鳍，抬头回应。',
        reaction: ['none', 'translate(8%, -7%) rotate(-12deg)', 'none'], duration: 1250,
      },
      'moon-jelly': {
        name: '海月水母', rarity: '少见', viewBox: '-20 -18 40 36', art: jellyArt,
        fact: '海月水母收缩伞盖时会向后排水，推动身体前进。透过半透明的伞盖，常能看到四个环形结构。',
        feedback: '海月水母收起伞盖，向上弹了一下。',
        reaction: ['none', 'translateY(-8%) scale(0.72, 1.12)', 'translateY(-17%) scale(1.08, 0.92)', 'none'], duration: 950,
      },
      'reef-octopus': {
        name: '礁章鱼', rarity: '少见', viewBox: '-24 -16 48 32', art: octopusArt,
        fact: '章鱼可以从漏斗喷出水来快速移动。在礁石上，它也会用腕足和吸盘攀爬。',
        feedback: '礁章鱼交替伸出腕足，向前爬了两步。',
        reaction: ['none', 'translateX(8%) rotate(4deg)', 'translateX(8%)', 'translateX(15%) rotate(-4deg)', 'none'], duration: 1450,
      },
      'leafy-seadragon': {
        name: '叶海龙', rarity: '稀有', viewBox: '0 0 100 64', art: () => createElement('g', null, ...seadragonArt()),
        fact: '叶海龙身上的叶状附肢帮它混入海藻。它靠近乎透明的小鳍推进，身上的“叶子”主要用来伪装。', motion: [{ transform: 'none', filter: 'none' }, { transform: 'translate(-7%, 2%) rotate(-24deg)', offset: 0.42 },
          { transform: 'translate(3%, -2%) rotate(12deg)' }, { transform: 'none', filter: 'none' }],
        duration: 1050,
      },
      'spotted-eagle-ray': {
        name: '斑点鹰鳐', rarity: '稀有', viewBox: '0 0 100 64', art: () => createElement('g', null, ...eagleRayArt()),
        fact: '斑点鹰鳐用宽大的胸鳍划水，看起来像在海里飞。它会用扁平的牙齿压碎贝类等带硬壳的猎物。', motion: [{ transform: 'none', filter: 'none' }, { transform: 'translate(-12%, 4%) rotate(15deg) scaleY(0.65)', offset: 0.26 },
          { transform: 'translate(14%, -8%) rotate(-15deg) scaleY(1.12)' }, { transform: 'none', filter: 'none' }],
        duration: 1150,
      },
      'firefly-squid': {
        name: '萤火鱿', rarity: '极稀有', viewBox: '0 0 100 64', art: () => createElement('g', null, ...fireflySquidArt()),
        fact: '萤火鱿的眼睛周围、腕端和身体表面都有发光器。两条腕尖上的发光器能闪出特别明亮的蓝光。', motion: [{ transform: 'none', filter: 'none' }, { filter: 'brightness(1.65) drop-shadow(0 0 6px #64dfff)', offset: 0.32 },
          { filter: 'brightness(1.25)', transform: 'translate(12%, -2%) scale(1.08, 0.85)' }, { transform: 'none', filter: 'none' }],
        duration: 850,
      },
    };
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
      return [...tokens].sort();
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
      let reachedDeliveryRewardLimit = false;
      for (const day of rewards.days) {
        const { date, deliveries: awarded, shellPicked } = archiveFields(day, ['date', 'deliveries', 'shellPicked'], growthMessage);
        requireArchive(archiveDate(date) && !days.has(date) && archiveCount(awarded)
          && awarded <= dailyDeliveryRewardLimit && typeof shellPicked === 'boolean'
          && (awarded > 0 || shellPicked), growthMessage);
        days.set(date, { date, deliveries: awarded, shellPicked });
        awardedDeliveries += awarded;
        awardedShells += Number(shellPicked);
        reachedDeliveryRewardLimit ||= awarded === dailyDeliveryRewardLimit;
      }
      const deliveryTokens = archiveTokens(rewards.deliveries);
      const encounters = archiveTokens(rewards.encounters);
      const firstDelivery = deliveries > 0;
      requireArchive(deliveryTokens.length === deliveries && awardedDeliveries <= deliveries && awardedShells === shells
        && (awardedDeliveries === deliveries || reachedDeliveryRewardLimit)
        && points === growthRewardPoints({ deliveries: awardedDeliveries, shells, firstDelivery, firstFollowUp }), growthMessage);
      requireArchive(species.reduce((count, sighting) => count + sighting.count, 0) === encounters.length, speciesMessage);

      return {
        format: growthArchiveFormat, version: growthArchiveVersion, savedAt,
        growth: { points, deliveries, shells, firstFollowUp },
        decorations: { equipped, unlocked: expectedUnlocked },
        species: species.sort((a, b) => a.id.localeCompare(b.id)),
        rewards: {
          days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)),
          deliveries: deliveryTokens,
          encounters,
        },
      };
    }

    /** @param {GrowthArchive} archive */
    function growthArchiveContent({ growth, decorations, species, rewards }) {
      return JSON.stringify({ growth, decorations, species, rewards });
    }

    /** @param {GrowthArchive} archive */
    function compactGrowthArchive(archive) {
      return new Blob([JSON.stringify(archive)], { type: growthArchiveMimeType });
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
        const awardedDelivery = day.deliveries < dailyDeliveryRewardLimit;
        if (awardedDelivery) {
          day.deliveries += 1;
          progress.put(day, date);
        }
        state.points += growthRewardPoints({
          deliveries: Number(awardedDelivery),
          firstDelivery: state.deliveries === 0,
          firstFollowUp: followUp && !state.firstFollowUp,
        });
        state.deliveries += 1;
        state.firstFollowUp ||= followUp;
      }

      if (change?.kind === 'shell' && !todayState.shellPicked) {
        todayState.shellPicked = true;
        progress.put(todayState, today);
        state.shells += 1;
        state.points += growthRewardPoints({ shells: 1 });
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
      // Check inside the write transaction so another window's import cannot replace its own backup.
      if (growthArchiveContent(backup) === growthArchiveContent(incoming)) return false;
      requireArchive(compactGrowthArchive(backup).size <= growthArchiveMaxBytes,
        '覆盖前备份超过 32 MB，无法生成可导入的备份。');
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
      return true;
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
        /** @param {string | null} encounter @param {SpeciesId} species */
        async recordSighting(encounter, species) {
          const { record, changed } = await loadAndRecordSighting(encounter, species);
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
          const replaced = await archiveTransaction(growthArchiveStores, 'readwrite', tx => replaceGrowthArchive(tx, incoming));
          if (!disposed) {
            if (replaced) {
              notifySpecies();
              channel?.postMessage('archive');
            }
            await schedule();
          }
          return replaced;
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
          if (type === 'assistant/live-chunk' && !task.settledBody && data.chunk !== undefined && visibleChunk(data.chunk) === 'text') {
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

    /** @param {{ id: string, oceanRef: { current: HTMLDivElement | null }, toggleRef: { current: HTMLButtonElement | null }, celebrating: boolean, height: number, heightLimit: number, resize: (height: number) => void, content: unknown }} props */
    function OceanPanel({ id, oceanRef, toggleRef, celebrating, height, heightLimit, resize, content }) {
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
        id, ref: oceanRef, 'data-whale-ocean-panel': '',
        style: {
          position: 'relative', height: visibleHeight, overflow: 'hidden', borderRadius: '0.5rem',
          color: '#e6f7fb', background: 'linear-gradient(#317d92, #164a68 65%, #123953)',
        },
      }, celebrating ? createElement('style', null,
        '@keyframes whale-express-celebrate { 50% { transform: translateY(-0.3em) rotate(-8deg); } }'
        + '@media (prefers-reduced-motion: no-preference) { [data-whale-celebration] { animation: whale-express-celebrate 650ms ease-in-out 2; } }') : null,
      content,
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

    const noOcean = { subscribe: () => () => {}, getSnapshot: () => initialOcean };

    const unavailable = {
      subscribe: () => () => {},
      getSnapshot: () => unavailableView,
    };
    const unavailableView = { receipt: null, running: false };
    const unavailableMailbox = { subscribe: () => () => {}, getSnapshot: () => null };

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
      [data-whale-species="clownfish"] {
        --creature-body: light-dark(#ea8b50, #dc5473);
        --creature-edge: light-dark(#743e36, #ff9a71);
        --creature-mark: light-dark(#fff4dc, #ffd5bc);
      }
      [data-whale-species="seahorse"] {
        --creature-body: light-dark(#e8bd71, #379198);
        --creature-edge: light-dark(#855c3f, #76f0d9);
        --creature-mark: light-dark(#fff0ab, #abffde);
      }
      [data-whale-species="cuttlefish"] {
        --creature-body: light-dark(#af809c, #6865ae);
        --creature-edge: light-dark(#694762, #c4a8ff);
        --creature-mark: light-dark(#fbe4ca, #e4ccff);
      }
      .whale-creature-hatch { stroke: light-dark(var(--creature-edge), transparent); opacity: 0.65; }
      .whale-species-art { fill: var(--whale-species-fill); stroke: var(--whale-species-edge); stroke-width: 0.6; }
      .whale-species-art[data-whale-art="green-turtle"] {
        --whale-species-fill: light-dark(#609a79, #439a9c);
        --whale-species-edge: light-dark(#31584e, #94fff2);
        --whale-species-detail: light-dark(#d0c68d, #57cad6);
      }
      .whale-species-art[data-whale-art="moon-jelly"] {
        --whale-species-fill: light-dark(#c9abdb, #715bbd);
        --whale-species-edge: light-dark(#685784, #f1baff);
        --whale-species-detail: light-dark(#f1dade, #b8b4ff);
      }
      .whale-species-art[data-whale-art="reef-octopus"] {
        --whale-species-fill: light-dark(#dc9479, #ad527c);
        --whale-species-edge: light-dark(#853e46, #ffacd7);
        --whale-species-detail: light-dark(#fff1bb, #ffcfab);
      }

      .whale-encounter { position: absolute; z-index: 2; inset: auto auto 7% 5%; max-width: 82%; color-scheme: light dark; }
      .whale-encounter button { background: transparent; border: 0; padding: 0; cursor: pointer; }
      .whale-encounter svg { display: block; width: 50px; height: 29px; }
      .whale-encounter span:not(:empty) { background: Canvas; color: CanvasText; border-radius: 0.3rem; padding: 0 0.3rem; }
      .whale-guide article { border-top: 1px solid color-mix(in srgb, CanvasText 17%, transparent); padding-block: 0.45rem; }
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
        .whale-encounter [data-whale-species] { animation: whale-swim 3s ease-in-out infinite; }
        .whale-guide[open] [data-whale-species]:not([data-whale-species=shoal]) { animation: whale-swim 4s ease-in-out infinite; }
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

    function clownfishArt() {
      return createElement('g', { className: 'whale-creature-swim', stroke: 'var(--creature-edge)', strokeWidth: 0.65, strokeLinejoin: 'round' },
        createElement('path', { className: 'whale-creature-fin', fill: 'var(--creature-body)', d: 'M-9 0Q-14-5-18-5L-16 0l-2 5q4 0 9-5Z' }),
        createElement('path', { fill: 'var(--creature-edge)', d: 'M-7-5Q-5-10 2-9l4 4ZM-5 4q4 6 10 3L6 4Z' }),
        createElement('path', { fill: 'var(--creature-body)', d: 'M-12 0C-9-5-2-8 6-6q7 2 9 6-4 6-12 6C-4 6-9 4-12 0Z' }),
        createElement('path', { fill: 'var(--creature-mark)', d: 'M-9-3l2-1q1 4 0 7l-2-1q1-3 0-5ZM-3-6h3q-0.5 3 1.7 5.5Q0 2 0.6 6l-3-0.3q-0.5-3 1-5.2Q-3.3-2-3-6ZM5-6l2 0.5Q6-1 8 4.7l-2.7 0.9q-1.8-5-0.3-11.6Z' }),
        createElement('path', { className: 'whale-creature-fin', fill: 'var(--creature-body)', d: 'M4 1Q3 4-1 4Q-1 2 1 0.5Z' }),
        createElement('path', { className: 'whale-creature-hatch', fill: 'none', d: 'M-14-2l-1-1m1 5-1 1m5-2 1 0.7M10 2l2-0.4' }),
        createElement('path', { className: 'whale-creature-glow', stroke: 'none', d: 'M7.9-4.4q2.6 0.7 3.8 2.1l-2.6-0.7Z' }),
        createElement('circle', { cx: 10, cy: -0.8, r: 1, fill: '#20243b', stroke: 'none' }));
    }

    function seahorseArt() {
      return createElement('g', { className: 'whale-creature-swim', stroke: 'var(--creature-edge)', strokeWidth: 0.65, strokeLinejoin: 'round' },
        createElement('path', { className: 'whale-creature-fin', fill: 'var(--creature-mark)', d: 'M-3-2q-9-3-8 1 0 3 7 5Z' }),
        createElement('path', { fill: 'var(--creature-body)', d: 'M-5-6l-1-3 2 0.7 1-2.6 2 1.7Q3-11 5-7l5 1-0.5 2.6-4.7 0.2Q2-1 5 1.5 9 7 1 9q-5 1-4 3 1 1.6 3 0.3-1.3 2.6-4 1.1-3.7-2.6 3-6.2 3-2.3 0.6-3.7Q-5 2-5.4-2q-0.2-2 0.4-4Z' }),
        createElement('path', { fill: 'none', stroke: 'var(--creature-mark)', d: 'M-2-3q2 0 4-1M-2.4-0.4Q0 0.6 3 0m-3.4 2.6 5.1-0.4M0.8 5l3.7-0.1M-2.1 8.7l1.6 0.7' }),
        createElement('path', { className: 'whale-creature-hatch', fill: 'none', d: 'M-7-2l2 2M-8-0.7l2 1.9m2-6 1 0.4M1 6.7l1-0.4' }),
        createElement('path', { className: 'whale-creature-glow', stroke: 'none', d: 'M-5-6l-1-3 2 0.7 1-2.6 2 1.7-1.5 0.5Zm2.8 4.9 1.3 0.5-0.6 1.3-1.3-0.5Z' }),
        createElement('circle', { cx: 2.8, cy: -6.1, r: 1, fill: '#20243b', stroke: 'none' }));
    }

    function cuttlefishArt() {
      return createElement('g', { className: 'whale-creature-swim', stroke: 'var(--creature-edge)', strokeWidth: 0.65, strokeLinejoin: 'round' },
        createElement('path', { className: 'whale-creature-fin', fill: 'var(--creature-mark)', d: 'M-16 0q0-3 3-4 1-2 4-2 2-2 5-0.5 3-1 5 1 3-0.2 5 2.5v6q-2 2-5 2-2 1.5-5 0.7-3 1.3-5-0.6-3 0-4.2-1.7-2.8-0.7-2.8-3.4Z' }),
        createElement('path', { fill: 'var(--creature-body)', d: 'M-14 0q1-5 10-5 7 0 10 2 4-2 6 1 3 0 5-1-0.7 2-4 2 2 0.3 5 0-0.5 2-5 1.7 2 1.4 4 1.1-1.5 2-5 0.6-2 2.7-6 0.6Q2 5-4 5q-9 0-10-5Z' }),
        createElement('path', { fill: 'none', stroke: 'var(--creature-mark)', strokeWidth: 0.85, d: 'M-10-3q1.5 3.5 0 6m3-6.6q2 2.8 1 6.9m3-6.4q2 3.3 1 6.2m2.5-5.3q1.4 2 1.2 4' }),
        createElement('path', { className: 'whale-creature-hatch', fill: 'none', d: 'M-12 0l0.5 0.7m5 1 0.5 1m3-3.5 0.5 0.8M4-2l1 0.5' }),
        createElement('path', { className: 'whale-creature-glow', stroke: 'none', d: 'M-12-1l1.5-1 1 0.8-1.7 1.1ZM-6 0l1.5-1.3 1.2 0.8-1.5 1.5ZM0 1l1.5-1 1.3 0.7-1.5 1.3Z' }),
        createElement('path', { fill: '#20243b', stroke: 'none', d: 'M7-0.8l1.4 0.6 1.6-0.7-0.7 1.9-1.5 0.2Z' }));
    }

    const speciesDetail = 'var(--whale-species-detail)';
    const speciesOutline = { fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' };
    /** @param {number} cx @param {number} cy */
    const speciesEye = (cx, cy) => createElement('circle', { cx, cy, r: 0.85, fill: '#14283f', stroke: 'none' });

    function turtleArt() {
      return createElement('g', { className: 'whale-species-art', 'data-whale-art': 'green-turtle' },
          createElement('path', { d: 'M-9 1Q-17 -5 -18 -2Q-17 1 -13 2L-19 6Q-15 7 -10 4Z' }),
          createElement('path', { d: 'M8 -2Q12 -8 16 -6Q22 -6 20 -2Q18 1 11 2Z' }),
          createElement('path', { d: 'M-15 0Q-12 -10 0 -10Q10 -9 12 -1Q10 5 -2 5Q-13 5 -15 0Z', fill: speciesDetail }),
          createElement('path', { ...speciesOutline, d: 'M-12 -3L-7 -2L-2 -6L4 -5L8 -1L5 3 M-7 -2L-5 3 M4 -5L6 -8 M-2 -6L-4 -9 M-5 3L1 1L5 3 M1 1L2 -5' }),
          createElement('path', { className: 'whale-flipper', d: 'M7 1Q5 1 2 6Q-1 11 -4 10Q-4 14 2 12Q9 9 11 4Q11 1 7 1Z' }),
          createElement('circle', { className: 'whale-lights', cx: 16, cy: -4, r: 0.8 }), speciesEye(17, -4));
    }

    function jellyArt() {
      return createElement('g', { className: 'whale-species-art', 'data-whale-art': 'moon-jelly' },
          createElement('path', { ...speciesOutline, d: 'M-8 0Q-12 5 -8 8T-8 15 M-3 2Q1 6 -3 9T-2 16 M3 2Q-1 6 4 9T3 15 M8 0Q11 5 7 7T8 13' }),
          createElement('path', { d: 'M-13 -2Q-12 -13 0 -14Q12 -13 13 -2Q7 4 0 2Q-8 4 -13 -2Z', opacity: 0.92 }),
          createElement('path', { ...speciesOutline, d: 'M-10 -5Q0 -1 10 -5 M-8 -8Q-4 -12 1 -11', stroke: speciesDetail, strokeWidth: 1 }),
          createElement('path', { ...speciesOutline, d: 'M-5 -3a1.5 1.5 0 1 0 0.1 -0.1 M1 -3a1.5 1.5 0 1 0 0.1 -0.1 M-3 -7a1.1 1.1 0 1 0 0.1 -0.1 M2 -7a1.1 1.1 0 1 0 0.1 -0.1', stroke: speciesDetail }),
          createElement('path', { className: 'whale-lights', d: 'M-12 -2Q0 1 12 -2Q7 2 0 2Q-8 3 -12 -2Z' }));
    }

    function octopusArt() {
      return createElement('g', { className: 'whale-species-art', 'data-whale-art': 'reef-octopus' },
          createElement('path', { ...speciesOutline, className: 'whale-octopus-arms', d: 'M4 0Q0 -1 -5 2T-18 1 M3 4Q-4 14 -12 10Q-16 6 -17 10 M9 4Q8 13 4 10 M11 2Q19 6 17 10', strokeWidth: 2.3 }),
          createElement('path', { ...speciesOutline, className: 'whale-octopus-arms', d: 'M1 3Q-7 8 -15 5Q-21 3 -21 7 M6 5Q3 13 -3 12 M10 3Q14 9 10 11 M12 0Q20 2 20 5', strokeWidth: 2.3 }),
          createElement('path', { d: 'M0 3Q-1 -2 4 -4Q1 -13 10 -13Q18 -14 19 -6Q19 -1 14 1Q13 6 7 6Q2 7 0 3Z' }),
          createElement('path', { ...speciesOutline, d: 'M8 -10Q13 -12 16 -8 M-15 5l1 0m5 5 1 0m5 1 1 0', stroke: speciesDetail, strokeWidth: 1 }),
          createElement('circle', { className: 'whale-lights', cx: 13, cy: -10, r: 1 }), speciesEye(13, -3), speciesEye(8, -2));
    }

    /** @param {string} d @param {string} fill @param {string} stroke */
    function visitorPath(d, fill, stroke) {
      return createElement('path', {
        d, fill, stroke, strokeWidth: 1.2, strokeLinecap: 'round', strokeLinejoin: 'round',
      });
    }

    function seadragonArt() {
      const edge = 'light-dark(#355b40, #8bf4bc)';
      const kelp = 'light-dark(#719557, #266c69)';
      return [
        visitorPath('M43 35Q25 26 23 15Q34 19 40 28Q31 15 37 7Q45 12 46 26Q49 11 61 9Q61 19 51 30Z', kelp, edge),
        visitorPath('M55 38Q66 24 77 25Q76 34 64 40Q75 35 81 43Q71 50 59 45Z', kelp, edge),
        visitorPath('M35 39Q22 40 15 49Q27 52 40 45M48 43Q43 53 51 60Q56 54 53 45', kelp, edge),
        visitorPath('M62 19Q57 13 52 16Q47 18 47 25Q49 30 43 33C32 38 32 48 43 50Q56 53 64 48Q73 44 85 51L87 47Q73 36 60 42Q51 46 46 42Q54 37 56 30L62 25L74 27L75 23Z',
          'light-dark(#d4b96b, #389584)', edge),
        visitorPath('M42 38Q40 43 46 46M52 30L55 28M63 45L66 43M28 43L35 41M34 21L42 30', 'none', 'light-dark(#5d7848a6, transparent)'),
        visitorPath('M50 24L51 22M45 35L48 32M44 44L46 46M58 47L61 46M71 44L73 44', 'none', 'light-dark(transparent, #ceff99)'),
        createElement('circle', { cx: 60, cy: 21, r: 1.75, fill: '#131f34' }),
      ];
    }

    function eagleRayArt() {
      const edge = 'light-dark(#36546e, #99bfff)';
      return [
        visitorPath('M46 38C37 45 46 48 35 53Q27 56 18 54', 'none', edge),
        visitorPath('M48 19Q40 19 26 13Q15 8 10 10Q14 28 36 37L44 45Q48 46 53 40Q79 35 91 12Q86 11 70 17L57 21Q56 16 52 15Z',
          'light-dark(#779cbb, #334a89)', edge),
        visitorPath('M48 20Q42 24 44 31L50 36Q55 30 56 20M20 17Q27 24 37 26M65 26Q77 23 83 17', 'none', 'light-dark(#486f8ca6, transparent)'),
        visitorPath('M16 13Q33 24 40 25M59 25Q73 20 86 14M43 35Q47 40 50 38', 'none', 'light-dark(transparent, #69edec)'),
        ...[[25, 20, 1.5], [31, 24, 1.1], [37, 22, 1.45], [38, 30, 1.55], [45, 26, 1.1],
          [48, 34, 1.2], [55, 29, 1.5], [61, 24, 1.25], [63, 30, 1.2], [69, 24, 1.6], [76, 21, 1.2]].map(
          ([cx, cy, r]) => createElement('circle', { key: cx, cx, cy, r, fill: 'light-dark(#fff1cc, #b9f5ff)' })),
        createElement('circle', { cx: 49, cy: 19, r: 1.2, fill: '#162536' }),
        createElement('circle', { cx: 55, cy: 20, r: 1.2, fill: '#162536' }),
      ];
    }

    function fireflySquidArt() {
      const edge = 'light-dark(#62486e, #b1a2ff)';
      const mantle = 'light-dark(#c996b7, #7b60bd)';
      return [
        visitorPath('M64 27Q73 16 84 13Q84 22 89 27Q83 38 69 38Z', mantle, edge),
        visitorPath('M45 24Q63 12 87 26Q72 37 52 39Q43 39 40 32Q39 28 45 24Z', mantle, edge),
        visitorPath('M44 25Q37 23 32 28Q29 33 32 38Q38 42 47 35Z', 'light-dark(#efd0d7, #7468ad)', edge),
        visitorPath('M34 28C20 23 19 16 12 19M33 32Q23 27 17 29M33 35Q22 34 17 39M33 38Q24 43 16 43M37 40C30 49 22 49 14 52',
          'none', edge),
        visitorPath('M46 28Q58 21 75 25M51 33Q62 30 70 30M54 37L59 35', 'none', 'light-dark(#925d8fa6, transparent)'),
        visitorPath('M46 36Q58 34 74 28M49 24Q55 21 63 22', 'none', 'light-dark(transparent, #c3f7ff)'),
        ...[[13, 19], [16, 51], [36, 36], [47, 34], [55, 33], [63, 31], [71, 29]].map(([cx, cy]) =>
          createElement('circle', { key: cx, cx, cy, r: cy > 34 ? 2 : 1.5, fill: 'light-dark(#835a9d, #88f4ff)' })),
        createElement('circle', { cx: 37, cy: 30, r: 2.15, fill: '#1d2246' }),
        createElement('circle', { cx: 37.5, cy: 29.5, r: 0.65, fill: '#fff1e0' }),
      ];
    }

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

    /** @param {string | null} encounter @param {SpeciesId} id */
    async function loadAndRecordSighting(encounter, id) {
      const token = encounter === null ? null : await rewardToken('encounter', id === 'shoal' ? encounter : JSON.stringify([id, encounter]));
      const db = await openGrowthDatabase();
      try {
        return await growthTransaction(db, ['species', 'encounters'], token ? 'readwrite' : 'readonly', async tx => {
          const species = tx.objectStore('species');
          const encounters = tx.objectStore('encounters');
          const record = /** @type {Sighting | undefined} */ (await readGrowthRequest(species.get(id)));
          if (token === null || await readGrowthRequest(encounters.getKey(token)) !== undefined) {
            return { record, changed: false };
          }
          const updated = {
            firstSeen: record?.firstSeen ?? growthDay(Date.now()),
            count: (record?.count ?? 0) + 1,
          };
          encounters.add(true, token);
          species.put(updated, id);
          return { record: updated, changed: true };
        });
      } finally {
        db.close();
      }
    }

    /** @type {SpeciesId[]} */
    const speciesIds = /** @type {SpeciesId[]} */ (Object.keys(speciesCatalog));

    /** @param {SpeciesId} id @param {boolean} decorative */
    function guideArt(id, decorative) {
      const entry = speciesCatalog[id];
      return createElement('svg', {
        viewBox: entry.viewBox, 'data-whale-species': id, focusable: 'false',
        role: decorative ? undefined : 'img', 'aria-label': decorative ? undefined : entry.name,
        'aria-hidden': decorative || undefined,
      }, entry.art());
    }

    /** @param {Element | null | undefined} art @param {SpeciesId} id */
    function playCreature(art, id) {
      if (!art || document.hidden) return;
      const entry = speciesCatalog[id];
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const frames = 'reaction' in entry && entry.reaction ? entry.reaction.map(transform => ({ transform })) : ('motion' in entry ? entry.motion : []);
      art.getAnimations().forEach(animation => animation.cancel());
      art.animate(reduced ? [{ opacity: 0.55 }, { opacity: 1 }] : frames,
        { duration: reduced ? 250 : entry.duration, easing: 'ease-in-out' });
    }

    /** @param {string} encounter */
    function encounterPlan(encounter) {
      // Keep the same draw when the native DSH turn is restored or another tab opens it.
      let roll = 2166136261;
      for (const char of encounter) roll = Math.imul(roll ^ char.charCodeAt(0), 16777619);
      const draw = (roll >>> 0) % 19;
      const slot = draw < 12 ? Math.floor(draw / 2) : draw < 15 ? draw - 6 : -1;
      return slot < 0 ? null : { id: speciesIds[slot + 1], wait: 5000 + ((roll >>> 16) % 3000) };
    }

    /** @param {{ sessionId: string, events: Events, active: boolean, growth: ReturnType<typeof createGrowthStore> }} props */
    function SpeciesEncounter({ sessionId, events, active, growth }) {
      const turn = useSyncExternalStore(listener => events.subscribe(listener), () => active ? currentEncounter(events) : null);
      const key = turn === null ? null : JSON.stringify([sessionId, turn]);
      const plan = useMemo(() => key === null ? null : encounterPlan(key), [key]);
      const [ready, setReady] = useState(() => /** @type {string | null} */ (null));
      const [message, setMessage] = useState(() => '');
      const button = useRef(/** @type {HTMLButtonElement | null} */ (null));
      useEffect(() => {
        if (key === null || plan === null) return;
        const timer = window.setTimeout(() => setReady(key), plan.wait);
        return () => window.clearTimeout(timer);
      }, [key, plan]);
      if (key === null || !plan || key !== ready) return null;
      const { id } = plan;
      const { name } = speciesCatalog[id];
      return createElement('div', { className: 'whale-encounter' },
        createElement('button', {
          ref: button, type: 'button', 'aria-label': '遇见' + name,
          onClick: () => {
            playCreature(button.current?.querySelector('svg'), id);
            void growth.recordSighting(key, id).then(
              () => setMessage(name + '已记入图鉴'),
              () => setMessage('图鉴暂时无法保存。'),
            );
          },
        }, guideArt(id, true)), createElement('span', { role: 'status' }, message));
    }

    /** @param {{ sessionId: string, events: Events, active: boolean, growth: ReturnType<typeof createGrowthStore> }} props */
    function FishGuide({ sessionId, events, active, growth }) {
      const dialog = useRef(/** @type {HTMLDialogElement | null} */ (null));
      const [records, setRecords] = useState(() => /** @type {Map<SpeciesId, Sighting | undefined> | null | 'loading'} */ ('loading'));
      const turn = useSyncExternalStore(listener => events.subscribe(listener), () => active ? currentEncounter(events) : null);
      useEffect(() => {
        let disposed = false;
        let request = 0;
        async function reload() {
          const current = ++request;
          try {
            const db = await openGrowthDatabase();
            try {
              const entries = await growthTransaction(db, ['species'], 'readonly', async tx =>
                /** @type {[SpeciesId, Sighting][]} */ (await growthEntries(tx.objectStore('species'))));
              if (!disposed && request === current) setRecords(new Map(entries));
            } finally { db.close(); }
          } catch {
            if (!disposed && request === current) setRecords(null);
          }
        }
        const refresh = () => { void reload(); };
        const unsubscribe = growth.subscribeSpecies(refresh);
        window.addEventListener('focus', refresh);
        if (turn !== null) void growth.recordSighting(JSON.stringify([sessionId, turn]), 'shoal').then(refresh, refresh);
        else refresh();
        return () => {
          disposed = true;
          unsubscribe();
          window.removeEventListener('focus', refresh);
        };
      }, [sessionId, turn, growth]);
      const discovered = records instanceof Map ? records.size : 0;
      return createElement('div', null,
        createElement('button', {
          type: 'button', className: 'whale-guide-open', 'aria-haspopup': 'dialog',
          onClick: () => dialog.current?.showModal(),
        }, '生物图鉴 ' + discovered + '/' + speciesIds.length),
        createElement('dialog', { ref: dialog, className: 'whale-guide', 'aria-label': '生物图鉴' },
          createElement('header', null, createElement('strong', null, '生物图鉴'),
            createElement('button', { type: 'button', onClick: () => dialog.current?.close() }, '关闭图鉴')),
          records === null ? createElement('p', null, '图鉴存储暂时不可用。') : null,
          records === 'loading' ? createElement('p', null, '正在读取图鉴…') : null,
          ...speciesIds.map(id => {
            const { name, rarity, fact } = speciesCatalog[id];
            const sighting = records instanceof Map ? records.get(id) : undefined;
            return createElement('article', { key: id, 'data-whale-guide-entry': id },
              createElement('header', null, createElement('strong', null, name + ' · ' + rarity)),
              sighting ? guideArt(id, false) : null,
              sighting ? createElement('button', {
                type: 'button',
                /** @param {MouseEvent} event */
                onClick: event => {
                  const element = /** @type {HTMLElement} */ (event.currentTarget);
                  playCreature(element.closest('article')?.querySelector('svg'), id);
                },
              }, '逗逗' + name) : null,
              createElement('p', null, sighting ? fact : '尚未发现'),
              sighting ? createElement('p', null, '首次发现 ' + sighting.firstSeen + ' · 发现次数 ' + sighting.count) : null);
          })));
    }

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
      let file = new Blob([JSON.stringify(archive, null, 2) + '\n'], { type: growthArchiveMimeType });
      if (file.size > growthArchiveMaxBytes) file = compactGrowthArchive(archive);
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
          const replaced = await growth.replaceArchive(archive);
          setArchive(null);
          setNotice(replaced ? '成长存档已导入。可下载覆盖前备份。' : '存档与本机进度一致。');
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

    /** @typedef {import('./dsh-contract').SessionBinding} SessionBinding */
    /** @typedef {{ turn: number, startSeq: number, deadline: number, received?: boolean, outcome?: string }} StopRequest */
    /** @typedef {{ mode: 'urgent' | 'queue', accepted?: boolean, canceled?: boolean, postmark?: StepLocation }} UrgentSubmission */
    /** @typedef {{ id: string, text: string, submission: UrgentSubmission }} PriorUrgentDraft */
    /** @typedef {{ id: string, text: string, oldIds: string[], stop?: StopRequest, submission?: UrgentSubmission, previous?: PriorUrgentDraft[], stagingStarted?: boolean }} UrgentDraft */
    /** @typedef {import('./urgent-staging').StagingRequest} StagingRequest */
    /** @typedef {import('./urgent-staging').StagingResult} StagingResult */
    /** @typedef {Pick<ClientContext, 'connection' | 'remote' | 'uiSession'>} TaskHost */
    /** @typedef {{ sessionId: string, binding: SessionBinding, taskHost: TaskHost, openSession: (id: string) => void }} UrgentSession */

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
    const stagingSessionKey = 'whale-express:last-staged-session';

    function lastStagedSession() {
      try { return sessionStorage.getItem(stagingSessionKey); } catch { return null; }
    }

    /** @param {string} sessionId */
    function clearStagedSession(sessionId) {
      try {
        if (lastStagedSession() === sessionId) sessionStorage.removeItem(stagingSessionKey);
      } catch {
        // Browser storage failure does not affect the host's copy of the operation.
      }
    }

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
    function UrgentDelivery({ sessionId, binding, taskHost, mailbox, letters, openSession }) {
      const { connection } = taskHost;
      const snapshot = useBoundSnapshot(binding.session);
      const events = useBoundSnapshot(binding.eventSource);
      const frontVisible = useTaskAccess(taskHost, sessionId, 'session/follow');
      const frontStoppable = useTaskAccess(taskHost, sessionId, 'session/cancel');
      const ready = !mailbox.reconciling && snapshot.openState === 'open';
      const foreground = snapshot.running ? activeTurn(events.entries) : undefined;
      const [draft, setDraft] = useState(() => loadUrgentDraft(sessionId));
      const [reviewed, setReviewed] = useState(() => /** @type {string | null} */ (null));
      const [needsReview, setNeedsReview] = useState(() => false);
      const [rejectedReview, setRejectedReview] = useState(() => /** @type {string | null} */ (null));
      const [asQueue, setAsQueue] = useState(() => false);
      const [storageUnavailable, setStorageUnavailable] = useState(() => false);
      const [confirmNewDraft, setConfirmNewDraft] = useState(() => false);
      const pendingSession = lastStagedSession();
      const [open, setOpen] = useState(() => draft !== undefined || pendingSession !== null);
      const [tasksOpened, setTasksOpened] = useState(() => open);
      const [now, setNow] = useState(() => Date.now());
      const [stageResult, setStageResult] = useState(() => /** @type {StagingResult | undefined} */ (undefined));
      const [stagingBusy, setStagingBusy] = useState(() => false);
      const [stagingNote, setStagingNote] = useState(() => '');
      const stagingBusyRef = useRef(false);
      const stagingGeneration = useRef(0);
      const connectionState = useBoundSnapshot(connection.state);
      const connectionGeneration = useBoundSnapshot(connection.generation);
      const staged = stageResult?.kind === 'status' ? stageResult.operation : undefined;
      const stageLocked = draft?.stagingStarted === true || (staged !== undefined && !staged.complete);
      const lastTurnEvent = events.entries.findLast(({ type, event }) => type === 'event'
        && (event.type === 'turn/start' || event.type === 'turn/end' || event.type === 'user/message'))?.event.seq;
      const stageEnabled = stageResult?.kind === 'status';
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

      /** @param {StagingRequest} request */
      async function callStaging(request) {
        if (connection.state.getSnapshot() !== 'connected' || stagingBusyRef.current) return;
        const version = ++stagingGeneration.current;
        const mutation = request.kind !== 'status';
        if (mutation) {
          stagingBusyRef.current = true;
          setStagingBusy(true);
          setStagingNote('');
        }
        try {
          const reply = await connection.rpc.call('/whale-express-staging', 'staging', request, AbortSignal.timeout(9000));
          if (!mounted.current || version !== stagingGeneration.current) return;
          if (!reply.ok) {
            if (mutation) setStagingNote('宿主操作结果待核实。重连后按原标识对账。');
            return;
          }
          const result = reply.value;
          setStageResult(result);
          if (result.kind === 'status' && result.reason !== undefined) setStagingNote(result.reason);
          const current = draftRef.current;
          if (request.kind === 'stage' && current?.id === request.operationId
            && (result.kind === 'unavailable' || (result.operation === undefined && result.reason !== undefined))) {
            save({ ...current, stagingStarted: false });
            clearStagedSession(sessionId);
            setReviewed(null);
            setNeedsReview(true);
          }
        } catch {
          if (mounted.current && mutation) setStagingNote('宿主操作结果待核实。重连后按原标识对账。');
        } finally {
          if (mutation) {
            stagingBusyRef.current = false;
            if (mounted.current) setStagingBusy(false);
          }
        }
      }

      useEffect(() => {
        if (!open || connectionState !== 'connected' || snapshot.subagent || snapshot.removed || stagingBusy) return;
        void callStaging({ kind: 'status', sessionId });
        if (staged?.stop !== 'waiting' && staged?.phase !== 'preparing') return;
        const timer = setInterval(() => void callStaging({ kind: 'status', sessionId }), 1000);
        return () => clearInterval(timer);
      }, [open, sessionId, connectionState, connectionGeneration, snapshot.subagent, snapshot.removed, stagingBusy,
        staged?.stop, staged?.phase, mailbox.queueRevision, lastTurnEvent]);

      useEffect(() => {
        const current = draftRef.current;
        if (current === undefined || current.submission !== undefined || current.stagingStarted) return;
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
        if (current === undefined || current.submission !== undefined || current.stagingStarted || stageLocked || foreground === undefined
          || !ready || letters.readCurrent().reconciling || connection.state.getSnapshot() !== 'connected' || !navigator.onLine
          || !canStopTask(taskHost, sessionId, 'session/follow')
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
        if (mounted.current && latest?.stop?.startSeq === request.startSeq && latest.stop.deadline === request.deadline) {
          save({ ...latest, stop: { ...latest.stop, received } });
        }
      }

      const reviewRows = urgentReviewRows(mailbox, draft, currentIds);
      const reviewStamp = urgentReviewStamp(mailbox, reviewRows, snapshot.running, foreground, stop);
      const reviewCurrent = ready && reviewed === reviewStamp && rejectedReview !== reviewStamp;
      const mayConvert = newerTurn || (stop !== undefined && stop.outcome === undefined && (timedOut || stop.received === false));
      const maySend = !stageLocked && reviewCurrent && mailbox.queueRevision !== undefined && !storageUnavailable && nonEmpty(draft?.text)
        && (asQueue ? mayConvert : !snapshot.running && (stop === undefined || stop.outcome !== undefined));

      async function submitUrgent() {
        const current = draftRef.current;
        const actual = binding.session.getSnapshot();
        if (!maySend || current === undefined || current.submission !== undefined || current.stagingStarted || !nonEmpty(current.text)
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
      const stageAvailable = stageEnabled && !stageLocked && !stagingBusy && reviewCurrent && foreground !== undefined
        && mailbox.pendingOrder.length > 0 && draft?.submission === undefined && nonEmpty(draft?.text);

      function isolateOldLetters() {
        const current = draftRef.current;
        const actual = binding.session.getSnapshot();
        const inbox = binding.session.projections.faceOf('inbox').getSnapshot();
        const revision = binding.session.projections.seqOf('inbox');
        const currentMailbox = letters.readCurrent();
        const turn = activeTurn(binding.eventSource.getSnapshot().entries);
        if (!stageAvailable || stagingBusyRef.current || current === undefined || current.stagingStarted || !actual.running
          || actual.subagent || actual.removed || currentMailbox.reconciling || revision === undefined || inbox === undefined
          || revision !== currentMailbox.queueRevision || turn === undefined || connection.state.getSnapshot() !== 'connected'
          || urgentReviewStamp(currentMailbox, urgentReviewRows(currentMailbox, current, pendingLetterIds(currentMailbox)),
            actual.running, turn, current.stop) !== reviewed) return;
        if (!save({ ...current, stagingStarted: true }, true)) return;
        try { sessionStorage.setItem(stagingSessionKey, sessionId); } catch {
          // The draft and native session remain available from the ordinary session view.
        }
        void callStaging({ kind: 'stage', sessionId, operationId: current.id, draft: current.text,
          queueRevision: revision, turnStart: turn.startSeq, pendingIds: {
            'next-step': inbox['next-step'].map(item => item.id), 'next-turn': inbox['next-turn'].map(item => item.id),
          } });
      }

      const stagedRowLabel = { held: '已暂存', queued: '仍排队', claimed: '已领取', written: '已写入', unknown: '待人工核实', restored: '已恢复到原队列' };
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
        pendingSession !== null && pendingSession !== sessionId && staged === undefined
          ? createElement('button', { type: 'button', onClick: () => openSession(pendingSession) }, '打开原暂存会话') : null,
        staged === undefined ? null : createElement('div', { 'data-whale-staging': staged.phase },
          createElement('div', { role: 'status', 'data-whale-staging-stop': staged.stop }, {
            stopped: 'DSH 已确认该轮前台任务停止。', interrupted: 'DSH 已记录该轮前台任务因宿主退出中断。',
            waiting: '等待前台实际停止。', unknown: '前台停止待核实，请人工核对。',
          }[staged.stop]),
          createElement('div', { role: 'status', 'data-whale-staging-urgent': staged.urgent },
            { draft: '紧急稿已保留。', unknown: '紧急稿原提交待核实。', queued: '紧急信已排队。', written: '紧急信已写入。' }[staged.urgent]),
          createElement('label', null, '暂存操作的紧急稿', createElement('textarea', { value: staged.draft, readOnly: true, rows: 2 })),
          createElement('ul', null, ...staged.rows.map(item => createElement('li', { key: item.id, 'data-whale-staging-row': item.status },
            item.text, ' · ', item.target === 'next-turn' ? '下一轮' : '本轮下一步', ' · ', stagedRowLabel[item.status],
            item.canRestore ? createElement('button', { type: 'button', disabled: stagingBusy || connectionState !== 'connected',
              onClick: () => void callStaging({ kind: 'restore', sessionId, operationId: staged.id, messageId: item.id,
                hostStartedAt: staged.hostStartedAt }) }, '恢复此封旧信') : null))),
          createElement('button', { type: 'button', disabled: !staged.canSend || stagingBusy || connectionState !== 'connected',
            onClick: () => void callStaging({ kind: 'send', sessionId, operationId: staged.id,
              hostStartedAt: staged.hostStartedAt }) }, '确认单独发送紧急信'),
          staged.complete && draft?.stagingStarted ? createElement('button', { type: 'button', onClick: () => {
            save({ id: crypto.randomUUID(), text: '', oldIds: currentIds });
            clearStagedSession(sessionId);
            setNeedsReview(true);
            setReviewed(null);
          } }, '新建紧急稿') : null),
        draft === undefined ? null : createElement('div', { style: { display: 'grid', gap: '0.4rem', paddingBlock: '0.35rem' } },
          staged === undefined ? createElement('div', { role: 'status' }, '旧消息仍可能继续执行。停止前台任务不会暂存旧信。') : null,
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
              !stageLocked && frontVisible === true && frontStoppable === true && (stop === undefined || newerTurn) && draft.submission === undefined
                ? createElement('button', { type: 'button', disabled: !ready || foreground === undefined, onClick: requestStop },
                  newerTurn ? '请求停止当前前台任务' : '请求停止前台任务') : null),
            tasksOpened ? createElement(BackgroundTasks, { host: taskHost, sessionId }) : null,
            tasksOpened ? createElement(ChildTasks, { host: taskHost, sessionId, binding }) : null),
          createElement('label', null, '紧急稿', createElement('textarea', {
            value: draft.text, rows: 3, readOnly: stageLocked || draft.submission !== undefined, style: { display: 'block', width: '100%', boxSizing: 'border-box', resize: 'vertical' },
            onChange(/** @type {{ currentTarget: HTMLTextAreaElement }} */ event) {
              const current = draftRef.current;
              const text = event.currentTarget.value;
              if (current !== undefined && !stageLocked && current.submission === undefined && current.text !== text) {
                // Browser tab duplication can copy the unsent draft. Different text needs a different submission identity.
                save({ ...current, id: crypto.randomUUID(), text });
              }
            },
          })),
          staged === undefined ? createElement('div', { role: 'status', 'data-whale-urgent-delivery': true },
            draft.submission?.mode === 'queue' ? '普通排队 · ' : '',
            urgentDeliveryLabel(draft.submission, submittedLetter, mailbox.reconciling)) : null,
          storageUnavailable ? createElement('div', { role: 'status' }, '浏览器无法保存紧急稿，本页仍保留稿件。') : null,
          createElement('div', { style: { display: 'flex', gap: '0.4rem', flexWrap: 'wrap' } },
          createElement('button', {
            type: 'button', disabled: !ready || reviewStamp === rejectedReview,
            onClick: () => { setReviewed(reviewStamp); setRejectedReview(null); setNeedsReview(false); },
          }, reviewText),
          stageEnabled && !stageLocked ? createElement('button', { type: 'button', disabled: !stageAvailable,
            onClick: isolateOldLetters }, '暂存旧信并请求停止') : null,
          stageLocked ? createElement('button', { type: 'button', disabled: stagingBusy || connectionState !== 'connected',
            onClick: () => void callStaging({ kind: 'status', sessionId }) }, '重新核对暂存状态') : null,
          stageLocked && staged === undefined ? createElement('div', { role: 'status' }, '暂存结果待核实。紧急稿已保留，可查看原队列。') : null,
          stagingNote ? createElement('div', { role: 'status' }, stagingNote) : null,
          !stageLocked && mayConvert && !asQueue && draft.submission === undefined ? createElement('button', {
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
          !stageLocked && reviewed !== null && draft.submission === undefined ? createElement('div', { style: { display: 'flex', gap: '0.4rem', flexWrap: 'wrap' } },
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

    /**
     * @typedef {object} ReceiptDockProps
     * @property {ReturnType<typeof oceanPreferences>} preferences
     * @property {ReturnType<typeof observeOcean>} [ocean]
     * @property {ReturnType<typeof observeReceipts>} [receipts]
     * @property {ReturnType<typeof observeLetters>} [letters]
     * @property {QueueManagement} [management]
     * @property {UrgentSession} [urgent]
     * @property {ReturnType<typeof createGrowthStore>} growth
     * @property {number} [sceneId]
     * @property {string} [sessionId]
     * @property {Events} [events]
     */

    /** @param {ReceiptDockProps} props */
    function ReceiptDock({ receipts, letters, management, urgent, growth, sceneId, sessionId, events, preferences, ocean }) {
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
      const oceanSource = ocean ?? noOcean;
      const { expanded, celebrating, height } = useSyncExternalStore(oceanSource.subscribe, oceanSource.getSnapshot);
      const { minimal, sleeping } = useSyncExternalStore(preferences.subscribe, preferences.getSnapshot);
      const dockRef = useRef(/** @type {HTMLDivElement | null} */ (null));
      const oceanRef = useRef(/** @type {HTMLDivElement | null} */ (null));
      const toggleRef = useRef(/** @type {HTMLButtonElement | null} */ (null));
      const oceanId = useId();
      const [heightLimit, setHeightLimit] = useState(() => maxOceanHeight);
      const oceanVisible = ocean !== undefined && expanded && heightLimit > 0;

      useLayoutEffect(() => ocean?.mount(), [ocean]);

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
        style: label === '' && !showLetters ? undefined : {
          padding: '0.25rem 0.65rem', borderRadius: '0.65rem',
          background: 'color-mix(in srgb, currentColor 6%, transparent)',
        },
      }, createElement('div', { className: 'whale-express-receipt-row' },
        createElement('div', null,
          createElement('div', { ref: statusRef, tabIndex: -1, role: 'status', 'aria-atomic': 'true' }, celebrating ? '本轮已完成' : label),
          ocean === undefined || minimal || sleeping ? null : createElement('button', {
            ref: toggleRef, type: 'button', 'aria-expanded': oceanVisible, 'aria-controls': oceanVisible ? oceanId : undefined,
            onClick: ocean.toggle,
          }, expanded ? '收起海洋' : '展开海洋'),
          ocean === undefined ? null : createElement('button', {
            type: 'button', 'aria-pressed': minimal, onClick: preferences.toggleMinimal,
          }, '极简模式'),
          ocean === undefined ? null : createElement('button', {
            type: 'button', 'aria-pressed': sleeping, onClick: preferences.toggleSleep,
          }, '临时休眠'),
          waitingSince === undefined ? null : createElement(WaitingDuration, { key: waitingSince, since: waitingSince }),
          receipts === undefined ? null : createElement(Wardrobe, { snapshot, growth }),
        )),
      receipt?.stage === 'accepted' ? createElement(TimingDetails, { timing: receipt.timing }) : null,
      mailbox !== null && management !== undefined && letters !== undefined ? createElement(LetterList, {
        ...mailbox, selected, closeLetter, detailId, management, observeContext: letters.observeContext,
      }) : null,
      urgent === undefined || letters === undefined || mailbox === null ? null : createElement(UrgentDelivery, {
        ...urgent, mailbox, letters, key: urgent.sessionId,
      }),
      oceanVisible ? createElement(OceanPanel, {
        id: oceanId, oceanRef, toggleRef, celebrating, height, heightLimit, resize: ocean.resize,
        content: createElement('div', { style: { height: '100%', display: 'grid', gridTemplateRows: 'auto minmax(0, 1fr)' } },
          receipts === undefined ? null : createElement(CourierScene, {
          key: sceneId, letters: mailbox?.letters ?? [], action: mailbox?.action, view,
          decoration: snapshot.progress.equipped, canPickShell: snapshot.status === 'ready' && snapshot.progress.shellAvailable,
          onPickShell: () => { void growth.pickShell(); }, selectedId: selected?.id, detailId,
          selectLetter: id => setSelection(id === selected?.id ? null : { source: letterSource, id }),
        }),
          view.running ? createElement(OceanScene, { key: sceneId, statusRef }) : null,
          sessionId !== undefined && events !== undefined
            ? createElement(SpeciesEncounter, { sessionId, events, active: view.running, growth }) : null),
      }) : null,
      sessionId !== undefined && events !== undefined ? createElement(FishGuide, { sessionId, events, active: view.running, growth }) : null);
    }

    /** @param {import('./dsh-contract').ClientContext} ctx */
    function apply(ctx) {
      const { connection, uiSession, remote: { job, session, subagents } } = ctx;
      const taskHost = { connection, uiSession, remote: { job, session, subagents } };
      /** @type {Map<SessionBinding, Required<ReceiptDockProps> & { stop: () => void }>} */
      const byBinding = new Map();

      /** @type {Map<string, ReturnType<typeof createLetterHistory>>} */
      const inactiveLetterHistories = new Map();
      const growth = createGrowthStore();
      const preferences = oceanPreferences();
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
          if (binding === undefined) return { growth, preferences };
          const current = byBinding.get(binding);
          const events = binding.eventSource;
          if (current !== undefined) return current;

          const input = ctx.conversation.input.for(binding.ctx).state;
          const receipts = observeReceipts(binding.session, input, ctx, sessionId);
          const ocean = observeOcean(binding, input, preferences);
          const history = inactiveLetterHistories.get(sessionId) ?? createLetterHistory();
          inactiveLetterHistories.delete(sessionId);
          const letters = observeLetters(binding, ctx, sessionId, history);
          const management = manageLetters(binding, ctx, letters);
          const unsubscribeGrowth = observeGrowth(events, growth);
          const stop = binding.ctx.effect(() => () => {
            management.dispose();
            unsubscribeGrowth();
            receipts.dispose();
            ocean.dispose();
            letters.dispose();
            byBinding.delete(binding);
            inactiveLetterHistories.set(sessionId, history);
            if (inactiveLetterHistories.size > maxInactiveLetterHistories) {
              const oldest = inactiveLetterHistories.keys().next();
              if (!oldest.done) inactiveLetterHistories.delete(oldest.value);
            }
          });
          const urgent = { sessionId, binding, taskHost, openSession: (/** @type {string} */ id) => ctx.uiWorkspace.openSession(id) };
          const observers = { receipts, letters, management, urgent, stop, growth, sceneId: nextId++, sessionId, events, preferences, ocean };
          byBinding.set(binding, observers);
          return observers;
        },
      }, ReceiptDock));
    }

    return { inject: ['slots', 'sessions', 'conversation', 'connection', 'uiSession', 'remote', 'remote.session', 'remote.job', 'remote.subagents', 'uiWorkspace'], apply };
  },
});
