import { WebtopError, type FailureKind } from '../webtop/bridge.ts';

/** Tracks whether the SmartSchool page is loaded, so calls wait for it, but never forever. */
export class PageGate {
  private state: 'loading' | 'ready' | FailureKind = 'loading';
  private waiting: (() => void)[] = [];
  private readonly reloadPage: () => void;
  private readonly timeoutMs: number;

  constructor(reloadPage: () => void, timeoutMs = 30_000) {
    this.reloadPage = reloadPage;
    this.timeoutMs = timeoutMs;
  }

  loading(): void {
    this.state = 'loading';
  }
  loaded(): void {
    // A failed page also reports "loaded"; the failure wins until the next load starts.
    if (this.state === 'loading') this.settle('ready');
  }
  failed(kind: FailureKind): void {
    this.settle(kind);
  }
  reload(): void {
    this.state = 'loading';
    this.reloadPage();
  }

  async ready(): Promise<void> {
    if (this.state !== 'ready' && this.state !== 'loading') this.reload();
    if (this.state === 'loading') {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          if (this.state === 'loading') this.settle('timeout');
          resolve();
        }, this.timeoutMs);
        this.waiting.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    const now = this.state as 'loading' | 'ready' | FailureKind;
    if (now !== 'ready') throw new WebtopError(now === 'loading' ? 'timeout' : now);
  }

  private settle(state: 'ready' | FailureKind): void {
    this.state = state;
    const waiting = this.waiting;
    this.waiting = [];
    waiting.forEach((w) => w());
  }
}
