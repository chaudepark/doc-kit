import { builtinRules } from 'eslint/use-at-your-own-risk';
import noUnsanitized from 'eslint-plugin-no-unsanitized';
import unicorn from 'eslint-plugin-unicorn';
import tseslint from 'typescript-eslint';

const TYPESCRIPT = ['**/*.ts'];
const SHIPPED_AND_SCRIPTS = ['**/packages/**/*.{js,ts}', '**/apps/web/**/*.{js,ts}', '**/scripts/**/*.{js,ts}'];
const IN_THE_BROWSER = ['**/packages/cli/studio/js/**/*.{js,ts}', '**/packages/cli/src/**/*.{js,ts}', '**/apps/web/**/*.{js,ts}'];
const STUDIO = ['**/packages/cli/studio/js/**/*.{js,ts}'];
const STUDIO_SCHEMAS = ['**/packages/cli/studio/js/schemas/**/*.ts'];
const THE_CLI = ['**/packages/cli/{cli,bin}/**/*.{js,ts}'];
const GIT_HOOKS = ['**/scripts/hooks/**/*.ts'];

const SHORT_NAME = '/^(?!(?:_|i|j|id|fs|os|ok)$).{1,2}$/';
const LOOP_LETTER = '/^[ij]$/';
const GLOBAL_OBJECT = '/^(?:window|globalThis|self)$/';
const READ_THROUGH_THE_GLOBAL_OBJECT = '/^(?:localStorage|sessionStorage|__TAURI__|__TAURI_INTERNALS__|JSON|process|name|window|self|globalThis|frames|parent|top|onmessage|onmessageerror|onstorage)$/';
const OUTSIDE_KEY = '/^(?:localStorage|sessionStorage|__TAURI__|__TAURI_INTERNALS__|onmessage|onmessageerror|onstorage)$/';
const OUTSIDE_EVENT = '/^(?:message|messageerror|storage)$/';
const PRINTABLE_ESCAPE = String.raw`/(?:^|[^\\])(?:\\\\)*\\u(?:00[2-6][\dA-Fa-f]|007[\dA-Ea-e]|\{0*(?:[2-6][\dA-Fa-f]|7[\dA-Ea-e])\})/`;
const NODE_GLOBAL = '/^(?:process|Buffer|require|__dirname|__filename|global|setImmediate)$/';
const OUTSIDE = 'A value from outside is read in a schema module (**/schemas/**), through a Zod schema or a type guard.';
const SHORTER_THAN_THREE = 'has at least 3 characters (id, fs, os and ok aside)';
const ONLY_A_FOR_COUNTER = '`i` and `j` are only the counter a for header declares.';
const MESSAGE_OR_STORAGE_EVENT = `A message or storage event carries a value from outside. ${OUTSIDE}`;
const API_ADDRESS = String.raw`/^\/__api\//`;
const STORED_KEYS = '/^(?:dk-ed-size|dk-side-w|dk-split-ratio|dk-studio-draft|dk-studio-lang)$/';
const CONTRIBUTOR_TOOL = '/CLAUDECODE|DOCKIT_PANE|ANTIGRAVITY_AGENT/';
const STUDIO_OFFLINE = 'Studio (packages/cli/studio/js/) stays offline: it asks only its own server, with fetch(\'/__api/…\').';
const STUDIO_STORAGE = 'Studio stores only its own settings in localStorage (dk-ed-size, dk-side-w, dk-split-ratio, dk-studio-draft, dk-studio-lang), each by a literal key, through localStorage.setItem.';
const CLI_LOOPBACK = 'The CLI listens only on the loopback address: server.listen(port, LOOPBACK_ADDRESS) with const LOOPBACK_ADDRESS = \'127.0.0.1\', or host: \'127.0.0.1\'.';

export const ABBREVIATIONS = {
  arr: { array: true }, btn: { button: true }, buf: { buffer: true }, cfg: { config: true }, cnt: { count: true },
  cur: { current: true }, elem: { element: true }, err: { error: true }, evt: { event: true }, idx: { index: true },
  info: { information: true }, len: { length: true }, misc: { miscellaneous: true }, msg: { message: true },
  num: { number: true }, obj: { object: true }, ptr: { pointer: true }, res: { result: true, response: true },
  ret: { returned: true }, str: { string: true }, temp: { temporary: true }, tmp: { temporary: true }, val: { value: true },
};

