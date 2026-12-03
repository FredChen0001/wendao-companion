import type { RemoteResult, TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import { string } from 'zod/mini';

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface TypertRemoteNamespaceMap {
    wendaoUi: {
      execute(session: SessionId, request: string, signal?: AbortSignal): Promise<RemoteResult<string>>;
    };
  }
}

// DSH resolves the authenticated session's Agent before calling the host method.
const sessionCodec = { mode: 'strict', typeSymbol: '@deepseek-ai/dsh-session/types#SessionId', create: () => string() } as const;
const textCodec = { mode: 'strict', typeSymbol: 'string', create: () => string() } as const;
export const uiRemote: TypertRemoteContribution = {
  package: 'dsh-plugin-wendao',
  descriptors: [{
    id: 'dsh-plugin-wendao#wendaoUi/execute',
    service: 'wendaoUi', namespace: 'wendaoUi', method: 'execute', invocation: { kind: 'direct' },
    parameters: [
      { name: 'agent', wire: 'agentId', source: 'lookup', lookup: 'agent', codec: sessionCodec },
      { name: 'request', wire: 'request', source: 'json', codec: textCodec },
    ],
    cancellation: { parameter: 'signal' }, result: textCodec,
  }],
};
