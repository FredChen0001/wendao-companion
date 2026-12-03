import type { SessionProjectionSummaryExcluded } from '@deepseek-ai/dsh-session-projection/types';

export const suggestionTool = 'wendao_suggest';
export interface Suggestion {
  label: string;
  prompt: string;
}

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    wendaoSuggestions: SessionProjectionSummaryExcluded<Suggestion[]>;
  }
}
