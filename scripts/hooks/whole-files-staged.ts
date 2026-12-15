import { partlyStagedPaths, reportPaths } from './working-tree.ts';

const HEADING = 'pre-commit: these files are staged in part, so the checks would read what is not committed:';
const ADVICE = 'Stage the whole file (git add -- <path>), or commit the rest first, then commit again.';

function wholeFilesStaged(): number {
  const partly = partlyStagedPaths();
  if (partly.length === 0) return 0;
  return reportPaths(HEADING, partly, ADVICE);
}

process.exitCode = wholeFilesStaged();
