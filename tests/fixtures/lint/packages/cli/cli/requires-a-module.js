import { createRequire } from 'node:module';

const load = createRequire(import.meta.url);

export const release = load('../../../scripts/release.js');
