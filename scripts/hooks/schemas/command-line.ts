const commandArguments = (): string[] => process.argv.slice(2);

export type CommitMessageCommand =
  | { readonly kind: 'range'; readonly revision: string }
  | { readonly kind: 'message'; readonly text: string }
  | { readonly kind: 'file'; readonly path: string }
  | { readonly kind: 'usage' };

export function commitMessageCommand(): CommitMessageCommand {
  const [option, value] = commandArguments();
  if (option === '--range' && value !== undefined) return { kind: 'range', revision: value };
  if (option === '--message' && value !== undefined) return { kind: 'message', text: value };
  if (option === undefined) return { kind: 'usage' };
  return { kind: 'file', path: option };
}

const TDD_GATE_COMMANDS = ['pre', 'post', 'table'] as const;

export type TddGateCommand = (typeof TDD_GATE_COMMANDS)[number] | 'usage';

export function tddGateCommand(): TddGateCommand {
  const [first] = commandArguments();
  return TDD_GATE_COMMANDS.find(command => command === first) ?? 'usage';
}

export const pushRemote = (): string => commandArguments()[0] ?? 'origin';
