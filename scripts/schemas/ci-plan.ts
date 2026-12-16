export interface CiPlanEnvironment {
  readonly event: string;
  readonly base: string | undefined;
  readonly head: string;
  readonly githubOutput: string | undefined;
}

export function ciPlanEnvironment(): CiPlanEnvironment {
  const event = process.env['EVENT_NAME'] ?? 'workflow_dispatch';
  return {
    event,
    base: event === 'pull_request' ? process.env['PR_BASE'] : process.env['PUSH_BEFORE'],
    head: process.env['HEAD_SHA'] ?? 'HEAD',
    githubOutput: process.env['GITHUB_OUTPUT'],
  };
}
