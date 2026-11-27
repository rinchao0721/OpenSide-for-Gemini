const OFFSCREEN_URL = 'offscreen.html';
const HEARTBEAT_STALE_MS = 60000;

export class OffscreenManager {
  private lastHeartbeatAt: number | null = null;
  private creatingPromise: Promise<void> | null = null;
  private hasCreated = false;

  recordHeartbeat(timestamp: number): void {
    this.lastHeartbeatAt = Number.isFinite(timestamp) ? timestamp : Date.now();
    this.hasCreated = true;
  }

  getLastHeartbeatAt(): number | null {
    return this.lastHeartbeatAt;
  }

  isAlive(): boolean {
    if (this.lastHeartbeatAt !== null) {
      return Date.now() - this.lastHeartbeatAt <= HEARTBEAT_STALE_MS;
    }
    return this.hasCreated;
  }

  async ensureOffscreenDocument(): Promise<void> {
    if (typeof chrome === 'undefined' || !chrome.offscreen?.createDocument) {
      return;
    }

    if (this.creatingPromise) {
      return this.creatingPromise;
    }

    this.creatingPromise = (async () => {
      try {
        if (typeof chrome.runtime?.getContexts === 'function') {
          const getContexts = chrome.runtime.getContexts as unknown as (filter: {
            contextTypes: string[];
          }) => Promise<unknown[]>;
          const contexts = await getContexts({
            contextTypes: ['OFFSCREEN_DOCUMENT']
          });
          if (Array.isArray(contexts) && contexts.length > 0) {
            this.hasCreated = true;
            return;
          }
        }

        await chrome.offscreen.createDocument({
          url: OFFSCREEN_URL,
          reasons: ['BLOBS', 'AUDIO_PLAYBACK'],
          justification: '保持浏览器执行引擎后台心跳活跃，并支持后续 GIF 编码与提示音播放'
        });
        this.hasCreated = true;
        if (this.lastHeartbeatAt === null) {
          this.lastHeartbeatAt = Date.now();
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('Only a single offscreen')) {
          this.hasCreated = true;
        }
      } finally {
        this.creatingPromise = null;
      }
    })();

    return this.creatingPromise;
  }
}

export const offscreenManager = new OffscreenManager();
