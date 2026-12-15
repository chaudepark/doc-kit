import { readRepoText } from './release-repo.ts';

const JOB_HEADER = /^ {2}([a-z][\w-]*):\n/m;

export const releaseWorkflow = (): string => readRepoText('.github/workflows/release.yml');

export function releaseJobs(): Record<string, string> {
  const workflow = releaseWorkflow();
  const jobsAt = workflow.indexOf('\njobs:\n');
  if (jobsAt === -1) throw new Error('release.yml has no jobs: section');
  const parts = workflow.slice(jobsAt).split(JOB_HEADER).slice(1);
  const jobs: Record<string, string> = {};
  for (let i = 0; i + 1 < parts.length; i += 2) jobs[parts[i] ?? ''] = parts[i + 1] ?? '';
  return jobs;
}
