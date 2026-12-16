import { listOf, liveRecord, textOf, textsOf } from './schemas/studio-values.ts';
import { withStudio } from './studio-dom.ts';

export interface StudioCommand {
  readonly id: string;
  readonly label: unknown;
  readonly keys: readonly string[];
  readonly menu: boolean;
}

export const TOGGLE = 'view-mode-toggle';
export const TOGGLE_LABEL = '表示：プレビューと分割を切替';

export async function studioCommandTable(): Promise<StudioCommand[]> {
  return withStudio({ languages: ['ja-JP'] }, ({ binding, call }) => listOf(binding('COMMANDS'), 'COMMANDS').map(command => {
    const fields = liveRecord(command, 'a command');
    return structuredClone({ id: textOf(fields['id'], 'a command id'), label: call('commandLabel', command), keys: textsOf(fields['keys'] || [], 'command keys'), menu: Boolean(fields['menu']) });
  }));
}

