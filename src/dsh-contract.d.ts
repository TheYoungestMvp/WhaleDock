// The read-only subset used from DSH v0.3.0-rc.5's browser plugin contract.
export interface Observable<T> {
  getSnapshot(): T;
  subscribe(listener: () => void): () => void;
}

export interface PendingSubmission {
  readonly requestId: string;
  readonly placement: 'transcript' | 'queued' | 'steering';
}

export interface SessionSnapshot {
  readonly pendingSubmissions: readonly PendingSubmission[];
  readonly awaitingFirstTurn: boolean;
  readonly running: boolean;
  readonly subagent?: { readonly address: SubagentAddress } | null;
}

export interface InputState {
  readonly phase: 'plain' | 'adjudicating' | 'claimed' | 'submitting' | 'sending';
}

interface EffectScope {
  effect(start: () => () => void): () => void;
}

export interface SessionBinding {
  readonly ctx: EffectScope;
  readonly session: Observable<SessionSnapshot>;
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

interface MessageIdentity {
  readonly source: { readonly kind: string; readonly rpcId?: string };
}

export interface SessionEvent {
  readonly type: string;
  readonly seq: number;
  readonly time: number;
  readonly surfaceOp?: string;
  readonly data: {
    readonly id?: string;
    readonly inherited?: boolean;
    readonly turn?: number;
    readonly step?: number;
    readonly source?: MessageIdentity['source'];
    readonly inserted?: readonly MessageIdentity[];
    readonly stream?: readonly StreamRecord[];
    readonly message?: { readonly content?: readonly { readonly type: string; readonly text?: string; readonly name?: string }[] };
    readonly interrupted?: boolean;
  };
}

type SessionEventEntry = { readonly type: 'event' | 'transient'; readonly event: SessionEvent };

interface SessionEventWindow {
  readonly entries: readonly SessionEventEntry[];
  readonly change:
    | { readonly kind: 'replace' | 'prepend' | 'append'; readonly entries: readonly SessionEventEntry[] }
    | { readonly kind: 'settle-assistant' };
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
  readonly remote: { readonly session: {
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
  createElement(type: string, props: Record<string, unknown> | null, ...children: unknown[]): unknown;
  createElement<Props>(type: (props: Props) => unknown, props: Props & { key?: string | number }): unknown;
  useEffect(effect: () => void | (() => void), dependencies: readonly unknown[]): void;
  useLayoutEffect(effect: () => void | (() => void), dependencies: readonly unknown[]): void;
  useId(): string;
  useRef<T>(initial: T): { current: T };
  useState<T>(initial: () => T): [T, (value: T | ((previous: T) => T)) => void];
  useSyncExternalStore<T>(subscribe: Observable<T>['subscribe'], getSnapshot: () => T): T;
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
