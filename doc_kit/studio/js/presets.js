const STUDIO_TEMPLATES = new Set(['guide', 'runbook', 'blank']);
const presetText = (name, lang = studioLang) => studioTemplate(`studio.${name}`, lang);
