import type { Context } from '@deepseek-ai/cordis';
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots';
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client';
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import { useEffect, useSyncExternalStore } from 'react';
import {
  ChatControls,
  SuggestionDock,
  ToolCard,
  toolLabels,
} from './chat-parts.tsx';
import { chatPreferences, type ChatAppearance } from './chat-preferences.ts';
import { suggestionTool } from '../suggestion-types.ts';
import { chatStyle } from './chat-style.ts';

type DockProps = PropsRuntime<'conversation.input.dock'>;
type HeaderProps = PropsRuntime<'conversation.session.header.actions'>;

export function mountChat(ctx: Context) {
  const subscribeLocale = (notify: () => void) => ctx.locale.subscribe(notify);
  const isEnglish = () => !ctx.locale.getSnapshot().active.startsWith('zh');
  const useEnglish = () => useSyncExternalStore(subscribeLocale, isEnglish);
  const preferences = chatPreferences(ctx);
  function useWorkspace({
    sessionId,
    useWorkspaces,
  }: Pick<DockProps, 'sessionId' | 'useWorkspaces'>) {
    const workspace = useWorkspaces((state) =>
      state.items.find((w) => w.sessionIds.includes(sessionId)),
    );
    const id = workspace?.workspaceId;
    const value = useSyncExternalStore(preferences.subscribe, () =>
      preferences.snapshot(id),
    );
    const named = /问道|wendao/i.test(
      [
        workspace?.title,
        workspace?.path.split(/[\\/]/).filter(Boolean).at(-1),
      ].join(' '),
    );
    useEffect(() => {
      if (!id) return;
      const refresh = () => preferences.refresh(sessionId, id);
      refresh();
      window.addEventListener('focus', refresh);
      return () => window.removeEventListener('focus', refresh);
    }, [sessionId, id]);
    return {
      ...value,
      enabled: !!id && (named || value.enabled),
      select: (style: ChatAppearance) => {
        if (id) void preferences.save(sessionId, id, style);
      },
    };
  }

  // The host dispatches tool renderers by name for the entire client window.
  // Yield these keys to its built-in rows when the foreground chat uses the DSH appearance.
  const customDocks = new Set<symbol>();
  const toolListeners = new Set<() => void>();
  function trackCustomDock() {
    const key = Symbol();
    customDocks.add(key);
    for (const notify of toolListeners) notify();
    return () => {
      customDocks.delete(key);
      for (const notify of toolListeners) notify();
    };
  }
  function openBuild(session: SessionId) {
    ctx.sidebarRight.openTabIn(session, 'wendaoBuild', { params: {} });
  }

  function Dock(props: DockProps) {
    const preference = useWorkspace(props);
    const en = useEnglish();
    const foreground = props.useSessions(
      (s) => (s.byId[props.sessionId]?.retainedBy.mainView ?? 0) > 0,
    );
    const custom = preference.enabled && preference.style === 'custom';
    useEffect(() => {
      if (foreground && custom) return trackCustomDock();
    }, [foreground, custom]);
    const suggestions = props.useProjection('wendaoSuggestions');
    const sending =
      props.input.phase === 'sending' ||
      props.session.pendingSubmissions.length > 0;
    return (
      <SuggestionDock
        custom={custom}
        suggestions={sending ? [] : (suggestions ?? [])}
        en={en}
        disabled={props.input.phase !== 'plain'}
        replaceDraft={props.inputActions.setDraft}
      />
    );
  }
  function Controls(host: HeaderProps) {
    const preference = useWorkspace(host);
    const en = useEnglish();
    if (!preference.enabled) return null;
    return (
      <ChatControls
        en={en}
        openBuild={() => openBuild(host.sessionId)}
        {...preference}
      />
    );
  }
  function Tool(props: ToolCallViewProps) {
    const en = useEnglish();
    const { expanded, toggle } = props.useDisclosure();
    const text =
      props.phase === 'result'
        ? props.block.content
            .flatMap((part) => (part.type === 'text' ? [part.text] : []))
            .join('\n')
        : '';
    const args =
      props.phase === 'result'
        ? props.block.call?.argsRaw
        : props.phase === 'start'
          ? props.block.argsRaw
          : undefined;
    return (
      <ToolCard
        name={props.toolName}
        en={en}
        phase={props.phase}
        error={props.phase === 'result' && props.block.isError}
        text={text}
        args={args}
        open={expanded}
        toggle={toggle}
        inspect={props.inspect}
      />
    );
  }
  ctx.effect(() => {
    const style = document.createElement('style');
    style.textContent = chatStyle;
    document.head.append(style);
    return () => style.remove();
  });
  ctx.slots.inject('conversation.session.header.actions', () =>
    ctx.slots.register(
      { name: 'conversation.session.header.actions', id: 'wendao-chat' },
      Controls,
    ),
  );
  ctx.slots.inject('conversation.hero.options', () =>
    ctx.slots.register(
      { name: 'conversation.hero.options', id: 'wendao-appearance' },
      Controls,
    ),
  );
  ctx.slots.inject('conversation.input.dock', () =>
    ctx.slots.register(
      { name: 'conversation.input.dock', id: 'wendao-chat', order: 10 },
      Dock,
    ),
  );
  // The composer dock is the sole presentation for this tool in either appearance.
  ctx.slots.inject('tool.call.toolview', () =>
    ctx.slots.register(
      { name: 'tool.call.toolview', key: suggestionTool },
      () => null,
    ),
  );
  ctx.slots.inject('tool.call.toolview', () => {
    let remove: (() => void)[] = [];
    const refresh = () => {
      if (customDocks.size && !remove.length) {
        remove = Object.keys(toolLabels).map((key) =>
          ctx.slots.register({ name: 'tool.call.toolview', key }, Tool),
        );
        document.body.dataset.wendaoChatStyle = 'custom';
      } else if (!customDocks.size && remove.length) {
        remove.splice(0).forEach((dispose) => dispose());
        delete document.body.dataset.wendaoChatStyle;
      }
    };
    toolListeners.add(refresh);
    refresh();
    return () => {
      toolListeners.delete(refresh);
      remove.forEach((dispose) => dispose());
      delete document.body.dataset.wendaoChatStyle;
    };
  });
}
