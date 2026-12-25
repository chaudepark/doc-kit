import { studioLang, studioTemplate } from './language.ts';

const STUDIO_TEMPLATES = new Set(['guide', 'runbook', 'blank', 'notice', 'howto']);
const presetText = (name: string, lang: string = studioLang): string => studioTemplate(`studio.${name}`, lang);

export { STUDIO_TEMPLATES, presetText };