export const SELECTOR_GROUPS = [
  {
    group: 'names',
    files: TYPESCRIPT,
    selectors: [
      { key: 'shorthand-name', selector: `ObjectPattern > Property[shorthand=true] > Identifier.value[name=${SHORT_NAME}]`, message: `A destructured name ${SHORTER_THAN_THREE}, shorthand too: write { long: name }.` },
      { key: 'shorthand-default-name', selector: `ObjectPattern > Property[shorthand=true] > AssignmentPattern.value > Identifier.left[name=${SHORT_NAME}]`, message: `A destructured name ${SHORTER_THAN_THREE}, shorthand too: write { long: name = value }.` },
      { key: 'imported-name', selector: `ImportSpecifier > Identifier.local[name=${SHORT_NAME}]`, message: `An imported name ${SHORTER_THAN_THREE}: import { ab as longer }.` },
      { key: 'label-name', selector: `LabeledStatement > Identifier.label[name=${SHORT_NAME}]`, message: `A label ${SHORTER_THAN_THREE}.` },
      { key: 'method-name', selector: `Property[method=true] > Identifier.key[name=${SHORT_NAME}]`, message: `An object method's name ${SHORTER_THAN_THREE}.` },
      { key: 'loop-letter-parameter', selector: `:function > Identifier.params[name=${LOOP_LETTER}]`, message: ONLY_A_FOR_COUNTER },
      { key: 'loop-letter-variable', selector: `:not(ForStatement, ForInStatement, ForOfStatement) > VariableDeclaration > VariableDeclarator > Identifier.id[name=${LOOP_LETTER}]`, message: ONLY_A_FOR_COUNTER },
      { key: 'loop-letter-pattern', selector: `:matches(ObjectPattern > Property > Identifier.value, ArrayPattern > Identifier, AssignmentPattern > Identifier.left, RestElement > Identifier, CatchClause > Identifier.param)[name=${LOOP_LETTER}]`, message: ONLY_A_FOR_COUNTER },
      { key: 'underscore', selector: "Identifier[name='_']:not(:function > Identifier.params, MemberExpression[computed=false] > Identifier.property, Property[shorthand=false] > Identifier.key)", message: '`_` is only a parameter that is not read.' },
      { key: 'rest-pattern', selector: 'RestElement > :matches(ArrayPattern, ObjectPattern)', message: 'A rest element is not destructured in place (...[a, b]): it hides from max-params how many parameters a function takes. Take an options object.' },
    ],
  },
  {
    group: 'escapes',
    files: TYPESCRIPT,
    selectors: [
      { key: 'regex-printable-escape', selector: `Literal[regex.pattern=${PRINTABLE_ESCAPE}]`, message: 'A printable ASCII character is written as itself in a regular expression (\\u005f is _): an escape hides it from the reader and the rules.' },
    ],
  },
  {
    group: 'declared-types',
    files: TYPESCRIPT,
    ignores: ['**/*.d.ts'],
    selectors: [
      { key: 'overload', selector: 'TSDeclareFunction', message: 'No overload signature or declared function: it tells the compiler a type it does not check, as an assertion would. Write one signature the body satisfies; import what another module defines.' },
      { key: 'method-overload', selector: "MethodDefinition[value.type='TSEmptyBodyFunctionExpression']", message: 'No method overload signature: write one signature the body satisfies.' },
      { key: 'call-signature-overload', selector: ':matches(TSInterfaceBody, TSTypeLiteral):has(> TSCallSignatureDeclaration ~ TSCallSignatureDeclaration)', message: 'No overloaded call signatures: write one signature an implementation satisfies.' },
      { key: 'ambient-declaration', selector: ':matches(VariableDeclaration, ClassDeclaration, TSEnumDeclaration, TSModuleDeclaration)[declare=true]', message: 'No ambient declaration outside a .d.ts file: import the value from the module that defines it.' },
      { key: 'declare-global', selector: "TSModuleDeclaration[kind='global']", message: 'No declare global outside a .d.ts file.' },
      { key: 'definite-assignment', selector: ':matches(VariableDeclarator, PropertyDefinition)[definite=true]', message: 'No definite assignment assertion (x!: T): it tells the compiler a value is set without a check.' },
      { key: 'dom-query-type-argument', selector: 'CallExpression[callee.property.name=/^(?:querySelector|querySelectorAll|closest)$/][typeArguments]', message: 'No type argument on a DOM query: querySelector<T> names a type nothing checks. Ask by tag (getElementsByTagName) or check the element in a schema module.' },
    ],
  },
  {
    group: 'outside-values',
    files: TYPESCRIPT,
    ignores: ['**/schemas/**'],
    selectors: [
      { key: 'type-predicate', selector: 'TSTypePredicate', message: `A hand-written type predicate (v is T, asserts v) can lie as an assertion can. ${OUTSIDE}` },
      { key: 'json-member', selector: "MemberExpression[object.name='JSON']:not([property.name='stringify'])", message: `JSON but JSON.stringify. ${OUTSIDE}` },
      { key: 'json-value', selector: ":not(MemberExpression[computed=false]) > Identifier[name='JSON']", message: `JSON is not aliased, destructured or passed. ${OUTSIDE}` },
      { key: 'global-object', selector: `:not(MemberExpression[computed=false], BinaryExpression[operator='in']) > Identifier[name=${GLOBAL_OBJECT}]`, message: `The global object is read only as window.name (or tested with 'name' in window), never aliased, destructured, passed or indexed, so no rule loses sight of what is read from it. ${OUTSIDE}` },
      { key: 'global-object-index', selector: `MemberExpression[computed=true][object.name=${GLOBAL_OBJECT}]`, message: `The global object is not indexed. ${OUTSIDE}` },
      { key: 'global-object-member', selector: `MemberExpression[object.name=${GLOBAL_OBJECT}][property.name=${READ_THROUGH_THE_GLOBAL_OBJECT}]`, message: OUTSIDE },
      { key: 'default-view', selector: "MemberExpression[property.name='defaultView']", message: `document.defaultView is the global object. ${OUTSIDE}` },
      { key: 'outside-key', selector: `MemberExpression[computed=true][property.value=${OUTSIDE_KEY}]`, message: OUTSIDE },
      { key: 'template-key', selector: 'MemberExpression[computed=true] > TemplateLiteral.property[expressions.length=0]', message: "A constant key is a property (a.b) or a string (a['b']), not a template." },
      { key: 'process-alias', selector: "VariableDeclarator[init.name='process']", message: `process is not aliased or destructured. ${OUTSIDE}` },
      { key: 'process-passed', selector: ":matches(CallExpression, NewExpression) > Identifier.arguments[name='process']", message: `process is not passed. ${OUTSIDE}` },
      { key: 'process-member', selector: "MemberExpression[object.name='process']:matches([computed=true], [property.name=/^(?:argv|env)$/])", message: OUTSIDE },
      { key: 'process-import', selector: 'ImportDeclaration[source.value=/^(?:node:)?process$/]', message: `process.argv and process.env are read in a schema module. ${OUTSIDE}` },
      { key: 'outside-event', selector: `CallExpression:matches([callee.property.name='addEventListener'], [callee.name='addEventListener']):matches([arguments.0.value=${OUTSIDE_EVENT}], [arguments.0.quasis.0.value.cooked=${OUTSIDE_EVENT}])`, message: MESSAGE_OR_STORAGE_EVENT },
      { key: 'outside-event-handler', selector: 'Identifier[name=/^on(?:message|messageerror|storage)$/]', message: MESSAGE_OR_STORAGE_EVENT },
      { key: 'address', selector: "MemberExpression[property.name=/^(?:hash|search)$/]:matches([object.name='location'], [object.property.name='location'])", message: `The address is read from outside. ${OUTSIDE}` },
      { key: 'cookie', selector: "MemberExpression[property.name='cookie']:matches([object.name='document'], [object.property.name='document'])", message: OUTSIDE },
    ],
  },
  {
    group: 'browser',
    files: IN_THE_BROWSER,
    selectors: [
      { key: 'node-global-member', selector: `MemberExpression[object.name=${GLOBAL_OBJECT}][property.name=${NODE_GLOBAL}]`, message: 'The page script, Studio and the website run in the browser: they read no Node global.' },
    ],
  },
  {
    group: 'hidden-imports',
    files: SHIPPED_AND_SCRIPTS,
    selectors: [
      { key: 'require', selector: "CallExpression:matches([callee.name='require'], [callee.property.name='require'])", message: 'No require: an import the layer rules cannot see.' },
      { key: 'create-require', selector: "Identifier[name='createRequire']", message: 'No createRequire: an import the layer rules cannot see.' },
      { key: 'computed-import', selector: "ImportExpression:not([source.type='Literal'])", message: 'No import() of a computed name: an import the layer rules cannot see.' },
    ],
  },
  {
    group: 'studio-network',
    files: STUDIO,
    selectors: [
      { key: 'fetch-address', selector: `CallExpression[callee.name='fetch']:not([arguments.0.value=${API_ADDRESS}], [arguments.0.quasis.0.value.cooked=${API_ADDRESS}], [arguments.0.operator='+'][arguments.0.left.value=${API_ADDRESS}])`, message: `${STUDIO_OFFLINE} The address starts with /__api/ in the call itself.` },
      { key: 'fetch-alias', selector: "Identifier[name='fetch']:not(CallExpression > Identifier.callee, MemberExpression[computed=false] > Identifier.property, Property[computed=false] > Identifier.key)", message: `${STUDIO_OFFLINE} fetch is only called, never aliased or passed, so each call shows its address.` },
      { key: 'src-assignment', selector: ":matches(AssignmentExpression > MemberExpression.left[property.name=/^(?:src|srcset)$/], CallExpression[callee.property.name='setAttribute'][arguments.0.value=/^(?:src|srcset)$/i])", message: `${STUDIO_OFFLINE} It loads nothing by address: the preview is a srcdoc.` },
      { key: 'storage-key', selector: `CallExpression[callee.property.name='setItem']:matches([callee.object.name='localStorage'], [callee.object.property.name='localStorage']):not([arguments.0.value=${STORED_KEYS}])`, message: STUDIO_STORAGE },
      { key: 'storage-alias', selector: ":matches(:not(MemberExpression[computed=false]) > Identifier[name='localStorage'], MemberExpression[property.name='localStorage']:not(MemberExpression > MemberExpression.object), MemberExpression[property.name='setItem'][object.name='localStorage']:not(CallExpression > MemberExpression.callee))", message: `${STUDIO_STORAGE} localStorage is not aliased, indexed or passed.` },
    ],
  },
  {
    group: 'studio-schemas',
    files: STUDIO_SCHEMAS,
    selectors: [
      { key: 'top-level', selector: "Program > :not(FunctionDeclaration, ImportDeclaration, ExportNamedDeclaration:not([declaration]), TSTypeAliasDeclaration, TSInterfaceDeclaration, ExportNamedDeclaration[declaration.type=/^TS(?:TypeAlias|Interface)Declaration$/])", message: 'A Studio schema module (packages/cli/studio/js/schemas/) declares only functions (and types), exported by one export { … } list, so it can load after the module that first calls it and twice in one test harness.' },
    ],
  },
  {
    group: 'cli-network',
    files: THE_CLI,
    selectors: [
      { key: 'listen-loopback', selector: "CallExpression[callee.property.name='listen']:not([arguments.1.value='127.0.0.1'], [arguments.1.name='LOOPBACK_ADDRESS'], :has(ObjectExpression > Property[key.name='host'][value.value='127.0.0.1']))", message: CLI_LOOPBACK },
      { key: 'loopback-address', selector: "VariableDeclarator[id.name='LOOPBACK_ADDRESS']:not(VariableDeclaration[kind='const'] > VariableDeclarator[init.value='127.0.0.1'])", message: CLI_LOOPBACK },
    ],
  },
  {
    group: 'git-hooks',
    files: GIT_HOOKS,
    selectors: [
      { key: 'contributor-tool', selector: `:matches(Identifier[name=${CONTRIBUTOR_TOOL}], Literal[value=${CONTRIBUTOR_TOOL}], TemplateElement[value.cooked=${CONTRIBUTOR_TOOL}])`, message: "The Git hooks judge everyone whatever the environment: they know nothing of one contributor's tools (CLAUDECODE, DOCKIT_PANE, ANTIGRAVITY_AGENT)." },
    ],
  },
];

