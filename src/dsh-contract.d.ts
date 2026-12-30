// The DSH v0.3.0-rc.5 plugin interfaces used by Whale Express.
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
  readonly draft?: string;
  readonly draftRev?: number;
  readonly phase: 'plain' | 'adjudicating' | 'claimed' | 'submitting' | 'sending';
}

interface EffectScope {
  effect(start: () => () => void): () => void;
}

type RemoteResult<T> = { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: { readonly code: string } };
type AcceptedCommand = RemoteResult<{ readonly accepted: true }>;

export interface SessionBinding {
  readonly ctx: EffectScope;
  readonly session: Observable<SessionSnapshot> & {
    readonly sessionId: string;
    cancel(): Promise<{ readonly ok: true; readonly value: { readonly accepted: true } } | { readonly ok: false }>;
    readonly projections: {
      faceOf(key: 'inbox'): Observable<Inbox | undefined>;
      faceOf(key: 'subagentCatalog'): Observable<readonly SubagentCatalogEntry[] | undefined>;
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
  readonly source: { readonly kind: string; readonly rpcId?: string; readonly clientTimeZone?: string };
  readonly content: readonly { readonly type: string; readonly text?: string }[];
}

export type InboxTarget = 'next-turn' | 'next-step';
export type Inbox = Readonly<Record<InboxTarget, readonly InboxMessage[]>>;

export interface QueueSelection {
  readonly id: string;
  readonly target: InboxTarget;
  readonly index: number;
  readonly afterSeq: number;
  readonly parts?: readonly string[];
  readonly above?: string;
  readonly below?: string;
}

export type MergeSelection = QueueSelection & { readonly parts: readonly string[] };

export interface MergeConflict {
  readonly id: string;
  readonly kind: 'missing' | 'target' | 'position' | 'content' | 'revision';
}

export type QueueAction = { readonly kind: 'edit'; readonly text: string }
  | { readonly kind: 'remove' }
  | { readonly kind: 'move'; readonly direction: 'above' | 'below' };

export type QueueRequest = { readonly sessionId: string } & (
  { readonly kind: 'capabilities' }
  | { readonly kind: 'mutate'; readonly selection: QueueSelection; readonly action: QueueAction }
  | { readonly kind: 'prepare-merge'; readonly selections: readonly MergeSelection[]; readonly text: string }
  | { readonly kind: 'merge'; readonly permit: string }
  | { readonly kind: 'urgent'; readonly requestId: string; readonly text: string; readonly mode: 'urgent' | 'queue'; readonly queueRevision: number; readonly turnStart: number | null; readonly timeZone: string }
  | { readonly kind: 'merge-status'; readonly permit: string; readonly afterSeq: number; readonly spanVerified: boolean; readonly selections: readonly MergeSelection[]; readonly text: string }
);

export type QueueResult = { readonly kind: 'capabilities'; readonly edit: boolean; readonly reorder: boolean }
  | { readonly kind: 'applied' | 'changed' | 'missing' | 'unknown' | 'unavailable' | 'invalid' }
  | { readonly kind: 'merge-ready'; readonly permit: string; readonly afterSeq: number; readonly spanVerified: boolean }
  | { readonly kind: 'merge-applied' | 'merge-not-applied' | 'urgent-accepted' | 'urgent-stale' | 'urgent-recheck' }
  | { readonly kind: 'merge-conflict'; readonly conflicts: readonly MergeConflict[] }
  | { readonly kind: 'merge-manual'; readonly reason: 'queues' | 'span' | 'unsupported' | 'snapshot' };

type RpcResult = { readonly ok: true; readonly value: unknown } | { readonly ok: false };

export interface HostAgent {
  readonly status: string;
  followup(message: InboxMessage & { readonly role: 'user' }): void;
  cancel(cause: { kind: 'user' }, options: { keepInbox: true }): void;
  runMaintenance<T>(task: (signal: AbortSignal) => Promise<T>): Promise<T>;
  readonly session: {
    readonly header: { readonly origin?: string };
    readonly seq: number;
    readonly inheritedEventCount: number;
    readEvents(from: number, to: number): Promise<readonly SessionEvent[]>;
  };
  readonly inbox: {
    readonly nextTurn: readonly InboxMessage[];
    readonly nextStep: readonly InboxMessage[];
    splice?(target: InboxTarget, start: number, removeCount: number, inserted: InboxMessage[]): InboxMessage[];
  };
}

export interface HostContext {
  readonly agents: { get(sessionId: string): HostAgent | undefined };
  readonly sessions?: { flush(session: HostAgent['session']): Promise<boolean> };
  readonly storageDomain?: {
    open(spec: typeof import('./urgent-staging').stagingDomain): Promise<{
      table(name: 'operations'): import('./urgent-staging').StagingTable;
      close(): Promise<void>;
    }>;
  };
  readonly sessionController: {
    resolveAgent(sessionId: string): Promise<{ agent: HostAgent } | { error: unknown }>;
    updateQueue(request: {
      sessionId: string;
      itemId: string;
      action: { kind: 'edit'; content: { type: 'text'; text: string }[] } | { kind: 'remove' };
    }): Promise<{ accepted: true }>;
  };
  readonly connection: { readonly rpc: {
    handle(channel: '/whale-express', handler: (
      endpoint: string, payload: unknown, signal: AbortSignal, peer: { readonly principal: { readonly kind: string } },
    ) => Promise<{ ok: true; value: QueueResult }>): () => Promise<void>;
    handle(channel: '/whale-express-staging', handler: (
      endpoint: string, payload: unknown, signal: AbortSignal, peer: { readonly principal: { readonly kind: string } },
    ) => Promise<{ ok: true; value: import('./urgent-staging').StagingResult }>): () => Promise<void>;
  } };
  effect(start: () => () => Promise<void>): void;
  inject(names: string[], callback: (context: HostContext) => void): void;
}

export interface SessionEvent {
  readonly type: string;
  readonly seq: number;
  readonly time: number;
  readonly surfaceOp?: string;
  readonly sourceEventSeqs?: readonly number[];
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
    readonly callId?: string;
    readonly name?: string;
    readonly chunk?: ModelChunk;
    readonly attemptId?: string;
    readonly meta?: { readonly operation?: unknown; readonly path?: unknown; readonly diffs?: unknown };
    readonly inserted?: readonly InboxMessage[];
    readonly stream?: readonly StreamRecord[];
    readonly message?: {
      readonly content?: readonly { readonly type: string; readonly text?: string; readonly name?: string }[];
      readonly toolCallId?: string;
      readonly isError?: boolean;
    };
    readonly interrupted?: boolean;
  };
}

type SessionEventEntry = { readonly type: 'event' | 'transient'; readonly event: SessionEvent };

interface SessionEventWindow {
  readonly hasMore: boolean;
  readonly entries: readonly SessionEventEntry[];
  readonly change: { readonly kind: 'replace' | 'prepend' | 'append'; readonly entries: readonly SessionEventEntry[] }
    | { readonly kind: 'settle-assistant'; readonly attemptId?: string; readonly entry?: SessionEventEntry };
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

interface FollowProjections {
  readonly values: {
    readonly subagent?: { readonly seq: number } | null;
    readonly subagentTiming?: {
      readonly active?: { readonly since: number };
      readonly lastTurnCompleted?: boolean;
      readonly lastTurnEndedAt?: number;
    };
  };
}

type FollowFrame =
  | { readonly type: 'snapshot'; readonly hasMore: boolean; readonly records: readonly { readonly event: SessionEvent }[];
    readonly projections: FollowProjections;
    readonly assistantStream?: { readonly activeAttempt?: AttemptOpening & { readonly stream: readonly StreamRecord[] } } }
  | { readonly type: 'event'; readonly event: SessionEvent }
  | { readonly type: 'assistant-stream'; readonly frame: AttemptFrame };

interface SubagentAddress {
  readonly kind: 'subagent';
  readonly parentSessionId: string;
  readonly childSessionId: string;
  readonly mode: 'one-shot' | 'continuable' | 'unknown';
}

export type SessionAddress = { readonly kind: 'session'; readonly sessionId: string } | SubagentAddress;

export interface SubagentCatalogEntry {
  readonly id: string;
  readonly mode: SubagentAddress['mode'] | 'external';
  readonly label?: string;
  readonly name?: string;
}

export interface JobRow {
  readonly id: string;
  readonly label: string;
  readonly owner?: string;
  readonly status: 'running' | 'stopping' | 'completed' | 'killed' | 'failed';
}

export type TaskAction = 'session/follow' | 'session/cancel' | 'session/projections' | 'job/list' | 'job/kill' | 'subagents/interruptByUser';

export interface ClientContext extends EffectScope {
  readonly uiWorkspace: { openSession(sessionId: string): void };
  on(event: 'connection/reset', listener: () => void): () => void;
  readonly sessions: { binding(id: string): SessionBinding | undefined };
  readonly uiSession: {
    whenAccess(sessionId: string, action: TaskAction, callback: () => () => void): () => void;
  };
  readonly connection: {
    readonly state: Observable<'connected' | 'connecting' | 'disconnected' | undefined>;
    readonly generation: Observable<{ readonly id: number } | undefined>;
    readonly rpc: {
      call(channel: '/whale-express', endpoint: 'queue', payload: QueueRequest, signal: AbortSignal): Promise<RpcResult>;
      call(channel: '/whale-express-staging', endpoint: 'staging', payload: import('./urgent-staging').StagingRequest,
        signal: AbortSignal): Promise<{ readonly ok: true; readonly value: import('./urgent-staging').StagingResult } | { readonly ok: false }>;
    };
  };
  readonly remote: {
    readonly job: {
      list(request: { readonly sessionId: string }, signal: AbortSignal): AsyncIterable<{ readonly type: 'rows'; readonly jobs: readonly JobRow[] }>;
      kill(request: { readonly sessionId: string; readonly jobId: string }): Promise<RemoteResult<{ readonly outcome: 'requested' | 'already-finished' }>>;
    };
    readonly subagents: { interruptByUser(childSessionId: string): Promise<AcceptedCommand> };
    readonly session: {
      projections(request: { readonly sessionId: string }, signal: AbortSignal): Promise<
        | { readonly ok: false }
        | { readonly ok: true; readonly value: null
          | { readonly kind: 'migration-required' }
          | { readonly kind: 'sequenced'; readonly asOfSeq: number; readonly values: { readonly inbox?: Inbox } } }
      >;
      follow(request: {
        readonly address: SessionAddress;
        readonly assistantStream?: true;
        readonly maxMessages: number;
        readonly turnWindow: { readonly minMessages: number; readonly minTurns: number };
      }, signal: AbortSignal): AsyncIterable<FollowFrame>;
    };
  };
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
  useMemo<T>(factory: () => T, dependencies: readonly unknown[]): T;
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
