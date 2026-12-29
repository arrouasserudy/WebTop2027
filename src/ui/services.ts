import Storage from 'expo-sqlite/kv-store';

import { Controller } from '../state/controller.ts';
import { PageGate } from '../state/pageGate.ts';
import { WebtopApi } from '../webtop/api.ts';
import { WebtopBridge, type SeenCall } from '../webtop/bridge.ts';

const KEY = 'webtop';

/** Set by the WebView's owner. Everything else talks to the page only through the bridge. */
export const page: { inject: (script: string) => void; remount: () => void; onSeen: (c: SeenCall) => void } = {
  inject: () => {},
  remount: () => {},
  onSeen: () => {},
};

export const bridge = new WebtopBridge({
  nonce: `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`,
  inject: (script) => page.inject(script),
  onSeen: (c) => page.onSeen(c),
});

export const gate = new PageGate(() => {
  bridge.abandonAll();
  page.remount();
});

/** Loads the working page, or the login page, which ends any current session. */
export function openPage(which: 'work' | 'login'): void {
  bridge.keepSession = which === 'work';
  gate.reload();
}

export const api = new WebtopApi(bridge);

export const app = new Controller({
  api,
  pageReady: () => gate.ready(),
  store: {
    read: () => Storage.getItemSync(KEY),
    write: (raw) => Storage.setItemSync(KEY, raw),
    clear: () => void Storage.removeItemSync(KEY),
  },
});
