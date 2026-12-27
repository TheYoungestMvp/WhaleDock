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
    /** @typedef {{ receipt: Receipt, expanded: boolean, height: number }} DockSnapshot */

    const initialDock = { receipt: null, expanded: false, height: 120 };
    const minOceanHeight = 64;
    const maxOceanHeight = 300;
    const transcriptReserve = 120;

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
      let wasActive = false;
      /** @type {'automatic' | 'collapsed' | undefined} */
      let pendingOceanExpansion;
      /** @type {DockSnapshot} */
      let dock = initialDock;
      /** @type {ReturnType<typeof followRequest> | undefined} */
      let follower;
      let lastTiming = '';

      /** @param {Partial<DockSnapshot>} changes */
      function publish(changes) {
        const next = { ...dock, ...changes };
        if (next.receipt === dock.receipt && next.expanded === dock.expanded && next.height === dock.height) return;
        dock = next;
        for (const listener of listeners) listener();
      }

      function publishTiming() {
        const { receipt } = dock;
        if (receipt?.stage !== 'accepted' || follower === undefined) return;
        const timing = follower.snapshot();
        const serialized = JSON.stringify(timing);
        if (serialized === lastTiming) return;
        lastTiming = serialized;
        publish({ receipt: { ...receipt, timing } });
      }

      function update() {
        const { receipt } = dock;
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
          if (!turnPending) pendingOceanExpansion = 'automatic';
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
        // A user can collapse the ocean while the local send still awaits its
        // first foreground status. Carry that choice into the corresponding work.
        const started = turnPending && !wasActive;
        const expanded = dock.expanded || (started && pendingOceanExpansion !== 'collapsed');
        if (started) pendingOceanExpansion = undefined;
        wasActive = turnPending;
        wasSending = sending;
        publish({ receipt: next, expanded });
        publishTiming();
      }

      const unsubscribeInput = input.subscribe(update);
      const unsubscribeSession = session.subscribe(update);
      update();
      return {
        getSnapshot: () => dock,
        toggleOcean() {
          const expanded = !dock.expanded;
          if (pendingOceanExpansion !== undefined) pendingOceanExpansion = expanded ? 'automatic' : 'collapsed';
          publish({ expanded });
        },
        /** @param {number} height */
        resizeOcean: height => publish({ height }),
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
      return createElement('details', {
        'data-whale-timing': true,
        style: { maxHeight: 'min(10rem, 24dvh)', overflowY: 'auto' },
      },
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
      getSnapshot: () => initialDock,
    };

    /** @param {{ id: string, oceanRef: { current: HTMLDivElement | null }, expanded: boolean, height: number, heightLimit: number, resize: (height: number) => void }} props */
    function Ocean({ id, oceanRef, expanded, height, heightLimit, resize }) {
      const drag = useRef(/** @type {{ pointer: number, y: number, height: number } | null} */ (null));
      const minimum = Math.min(minOceanHeight, Math.max(24, Math.floor(heightLimit / 2)));
      const visibleHeight = Math.min(Math.max(height, minimum), heightLimit);
      const resizable = heightLimit > minimum;

      /** @param {number} next */
      function resizeTo(next) {
        if (!resizable) return;
        resize(Math.min(heightLimit, Math.max(minimum, Math.round(next))));
      }

      return createElement('div', {
        id, ref: oceanRef, hidden: !expanded, 'data-whale-ocean': '',
        style: {
          position: 'relative', height: visibleHeight, overflow: 'hidden', borderRadius: '0.5rem',
          color: '#e6f7fb', background: 'linear-gradient(#317d92, #164a68 65%, #123953)',
        },
      }, createElement('div', {
        'aria-hidden': 'true',
        style: { height: '100%', display: 'grid', placeItems: 'center', fontSize: '1.85rem' },
      }, '🐋'),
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

    /** @param {{ receipts?: ReturnType<typeof observeReceipts> }} props */
    function ReceiptDock({ receipts }) {
      const source = receipts ?? unavailable;
      const { receipt, expanded, height } = useSyncExternalStore(source.subscribe, source.getSnapshot);
      const label = receipts === undefined ? '当前会话无法读取 DSH 受理状态' : labelFor(receipt) || '小鲸快递';
      const dockRef = useRef(/** @type {HTMLDivElement | null} */ (null));
      const oceanRef = useRef(/** @type {HTMLDivElement | null} */ (null));
      const oceanId = useId();
      const [heightLimit, setHeightLimit] = useState(maxOceanHeight);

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
        style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '0.2em 0.65em', minWidth: 0 },
      }, createElement('div', {
        role: 'status', 'aria-atomic': 'true', style: { minWidth: 0 },
      }, createElement('span', { 'aria-hidden': 'true' }, '🐋✉️ '), label),
      receipts === undefined ? null : createElement('button', {
        type: 'button', 'aria-expanded': expanded, 'aria-controls': oceanId, onClick: receipts.toggleOcean,
        /** @param {PointerEvent} event */
        onPointerDown: event => event.preventDefault(),
        style: { font: 'inherit', color: 'inherit', cursor: 'pointer' },
      }, expanded ? '收起海洋' : '展开海洋')),
      receipts === undefined ? null : createElement(Ocean, {
        id: oceanId, oceanRef, expanded, height, heightLimit, resize: receipts.resizeOcean,
      }),
      receipt?.stage === 'accepted' ? createElement(TimingDetails, { timing: receipt.timing }) : null);
    }

    /** @param {import('./dsh-contract').ClientContext} ctx */
    function apply(ctx) {
      /** @type {Map<import('./dsh-contract').SessionBinding, ReturnType<typeof observeReceipts> & { stop: () => void }>} */
      const byBinding = new Map();

      ctx.effect(() => () => {
        for (const observer of byBinding.values()) observer.stop();
      });

      ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
        name: 'conversation.input.dock',
        id: 'whale-express',
        inject(sessionId) {
          const binding = ctx.sessions.binding(sessionId);
          if (binding === undefined) return {};
          const current = byBinding.get(binding);
          if (current !== undefined) return { receipts: current };

          const input = ctx.conversation.input.for(binding.ctx).state;
          const observer = observeReceipts(binding.session, input, ctx, sessionId);
          const stop = binding.ctx.effect(() => () => {
            observer.dispose();
            byBinding.delete(binding);
          });
          const receipts = { ...observer, stop };
          byBinding.set(binding, receipts);
          return { receipts };
        },
      }, ReceiptDock));
    }

    return { inject: ['slots', 'sessions', 'conversation', 'remote', 'remote.session'], apply };
  },
});
