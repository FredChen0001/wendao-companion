import type { ISessions, SessionBinding, SessionEventWindow, SessionListState } from "@deepseek-ai/dsh-api-session-controller/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";

export type BuildView = { session: SessionId; slot?: number; text: string; error: boolean };
const reads = new Set(["build_read_tool", "build_details_tool", "build_passive_tree_tool"]);

/** Listen to live calls in the foreground conversation. Loading history must never navigate. */
export function watchBuildReads(sessions: ISessions, show: (view: BuildView) => void) {
  let current: SessionBinding | undefined;
  let detach = () => {};
  function follow() {
    const list: SessionListState = sessions.list.getSnapshot();
    const row = Object.values(list.byId)
      .find(s => !s.origin && (s.retainedBy.mainView ?? 0) > 0);
    const binding = row && sessions.binding(row.id);
    if (binding === current) return;
    detach();
    current = binding;
    if (!binding) return;
    const pending = new Map<string, number | "overview">();
    detach = binding.eventSource.subscribe(() => {
      const { change }: SessionEventWindow = binding.eventSource.getSnapshot();
      if (change.kind === "replace") pending.clear();
      if (change.kind !== "append") return;
      for (const { event } of change.entries) {
        if (event.type === "tool/call" && reads.has(event.data.name)) {
          try {
            const args = JSON.parse(event.data.arguments);
            if (event.data.name === "build_read_tool" && args.action === "list") {
              pending.set(String(event.data.callId), "overview");
              continue;
            }
            if (args.action && args.action !== "read") continue;
            const slot = args.slot ?? 1;
            if (Number.isInteger(slot) && slot >= 1 && slot <= 5) pending.set(String(event.data.callId), slot);
          } catch { /* Incomplete arguments do not identify a valid build read. */ }
        } else if (event.type === "tool/result") {
          const message = event.data.message;
          const id = String(message.source.callId);
          const slot = pending.get(id);
          if (!slot) continue;
          pending.delete(id);
          const text = message.content.flatMap((block: { type: string; text?: string }) => block.type === "text" && block.text ? [block.text] : []).join("\n");
          show({ session: binding.sessionId, slot: slot === "overview" ? undefined : slot, text, error: message.isError === true });
        }
      }
    });
  }
  const unlist = sessions.list.subscribe(follow);
  follow();
  return () => { unlist(); detach(); };
}
