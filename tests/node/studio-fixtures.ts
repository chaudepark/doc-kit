import fs from 'node:fs';
import path from 'node:path';
import { STUDIO_SCRIPTS_FILE } from '../../packages/cli/cli/studio-scripts.ts';

const STUDIO_TEMPLATE = '<html><head><meta name=t content="__STUDIO_TOKEN__"><style>__STUDIO_CSS__</style></head><body>'
  + '<script type="text/plain">__KIT_CSS__</script><script type="text/plain">__KIT_JS__</script>'
  + '<script>__STUDIO_JS__</script></body></html>';

export interface FakeStudio {
  readonly modules: readonly string[];
  readonly scripts: Readonly<Record<string, string>>;
  readonly css?: string;
}

function writeFakeStudio(studio: string, { modules, scripts, css = 'body { color: red; }' }: FakeStudio): string {
  fs.mkdirSync(path.join(studio, 'js'), { recursive: true });
  fs.mkdirSync(path.join(studio, 'styles'));
  fs.writeFileSync(path.join(studio, 'styles', 'studio.css'), css);
  fs.writeFileSync(path.join(studio, 'index.html'), STUDIO_TEMPLATE);
  fs.writeFileSync(path.join(studio, 'js', 'manifest.json'), JSON.stringify({ modules }));
  fs.writeFileSync(path.join(studio, STUDIO_SCRIPTS_FILE), JSON.stringify(scripts));
  return studio;
}

export function fakeStudio(dir: string, modules: readonly string[], scripts: Readonly<Record<string, string>>): string {
  return writeFakeStudio(path.join(dir, 'studio'), { modules, scripts });
}

export const fakeStudioWithCss = (dir: string, studio: FakeStudio): string => writeFakeStudio(path.join(dir, 'studio'), studio);
