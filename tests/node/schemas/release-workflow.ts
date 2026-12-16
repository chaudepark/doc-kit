import { readRepoText } from './release-repo.ts';
import { type Workflow, parseWorkflow } from './repository-workflows.ts';

export const releaseWorkflow = (): string => readRepoText('.github/workflows/release.yml');

export const releaseWorkflowFile = (): Workflow => parseWorkflow(releaseWorkflow());
