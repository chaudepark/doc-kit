import type { Config } from 'stylelint';

const COLOUR_FUNCTIONS = ['rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch', 'color', 'color-mix', 'light-dark'];

export default {
  rules: {
    'selector-disallowed-list': [['/\\.is-active\\b/'], { message: 'The current tab or item is marked with aria-current, not .is-active.' }],
    'rule-selector-property-disallowed-list': [{
      '/\\.dk-toc\\b/': ['white-space', 'text-overflow'],
      '/\\btbody th\\b/': ['white-space'],
      '/\\.st-side-name\\b/': ['white-space', 'text-overflow'],
      '/\\.st-side-folder\\b/': ['text-transform'],
    }, { message: 'Long names and headings wrap: no nowrap or ellipsis in the TOC, table row headers or sidebar names, and folder names keep their case.' }],
    'declaration-property-value-disallowed-list': [{ order: ['/^-/'] }, { message: 'The mobile TOC follows the header: no negative order moves an item ahead.' }],
  },
  overrides: [
    {
      files: ['**/apps/web/site.css'],
      plugins: ['stylelint-value-no-unknown-custom-properties'],
      rules: {
        'color-no-hex': [true, { message: 'The website takes every colour from a token in apps/web/tides.css.' }],
        'color-named': ['never', { message: 'The website takes every colour from a token in apps/web/tides.css.' }],
        'function-disallowed-list': [COLOUR_FUNCTIONS, { message: 'The website takes every colour from a token in apps/web/tides.css, mixes included.' }],
        'csstools/value-no-unknown-custom-properties': [true, { importFrom: ['apps/web/tides.css'] }],
      },
    },
  ],
} satisfies Config;