const selectorGroupConfig = ({ group, files, ignores = [], selectors }) => ({
  files,
  ignores,
  plugins: { [group]: { rules: { 'no-restricted-syntax': builtinRules.get('no-restricted-syntax') } } },
  rules: { [`${group}/no-restricted-syntax`]: ['error', ...selectors.map(({ key, selector, message }) => ({ selector, message: `[${key}] ${message}` }))] },
});

export default [
  { ignores: ['**/vendor/**', '**/dist/**', '**/node_modules/**'] },
  { linterOptions: { noInlineConfig: true, reportUnusedInlineConfigs: 'off' } },
  {
    files: ['**/*.{js,ts}'],
    languageOptions: { globals: { setTimeout: 'readonly', setInterval: 'readonly', execScript: 'readonly', window: 'readonly', self: 'readonly', globalThis: 'readonly' } },
    rules: { 'no-implied-eval': 'error' },
  },
  {
    files: TYPESCRIPT,
    languageOptions: { parser: tseslint.parser },
    plugins: { unicorn },
    rules: {
      'unicorn/name-replacements': ['error', { extendDefaultReplacements: false, replacements: ABBREVIATIONS, extendDefaultAllowList: false, checkShorthandProperties: true, checkFilenames: true }],
      'unicorn/prefer-literal-ascii': 'error',
      'prefer-rest-params': 'error',
    },
  },
  {
    files: IN_THE_BROWSER,
    plugins: { 'no-unsanitized': noUnsanitized },
    rules: {
      'no-unsanitized/property': ['error', { escape: { taggedTemplates: [], methods: ['unwrapMarkup'] } }],
      'no-unsanitized/method': ['error', { escape: { taggedTemplates: [], methods: ['unwrapMarkup'] } }],
    },
  },
  ...SELECTOR_GROUPS.map(selectorGroupConfig),
];
