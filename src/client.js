// DSH's Web loader supplies its shared React runtime to this factory.
window.__ModuleLoader__.load({
  id: 'whale-express',
  factory(loadModule) {
    const { createElement, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } = loadModule('react');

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
        activity: {
          /** @param {() => void} listener */
          subscribe: listener => session.subscribe(listener),
          getSnapshot() {
            const { awaitingFirstTurn, running } = session.getSnapshot();
            return awaitingFirstTurn || running;
          },
        },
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
    const inactive = { ...unavailable, getSnapshot: () => false };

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

    /** @typedef {{ firstSeen: string, count: number }} Sighting */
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

    // Keep the deduplication key and species update atomic across tabs.
    /** @param {string | null} encounter @returns {Promise<Sighting | undefined>} */
    function loadAndRecordSighting(encounter) {
      return new Promise((resolve, reject) => {
        const request = indexedDB.open('whale-express', 1);
        request.onupgradeneeded = () => {
          request.result.createObjectStore('species');
          request.result.createObjectStore('encounters');
        };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction(['species', 'encounters'], encounter ? 'readwrite' : 'readonly');
          db.close();
          const species = tx.objectStore('species');
          const encounters = tx.objectStore('encounters');
          const lookup = species.get('shoal');
          /** @type {Sighting | undefined} */
          let record;
          lookup.onsuccess = () => {
            record = lookup.result;
            if (!encounter) return;
            const seen = encounters.getKey(encounter);
            seen.onsuccess = () => {
              if (seen.result !== undefined) return;
              record = {
                firstSeen: record?.firstSeen ?? new Date().toLocaleDateString('sv-SE'),
                count: (record?.count ?? 0) + 1,
              };
              encounters.add(true, encounter);
              species.put(record, 'shoal');
            };
          };
          tx.oncomplete = () => resolve(record);
          tx.onabort = () => reject(tx.error);
        };
      });
    }

    /** @param {{ sessionId: string, events: Events, active: boolean }} props */
    function FishGuide({ sessionId, events, active }) {
      const dialog = useRef(/** @type {HTMLDialogElement | null} */ (null));
      const [record, setRecord] = useState(/** @type {Sighting | undefined | null | 'loading'} */ ('loading'));
      const turn = useSyncExternalStore(
        listener => events.subscribe(listener),
        () => active ? currentEncounter(events) : null,
      );
      useEffect(() => {
        let disposed = false;
        /** @param {string | null} encounter */
        async function refresh(encounter) {
          try {
            const saved = await loadAndRecordSighting(encounter);
            if (!disposed) setRecord(saved);
          } catch {
            if (!disposed) setRecord(null);
          }
        }
        const reload = () => { void refresh(null); };
        void refresh(turn === null ? null : JSON.stringify([sessionId, turn]));
        window.addEventListener('focus', reload);
        const guide = dialog.current;
        guide?.addEventListener('toggle', reload);
        return () => {
          disposed = true;
          window.removeEventListener('focus', reload);
          guide?.removeEventListener('toggle', reload);
        };
      }, [sessionId, turn]);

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
        }, sighting ? '图鉴 · 海蓝鱼' : '生物图鉴'),
        createElement('dialog', { ref: dialog, className: 'whale-guide', 'aria-label': '生物图鉴' },
          createElement('header', null, createElement('strong', null, '生物图鉴'),
            createElement('button', { type: 'button', onClick: () => dialog.current?.close() }, '关闭图鉴')),
          sighting ? createElement('article', null,
            createElement('svg', { viewBox: '-25 -11 46 22', role: 'img', 'aria-label': '海蓝鱼' }, fishArt('guide', 0)),
            createElement('header', null, createElement('strong', null, '海蓝鱼 · 常见'),
              createElement('button', { type: 'button', onClick: play }, '逗逗它')),
            createElement('p', null, '鱼的侧线能感知水流变化。邻居一转弯，身边的鱼就能察觉，整群鱼也能很快跟着转向。'),
            createElement('p', null, '首次发现 ' + sighting.firstSeen + ' · 发现次数 ' + sighting.count))
            : createElement('p', null, emptyMessage)));
    }

    /** @param {{ sessionId?: string, events?: Events, receipts?: Pick<ReturnType<typeof observeReceipts>, 'getSnapshot' | 'subscribe' | 'activity'> }} props */
    function ReceiptDock({ sessionId, receipts, events }) {
      const source = receipts ?? unavailable;
      const receipt = useSyncExternalStore(source.subscribe, source.getSnapshot);
      const activity = receipts?.activity ?? inactive;
      const active = useSyncExternalStore(activity.subscribe, activity.getSnapshot);
      const statusRef = useRef(/** @type {HTMLDivElement | null} */ (null));
      const label = receipts === undefined ? '当前会话无法读取 DSH 受理状态' : labelFor(receipt);
      return createElement('div', {
        'data-whale-express': receipts === undefined ? 'unavailable' : receipt?.stage ?? 'idle',
        style: label === '' ? undefined : {
          minWidth: 0,
          padding: '0.25rem 0.65rem', borderRadius: '0.65rem',
          background: 'color-mix(in srgb, currentColor 6%, transparent)', fontSize: '0.83rem',
          overflowWrap: 'anywhere',
        },
      }, createElement('div', {
        ref: statusRef, tabIndex: -1, role: 'status', 'aria-atomic': 'true',
        style: label === '' ? undefined : { display: 'flex', alignItems: 'center', gap: '0.45em' },
      }, label === '' ? null : createElement('span', { 'aria-hidden': 'true' }, '🐋✉️'), label),
      receipt?.stage === 'accepted' ? createElement(TimingDetails, { timing: receipt.timing }) : null,
      active ? createElement(OceanScene, { key: sessionId, statusRef }) : null,
      sessionId && events ? createElement(FishGuide, { sessionId, events, active }) : null);
    }

    /** @param {import('./dsh-contract').ClientContext} ctx */
    function apply(ctx) {
      /** @type {Map<import('./dsh-contract').SessionBinding, ReturnType<typeof observeReceipts> & { stop: () => void }>} */
      const byBinding = new Map();

      ctx.effect(() => {
        const style = document.createElement('style');
        style.textContent = oceanStyles;
        document.head.append(style);
        return () => {
          style.remove();
          for (const observer of byBinding.values()) observer.stop();
        };
      });

      ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
        name: 'conversation.input.dock',
        id: 'whale-express',
        inject(sessionId) {
          const binding = ctx.sessions.binding(sessionId);
          if (binding === undefined) return {};
          const current = byBinding.get(binding);
          const events = binding.eventSource;
          if (current !== undefined) return { sessionId, receipts: current, events };

          const input = ctx.conversation.input.for(binding.ctx).state;
          const observer = observeReceipts(binding.session, input, ctx, sessionId);
          const stop = binding.ctx.effect(() => () => {
            observer.dispose();
            byBinding.delete(binding);
          });
          const receipts = { ...observer, stop };
          byBinding.set(binding, receipts);
          return { sessionId, receipts, events };
        },
      }, ReceiptDock));
    }

    return { inject: ['slots', 'sessions', 'conversation', 'remote', 'remote.session'], apply };
  },
});
