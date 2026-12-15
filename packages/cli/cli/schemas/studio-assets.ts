import { array, object, record, string, unknown } from '../../vendor/zod/index.js';

const STUDIO_MODULE_NAME = /^(?:schemas\/)?[a-z][a-z0-9_-]*\.js$/;

const namedOnce = (names: readonly string[]): boolean => new Set(names).size === names.length;

const STUDIO_MANIFEST = object({ modules: array(string().regex(STUDIO_MODULE_NAME)).min(1).refine(namedOnce) });

const PREBUILT_SCRIPTS = record(string(), unknown()).catch({});

const parsedJson = (text: string): unknown => JSON.parse(text);

export function studioManifestModules(text: string): readonly string[] | undefined {
  return STUDIO_MANIFEST.safeParse(parsedJson(text)).data?.modules;
}

export function prebuiltScripts(text: string): ReadonlyMap<string, string> {
  const scripts = new Map<string, string>();
  for (const [name, script] of Object.entries(PREBUILT_SCRIPTS.parse(parsedJson(text)))) {
    if (typeof script === 'string') scripts.set(name, script);
  }
  return scripts;
}
