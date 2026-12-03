import type { Context } from '@deepseek-ai/cordis';
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection';
import type {} from '@deepseek-ai/dsh-tool-executor-ptc/types';
import {
  ToolArgsError,
  ToolContextUnavailableError,
  type ToolDefinition,
} from '@deepseek-ai/dsh-tools';
import { z } from 'zod';
import { suggestionTool, type Suggestion } from './suggestion-types.ts';
import { workspaceOf } from './workspace.ts';

const suggestions = z
  .array(
    z.strictObject({
      label: z
        .string()
        .trim()
        .min(1)
        .max(48)
        .describe('Short action label in the user’s language.'),
      prompt: z
        .string()
        .trim()
        .min(1)
        .max(500)
        .describe(
          'Complete editable follow-up question in the user’s voice, carrying the known context.',
        ),
    }),
  )
  .max(2);
const payload = z.strictObject({ suggestions });
const presentation = z.object({ wendaoSuggestionRow: payload });

// Drafts can be replayed after a workspace moves. Keep file references portable.
function suggestionProblem({ label, prompt }: Suggestion): string | undefined {
  const text = label + '\n' + prompt;
  const tradeFiles =
    /trade[-_ ]?(?:data|cache|catalog)|(?:交易|市集)(?:数据)?缓存/i;
  const fileMaintenance =
    /复制|拷贝|归档|迁移|备份|搬运|打包|copy|archive|back\s?up|migrate/i;
  if (tradeFiles.test(text) && fileMaintenance.test(text))
    return 'trade-data is the plugin’s bundled lookup catalog. Suggest a player-facing feature such as searching listings instead.';

  const driveOrShare = /\b[a-z]:[\\/]|\\\\|file:\/\//i;
  const rootedPath =
    /(?:^|[\s(`"'“‘《=：]|保存到|写入|导出到|复制到|存到|放到|目录下)[/\\](?=\S)/m;
  const parentOrHome = /(?:^|[^\w.])(?:\.\.|~)[/\\]/m;
  const environmentPath = /%[\w()]+%[/\\]|\$(?:env:\w+|\{\w+\}|\w+)[/\\]/i;
  if (
    [driveOrShare, rootedPath, parentOrHome, environmentPath].some((pattern) =>
      pattern.test(text),
    )
  )
    return 'Refer to the current DSH workspace and use a workspace-relative destination. Resolve the actual root with wendao_status.workspace_path when executing a requested save.';
}

const stateSchema = z.object({
  turn: z.number().int().nullable(),
  accepting: z.boolean(),
  roots: z.array(z.string()),
  suggestions,
});
type State = z.infer<typeof stateSchema>;
const empty = (): State => ({
  turn: null,
  accepting: false,
  roots: [],
  suggestions: [],
});

function withResult(state: State, meta: unknown): State {
  const parsed = presentation.safeParse(meta);
  if (!parsed.success) return state;
  const valid = parsed.data.wendaoSuggestionRow.suggestions.filter(
    (item) => !suggestionProblem(item),
  );
  return { ...state, suggestions: valid };
}

// Fold the successful calls from each session's own log, including replay.
// In-flight roots belong to the current user input and are dropped at each new question.
const projection = {
  key: 'wendaoSuggestions',
  stateVersion: 2,
  stateSchema,
  init: empty,
  wire: {
    viewSchema: suggestions,
    view: (state) => state.suggestions,
    summary: false,
  },
  apply(state, event) {
    switch (event.type) {
      case 'turn/start':
        return { ...empty(), turn: event.data.turn, accepting: true };
      case 'agent/inbox/spliced':
        if (
          !event.data.inserted.some(
            (message) =>
              message.source.kind === 'user' && message.content.length,
          )
        )
          return state;
        return { ...empty(), turn: state.turn };
      case 'user/message':
        if (event.data.source.kind !== 'user') return state;
        return { ...empty(), turn: state.turn, accepting: true };
      case 'turn/end':
        return state.turn === event.data.turn
          ? { ...state, accepting: false, roots: [] }
          : state;
      case 'tool/call': {
        const { turn, name, callId } = event.data;
        if (
          !state.accepting ||
          turn !== state.turn ||
          (name !== suggestionTool && name !== 'run_code')
        )
          return state;
        return { ...state, roots: [...state.roots, callId] };
      }
      case 'tool/ptc-dispatch': {
        const { name, isError, rootCallId, meta } = event.data;
        if (
          name !== suggestionTool ||
          isError ||
          !state.roots.includes(rootCallId)
        )
          return state;
        return withResult(state, meta);
      }
      case 'tool/result': {
        const { message, turn, meta } = event.data;
        if (turn !== state.turn || !state.roots.includes(message.source.callId))
          return state;
        const next = {
          ...state,
          roots: state.roots.filter((id) => id !== message.source.callId),
        };
        return message.isError ? next : withResult(next, meta);
      }
      default:
        return state;
    }
  },
} satisfies ProjectionDefinition<'wendaoSuggestions', State>;

export async function registerSuggestions(ctx: Context) {
  await ctx.sessionProjections.register<'wendaoSuggestions', State>(projection);
  const schema = { ...z.toJSONSchema(payload), type: 'object' } as const;
  const definition: ToolDefinition = {
    name: suggestionTool,
    description:
      'Update only the optional follow-up buttons above this conversation’s input. Help the user discover a relevant Wendao feature in the course of answering their current PoE question. Usually supply one useful next step; at most two distinct choices. Examples: after importing a build, offer to analyse that slot; after finding a defensive weakness, offer to search trade for a specific upgrade; after a price check, offer to find listings for that item in the known league and realm. Use only known facts and available capabilities. For a requested file save, refer to the current workspace and use a relative destination. Resolve its root at execution time from wendao_status.workspace_path. Never invent a local directory. The bundled trade-data catalog is read-only; skip repository maintenance or cache archiving. Button clicks put the question in the draft for editing. Each call replaces all buttons; an empty list clears them. Skip simple translations, completed questions without a useful follow-up, repeated suggestions, and requests for just an answer. Answer the user normally; keep suggestions and acknowledgements out of the reply.',
    parameters: schema as ToolDefinition['parameters'],
    output: {
      schema: { type: 'object' },
      render: () => [{ type: 'text', text: 'OK' }],
      presentationMeta: (_args, value) => ({ wendaoSuggestionRow: value }),
    },
    async execute(raw, execution) {
      if (!workspaceOf(ctx, execution.agent))
        throw new ToolContextUnavailableError('请选择已绑定的 DSH 工作区');
      const parsed = payload.safeParse(raw);
      if (!parsed.success)
        throw new ToolArgsError(
          parsed.error.issues.map(
            (issue) => issue.path.join('.') + ' ' + issue.message,
          ),
        );
      for (const item of parsed.data.suggestions) {
        const problem = suggestionProblem(item);
        if (problem) throw new ToolArgsError([problem]);
      }
      return parsed.data;
    },
  };
  ctx.tools.register(definition);
}
