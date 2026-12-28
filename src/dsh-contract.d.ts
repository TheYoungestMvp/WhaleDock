// The read-only subset used from DSH v0.3.0-rc.5's browser plugin contract.
export interface Observable<T> {
  getSnapshot(): T;
  subscribe(listener: () => void): () => void;
}

export interface PendingSubmission {
  readonly requestId: string;
  readonly placement: 'transcript' | 'queued' | 'steering';
  readonly text: string;
}

export interface SessionSnapshot {
  readonly pendingSubmissions: readonly PendingSubmission[];
  readonly awaitingFirstTurn: boolean;
  readonly running: boolean;
  readonly removed: boolean;
  readonly openState: 'cold' | 'loading' | 'open' | 'error';
  readonly subagent?: { readonly address: SubagentAddress } | null;
}

export interface InputState {
  readonly phase: 'plain' | 'adjudicating' | 'claimed' | 'submitting' | 'sending';
}

interface EffectScope {
  effect(start: () => () => void): () => void;
}

type AcceptedCommand = { readonly ok: true; readonly value: { readonly accepted: true } } | { readonly ok: false };

export interface SessionBinding {
  readonly ctx: EffectScope;
  readonly session: Observable<SessionSnapshot> & {
    readonly sessionId: string;
    cancel(): Promise<AcceptedCommand>;
    prompt(content: { type: 'text'; text: string }[], mode: 'queue', signal: undefined, requestId: string): Promise<AcceptedCommand>;
    readonly projections: {
      faceOf(key: 'inbox'): Observable<Inbox | undefined>;
      seqOf(key: 'inbox'): number | undefined;
    };
  };
  readonly eventSource: Observable<SessionEventWindow>;
}

export interface ModelFailure {
  readonly code: string;
  readonly status?: number;
}

export interface ModelChunk {
  readonly type: string;
  readonly text?: string;
  readonly id?: string;
  readonly name?: string;
  readonly argumentsDelta?: string;
  readonly block?: { readonly type: string; readonly text?: string; readonly name?: string };
  readonly reason?: { readonly kind: string; readonly failure?: ModelFailure };
}

export type StreamRecord =
  | { readonly type: 'chunk'; readonly time: number; readonly chunk: ModelChunk }
  | { readonly type: 'text-chunks' | 'reasoning-chunks'; readonly time0: number; readonly dt: readonly number[]; readonly texts: readonly string[] }
  | { readonly type: 'tool-call-chunks'; readonly time0: number; readonly dt: readonly number[]; readonly name?: string; readonly args: readonly string[] };

export interface InboxMessage {
  readonly id: string;
  readonly source: { readonly kind: string; readonly rpcId?: string };
  readonly content: readonly { readonly type: string; readonly text?: string }[];
}

export type InboxTarget = 'next-turn' | 'next-step';
export type Inbox = Readonly<Record<InboxTarget, readonly InboxMessage[]>>;

export interface SessionEvent {
  readonly type: string;
  readonly seq: number;
  readonly time: number;
  readonly surfaceOp?: string;
  readonly data: {
    readonly id?: string;
    readonly turn?: number;
    readonly reason?: { readonly kind: string };
    readonly step?: number;
    readonly source?: InboxMessage['source'];
    readonly content?: InboxMessage['content'];
    readonly target?: InboxTarget;
    readonly start?: number;
    readonly removedCount?: number;
    readonly outcome?: 'canceled';
    readonly inherited?: boolean;
    readonly inserted?: readonly InboxMessage[];
    readonly stream?: readonly StreamRecord[];
    readonly message?: { readonly content?: readonly { readonly type: string; readonly text?: string; readonly name?: string }[] };
    readonly interrupted?: boolean;
  };
}

type SessionEventEntry = { readonly type: 'event' | 'transient'; readonly event: SessionEvent };

interface SessionEventWindow {
  readonly hasMore: boolean;
  readonly entries: readonly SessionEventEntry[];
  readonly change: { readonly kind: 'replace' | 'prepend' | 'append'; readonly entries: readonly SessionEventEntry[] }
    | { readonly kind: 'settle-assistant'; readonly entry?: SessionEventEntry };
}

export interface AttemptOpening {
  readonly attemptId: string;
  readonly startedAfterSeq: number;
  readonly turn: number;
  readonly step: number;
}

type AttemptFrame =
  | ({ readonly type: 'start' } & AttemptOpening)
  | { readonly type: 'chunk'; readonly attemptId: string; readonly time: number; readonly chunk: ModelChunk }
  | { readonly type: 'end'; readonly attemptId: string; readonly outcome: { readonly kind: 'abandoned' } | { readonly kind: 'committed'; readonly seq: number } };

type FollowFrame =
  | { readonly type: 'snapshot'; readonly hasMore: boolean; readonly records: readonly { readonly event: SessionEvent }[]; readonly assistantStream?: { readonly activeAttempt?: AttemptOpening & { readonly stream: readonly StreamRecord[] } } }
  | { readonly type: 'event'; readonly event: SessionEvent }
  | { readonly type: 'assistant-stream'; readonly frame: AttemptFrame };

interface SubagentAddress {
  readonly kind: 'subagent';
  readonly parentSessionId: string;
  readonly childSessionId: string;
  readonly mode: 'one-shot' | 'continuable' | 'unknown';
}

export type SessionAddress = { readonly kind: 'session'; readonly sessionId: string } | SubagentAddress;

export interface ClientContext extends EffectScope {
  on(event: 'connection/reset', listener: () => void): () => void;
  readonly sessions: { binding(id: string): SessionBinding | undefined };
  readonly connection: {
    readonly state: Observable<'connected' | 'connecting' | 'disconnected' | undefined>;
    readonly generation: Observable<{ readonly id: number } | undefined>;
  };
  readonly remote: { readonly session: {
    projections(request: { readonly sessionId: string }, signal: AbortSignal): Promise<
      | { readonly ok: false }
      | { readonly ok: true; readonly value: null
        | { readonly kind: 'migration-required' }
        | { readonly kind: 'sequenced'; readonly asOfSeq: number; readonly values: { readonly inbox?: Inbox } } }
    >;
    follow(request: {
      readonly address: SessionAddress;
      readonly assistantStream: true;
      readonly maxMessages: number;
      readonly turnWindow: { readonly minMessages: number; readonly minTurns: number };
    }, signal: AbortSignal): AsyncIterable<FollowFrame>;
  } };
  readonly conversation: { input: { for(scope: EffectScope): { state: Observable<InputState> } } };
  readonly slots: {
    inject(name: 'conversation.input.dock', register: () => () => void): void;
    register<Props>(entry: {
      name: 'conversation.input.dock';
      id: string;
      inject(sessionId: string): Props;
    }, component: (props: Props) => unknown): () => void;
  };
}

interface ReactExports {
  createElement<Props>(type: string | ((props: Props) => unknown), props: Props | null, ...children: unknown[]): unknown;
  useSyncExternalStore<T>(subscribe: Observable<T>['subscribe'], getSnapshot: () => T): T;
  useState<T>(initial: () => T): [T, (value: T) => void];
  useMemo<T>(calculate: () => T, dependencies: readonly unknown[]): T;
  useRef<T>(initial: T): { current: T };
  useEffect(effect: () => void | (() => void), dependencies: readonly unknown[]): void;
}

declare global {
  interface Window {
    __ModuleLoader__: {
      load(module: {
        id: string;
        factory(loadModule: (module: 'react') => ReactExports): {
          inject: string[];
          apply(ctx: ClientContext): void;
        };
      }): void;
    };
  }
}
