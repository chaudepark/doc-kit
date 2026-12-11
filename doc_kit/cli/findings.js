import path from 'node:path';

const clip = text => ([...text].length > 48 ? `${[...text].slice(0, 47).join('')}...` : text);
const termList = terms => terms.map(({ term, count }) => `${term} (${count}x)`).join(', ');

const SAYS = {
  summary: () => 'no summary at the top: put the answer first, with `lead:` in the frontmatter or a :::tldr block under the title',
  heading: f => `heading level skips from h${f.from} to h${f.to} ("${f.text}"): use h${f.from + 1} here`,
  section: f => `section "${f.title}" is one long run of prose: split it with ### subheadings, a list or a table`,
  paragraph: () => 'paragraph too long: keep paragraphs to 1-3 sentences, or turn it into a list',
  alt: () => 'image without alt text: write what it shows, as ![what the image shows](file)',
  glossary: f => `frequent terms a newcomer may not know are not explained: ${termList(f.terms)}; define them in :::glossary`,
  depth: f => `long page without :::deep${f.title ? ` (the longest section is "${f.title}")` : ''}: wrap the detail in :::deep so readers can switch between Simple and Full`,
  template: f => `example text left from dockit new ("${clip(f.text)}"): replace it with this document's own content, or delete it`,
  'long-item': f => `list item ${f.width} characters wide: split it into shorter items, or move the detail into :::deep`,
};

export const findingMessage = finding => SAYS[finding.code](finding);

export function shownPath(file) {
  const relative = path.relative(process.cwd(), file);
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? relative : file;
}

export const findingLine = (file, finding) => `${shownPath(file)}:${finding.line}: ${findingMessage(finding)}`;
