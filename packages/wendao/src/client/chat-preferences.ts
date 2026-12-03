import { workspaceAction } from './workspace-action.ts';
import type { Context } from '@deepseek-ai/cordis';
import type { SessionId } from '@deepseek-ai/dsh-session/types';

export type ChatAppearance = 'custom' | 'dsh';
type Preference = {
  enabled: boolean;
  style: ChatAppearance;
  saving: boolean;
  error: boolean;
};
const initial: Preference = {
  enabled: false,
  style: 'custom',
  saving: false,
  error: false,
};

// All controls for the same workspace observe one snapshot, including an in-flight save.
export function chatPreferences(ctx: Context) {
  const values = new Map<string, Preference>();
  const pendingReads = new Map<string, Promise<void>>();
  const listeners = new Set<() => void>();
  const snapshot = (id?: string) => (id && values.get(id)) || initial;
  function publish(id: string, value: Preference) {
    values.set(id, value);
    for (const notify of listeners) notify();
  }
  async function request(
    session: SessionId,
    id: string,
    style?: ChatAppearance,
  ): Promise<Preference> {
    const text = await workspaceAction(ctx, session, style ? 'set_chat_style' : 'chat_context', style ? {style} : {}, id);
    const data = JSON.parse(text);
    if (
      data.workspace !== id ||
      (data.style !== 'custom' && data.style !== 'dsh')
    )
      throw Error('Invalid chat preference');
    return {
      enabled: data.enabled === true,
      style: data.style,
      saving: false,
      error: false,
    };
  }
  return {
    snapshot,
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    refresh(session: SessionId, id: string) {
      if (pendingReads.has(id) || snapshot(id).saving) return;
      const read = request(session, id)
        .then((value) => {
          if (pendingReads.get(id) === read) publish(id, value);
        })
        .catch(() => {
          /* Keep the last known preference if the host is reconnecting. */
        })
        .finally(() => {
          if (pendingReads.get(id) === read) pendingReads.delete(id);
        });
      pendingReads.set(id, read);
    },
    async save(session: SessionId, id: string, style: ChatAppearance) {
      const previous = snapshot(id);
      if (previous.saving || previous.style === style) return;
      pendingReads.delete(id);
      publish(id, { ...previous, saving: true, error: false });
      try {
        publish(id, await request(session, id, style));
      } catch {
        publish(id, { ...previous, saving: false, error: true });
      }
    },
  };
}
