// DSH's Web loader supplies its shared React runtime to this factory.
window.__ModuleLoader__.load({
  id: 'whale-express',
  factory(loadModule) {
    const { createElement, useEffect, useId, useState, useSyncExternalStore } = loadModule('react');

    /** @typedef {import('./dsh-contract').Observable<import('./dsh-contract').SessionSnapshot>} SessionSource */
    /** @typedef {import('./dsh-contract').Observable<import('./dsh-contract').InputState>} InputSource */
    /** @typedef {import('./dsh-contract').PendingSubmission} PendingSubmission */
    /** @typedef {{ stage: 'submitting' | 'unconfirmed' } | { stage: 'accepted', evidence: PendingSubmission, waitingSince: number | undefined } | null} Receipt */

    /** @param {SessionSource} session @param {InputSource} input */
    function observeReceipts(session, input) {
      /** @type {Set<() => void>} */
      const listeners = new Set();
      /** @type {Set<string>} */
      const observedIds = new Set();
      /** @type {readonly PendingSubmission[]} */
      let previousEchoes = [];
      let wasSending = false;
      /** @type {Receipt} */
      let receipt = null;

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
        } else if (receipt?.stage === 'accepted' && receipt.waitingSince !== undefined && !turnPending) {
          next = { ...receipt, waitingSince: undefined };
        }
        wasSending = sending;
        if (next === receipt) return;
        receipt = next;
        for (const listener of listeners) listener();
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
          listeners.clear();
        },
      };
    }

    /** @param {Receipt} receipt */
    function labelFor(receipt) {
      if (receipt?.stage === 'submitting') return '正在提交';
      if (receipt?.stage === 'unconfirmed') return 'DSH 受理未确认，请查看会话记录';
      if (receipt?.stage === 'accepted') {
        if (receipt.evidence.placement === 'queued') return 'DSH 已接收 · 下一轮';
        if (receipt.evidence.placement === 'steering') return 'DSH 已接收 · 本轮下一步';
        if (receipt.waitingSince !== undefined) return 'DSH 已接收 · 等待模型回应';
        return 'DSH 已接收';
      }
      return '';
    }

    const unavailable = {
      subscribe: () => () => {},
      getSnapshot: () => null,
    };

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
        flex: 0 0 auto;
        width: min(7.5rem, 36%);
        height: auto;
        border-radius: 0.65rem;
        pointer-events: none;
        background:
          radial-gradient(ellipse at 26% 0%, light-dark(#fff9e8, #3666b5), transparent 68%),
          linear-gradient(155deg, light-dark(#e7f4e7, #132851), light-dark(#acd8cf, #10152f));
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
      }
      [data-whale-express="submitting"] .courier {
        animation: whale-express-submit 500ms ease-out both;
      }
      [data-whale-express="accepted"] .courier {
        animation: whale-express-accept 1150ms ease-in-out both;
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

    /** @param {{ receipts?: Pick<ReturnType<typeof observeReceipts>, 'getSnapshot' | 'subscribe'> }} props */
    function ReceiptDock({ receipts }) {
      const source = receipts ?? unavailable;
      const receipt = useSyncExternalStore(source.subscribe, source.getSnapshot);
      const label = receipts === undefined ? '当前会话无法读取 DSH 受理状态' : labelFor(receipt);
      const waitingSince = receipt?.stage === 'accepted' ? receipt.waitingSince : undefined;
      return createElement('div', {
        'data-whale-express': receipts === undefined ? 'unavailable' : receipt?.stage ?? 'idle',
      }, receipts === undefined ? null : createElement(Courier, {}), createElement('div', null,
        createElement('div', { role: 'status', 'aria-atomic': 'true' }, label),
        waitingSince === undefined ? null : createElement(WaitingDuration, { key: waitingSince, since: waitingSince }),
      ));
    }

    /** @param {import('./dsh-contract').ClientContext} ctx */
    function apply(ctx) {
      /** @type {Map<import('./dsh-contract').SessionBinding, ReturnType<typeof observeReceipts> & { stop: () => void }>} */
      const byBinding = new Map();

      ctx.effect(() => {
        const style = document.createElement('style');
        style.textContent = dockStyles;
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
          if (current !== undefined) return { receipts: current };

          const input = ctx.conversation.input.for(binding.ctx).state;
          const observer = observeReceipts(binding.session, input);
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

    return { inject: ['slots', 'sessions', 'conversation'], apply };
  },
});
