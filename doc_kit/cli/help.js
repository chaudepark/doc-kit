export const PARSER_TEXT = {
  top: {
    usage: "usage: dockit [-h] [-V] <command> ...",
    help: "usage: dockit [-h] [-V] <command> ...\n\ndoc-kit — Markdown to a self-contained, accessible HTML page or a PDF.\n\nWrite so anyone can read it: put the answer first (`lead:` in the frontmatter\nor a :::tldr block), explain terms in :::glossary (each use gets a ? balloon),\nand wrap detail in :::deep, which gives readers a Simple | Full switch\n(:::simple holds the plain version). :::steps, :::note, :::warn, :::analogy,\n:::cards and :::flow help too. dockit check lists what a document still\nlacks, by line, and exits 1 until it is fixed.\n\npositional arguments:\n  <command>\n    new          start a new document (never overwrites)\n    html         make a checked, self-contained HTML page\n    pdf          make a PDF (uses a local Chrome or Edge)\n    check        findings by line (.md) or page check (.html)\n    studio       write in the Studio editor (in the browser)\n    preview      live preview while you edit a .md file\n\noptions:\n  -h, --help     show this help message and exit\n  -V, --version  show program's version number and exit\n\ndockit <file.md> is the same as dockit html <file.md>.\n-o/--out is the only option: without it, output goes next to the input.\nIn a terminal, plain `dockit` opens a menu, and a command run without its\nfile asks for one. Without a terminal (or with CI set) dockit never asks and\nnever opens a browser. Exit codes: 0 ok (also when Ctrl+C stops studio or\npreview), 1 a failed check (a .md with findings or a .html with problems) or\nan error, 2 usage error, 130 interrupted.\nMost people write in doc-kit Studio, the desktop app.\n",
  },
  new: {
    usage: "usage: dockit new [-h] [name.md]",
    help: "usage: dockit new [-h] [name.md]\n\nstart a new document (never overwrites)\n\npositional arguments:\n  name.md\n\noptions:\n  -h, --help  show this help message and exit\n",
  },
  html: {
    usage: "usage: dockit html [-h] [-o OUT] [file.md|folder|fragment.html ...]",
    help: "usage: dockit html [-h] [-o OUT] [file.md|folder|fragment.html ...]\n\nmake a checked, self-contained HTML page\n\npositional arguments:\n  file.md|folder|fragment.html\n\noptions:\n  -h, --help            show this help message and exit\n  -o, --out OUT         output file, or a folder for several pages (default:\n                        next to the input)\n",
  },
  pdf: {
    usage: "usage: dockit pdf [-h] [-o OUT] [file.md|page.html]",
    help: "usage: dockit pdf [-h] [-o OUT] [file.md|page.html]\n\nmake a PDF (uses a local Chrome or Edge)\n\npositional arguments:\n  file.md|page.html\n\noptions:\n  -h, --help         show this help message and exit\n  -o, --out OUT      output file (default: next to the input)\n",
  },
  check: {
    usage: "usage: dockit check [-h] [file ...]",
    help: "usage: dockit check [-h] [file ...]\n\nfindings by line (.md) or page check (.html)\n\npositional arguments:\n  file\n\noptions:\n  -h, --help  show this help message and exit\n",
  },
  studio: {
    usage: "usage: dockit studio [-h] [file|folder]",
    help: "usage: dockit studio [-h] [file|folder]\n\nwrite in the Studio editor (in the browser)\n\npositional arguments:\n  file|folder\n\noptions:\n  -h, --help   show this help message and exit\n",
  },
  preview: {
    usage: "usage: dockit preview [-h] [file.md]",
    help: "usage: dockit preview [-h] [file.md]\n\nlive preview while you edit a .md file\n\npositional arguments:\n  file.md\n\noptions:\n  -h, --help  show this help message and exit\n",
  },
  playground: {
    usage: "usage: dockit playground [-h] [-o OUT]",
    help: "usage: dockit playground [-h] [-o OUT]\n\noptions:\n  -h, --help     show this help message and exit\n  -o, --out OUT\n",
  },
  minify: {
    usage: "usage: dockit minify [-h] [-o OUT] [src]",
    help: "usage: dockit minify [-h] [-o OUT] [src]\n\npositional arguments:\n  src\n\noptions:\n  -h, --help     show this help message and exit\n  -o, --out OUT\n",
  },
  bench: {
    usage: "usage: dockit bench [-h] [input]",
    help: "usage: dockit bench [-h] [input]\n\npositional arguments:\n  input\n\noptions:\n  -h, --help  show this help message and exit\n",
  },
};
