import { cliText } from './lang.js';

const USAGE = {
  top: "usage: dockit [-h] [-V] <command> ...",
  new: "usage: dockit new [-h] [name.md]",
  html: "usage: dockit html [-h] [-o OUT] [file.md|folder|fragment.html ...]",
  pdf: "usage: dockit pdf [-h] [-o OUT] [file.md|page.html]",
  check: "usage: dockit check [-h] [file ...]",
  studio: "usage: dockit studio [-h] [file|folder]",
  preview: "usage: dockit preview [-h] [file.md]",
  guide: "usage: dockit guide [-h]",
  playground: "usage: dockit playground [-h] [-o OUT]",
  minify: "usage: dockit minify [-h] [-o OUT] [src]",
  bench: "usage: dockit bench [-h] [input]",
};

export const parserUsage = name => USAGE[name];

export const PARSER_USAGES = Object.values(USAGE);

export const parserHelp = name => cliText(`cli.help.${name}`, { usage: USAGE[name] });
