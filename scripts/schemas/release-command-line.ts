import { parseArgs } from 'node:util';
import { commandArguments, parsedArguments } from './command-line.ts';

export interface ReleaseFlags {
  readonly dryRun: boolean;
  readonly sinceRev: string | undefined;
  readonly allowBranch: boolean;
  readonly skipFetch: boolean;
  readonly skipCi: boolean;
  readonly notes: boolean;
  readonly checkTag: boolean;
  readonly promoteStable: boolean;
}

export type ReleaseCommandLine =
  | { readonly kind: 'help' }
  | { readonly kind: 'usage'; readonly message: string }
  | { readonly kind: 'release'; readonly version: string; readonly flags: ReleaseFlags };

const releaseArguments = (argv: readonly string[]) =>
  parseArgs({
    args: [...argv],
    options: {
      help: { type: 'boolean', short: 'h' },
      'dry-run': { type: 'boolean' },
      since: { type: 'string' },
      'allow-branch': { type: 'boolean' },
      'skip-fetch': { type: 'boolean' },
      'skip-ci': { type: 'boolean' },
      notes: { type: 'boolean' },
      'check-tag': { type: 'boolean' },
      'promote-stable': { type: 'boolean' },
    },
    allowPositionals: true,
  });

type ReleaseArguments = ReturnType<typeof releaseArguments>;

const releaseFlags = ({ values }: ReleaseArguments): ReleaseFlags => ({
  dryRun: values['dry-run'] ?? false,
  sinceRev: values.since,
  allowBranch: values['allow-branch'] ?? false,
  skipFetch: values['skip-fetch'] ?? false,
  skipCi: values['skip-ci'] ?? false,
  notes: values.notes ?? false,
  checkTag: values['check-tag'] ?? false,
  promoteStable: values['promote-stable'] ?? false,
});

function releaseCommand(parsed: ReleaseArguments): ReleaseCommandLine {
  const [version, ...extra] = parsed.positionals;
  if (parsed.values.help) return { kind: 'help' };
  if (version === undefined) return { kind: 'usage', message: 'the following arguments are required: version' };
  if (extra.length > 0) return { kind: 'usage', message: `unrecognized arguments: ${extra.join(' ')}` };
  return { kind: 'release', version, flags: releaseFlags(parsed) };
}

export function releaseCommandLine(argv: readonly string[] = commandArguments()): ReleaseCommandLine {
  const parsed = parsedArguments(() => releaseArguments(argv));
  return parsed.ok ? releaseCommand(parsed.parsed) : { kind: 'usage', message: parsed.message };
}
