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
}

export interface ClientContext extends EffectScope {
  readonly sessions: { binding(id: string): SessionBinding | undefined };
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
  useEffect(effect: () => () => void, dependencies: readonly unknown[]): void;
  useId(): string;
  useState<T>(initial: () => T): [T, (value: T) => void];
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
