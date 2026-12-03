import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type {} from '@deepseek-ai/dsh-workspace';

export function workspaceOf(ctx: Context, agent?: Agent) {
  const workspaces = ctx.workspaceRegistry.list();
  const seen = new Set<string>();
  while (agent && !seen.has(agent.session.id)) {
    const session = agent.session;
    seen.add(session.id);
    const workspace = workspaces.find(w => w.sessionIds.includes(session.id));
    if (workspace) return workspace;
    const parent = session.header.parentSession;
    if (session.header.origin !== 'subagent' || !parent) return;
    const owner = workspaces.find(w => w.sessionIds.includes(parent));
    if (owner) return owner;
    agent = ctx.agents.list().find(candidate => candidate.session.id === parent);
  }
}
