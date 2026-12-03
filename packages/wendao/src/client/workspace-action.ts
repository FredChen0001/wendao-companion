import type { Context } from '@deepseek-ai/cordis';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import type {} from '@deepseek-ai/dsh-api-remotes/client';
import type {} from '../ui-remote.ts';

export async function workspaceAction(
  ctx: Context, session: SessionId, name: string, args: Record<string, unknown>, workspaceId?: string,
): Promise<string> {
  const reply = await ctx.remote.wendaoUi.execute(session, JSON.stringify({ name, args, workspace_id: workspaceId }));
  if (!reply.ok) throw reply.error;
  return reply.value;
}
