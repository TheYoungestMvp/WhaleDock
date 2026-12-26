// DSH's Web loader supplies its shared React runtime to this factory.
window.__ModuleLoader__.load({
  id: 'whale-express',
  factory(loadModule) {
    const { createElement, useSyncExternalStore } = loadModule('react');

    /** @typedef {import('./dsh-contract').Observable<import('./dsh-contract').SessionSnapshot>} SessionSource */
    /** @typedef {import('./dsh-contract').Observable<import('./dsh-contract').InputState>} InputSource */
    /** @typedef {import('./dsh-contract').PendingSubmission} PendingSubmission */
    /** @typedef {{ stage: 'submitting' | 'unconfirmed' } | { stage: 'accepted', evidence: PendingSubmission, waiting: boolean } | null} Receipt */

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
              waiting: accepted.placement === 'transcript' && turnPending,
            };
        } else if (receipt?.stage === 'accepted' && receipt.waiting && !turnPending) {
          next = { ...receipt, waiting: false };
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
        if (receipt.waiting) return 'DSH 已接收 · 等待模型回应';
        return 'DSH 已接收';
      }
      return '';
    }

    const unavailable = {
      subscribe: () => () => {},
      getSnapshot: () => null,
    };

    /** @param {{ receipts?: Pick<ReturnType<typeof observeReceipts>, 'getSnapshot' | 'subscribe'> }} props */
    function ReceiptDock({ receipts }) {
      const source = receipts ?? unavailable;
      const receipt = useSyncExternalStore(source.subscribe, source.getSnapshot);
      const label = receipts === undefined ? '当前会话无法读取 DSH 受理状态' : labelFor(receipt);
      return createElement('div', {
        role: 'status',
        'aria-atomic': 'true',
        'data-whale-express': receipts === undefined ? 'unavailable' : receipt?.stage ?? 'idle',
        style: label === '' ? undefined : {
          display: 'flex', alignItems: 'center', gap: '0.45em', minWidth: 0,
          padding: '0.25rem 0.65rem', borderRadius: '0.65rem',
          background: 'color-mix(in srgb, currentColor 6%, transparent)', fontSize: '0.83rem',
          overflowWrap: 'anywhere',
        },
      }, label === '' ? null : createElement('span', { 'aria-hidden': 'true' }, '🐋✉️'), label);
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
