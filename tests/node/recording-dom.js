import vm from 'node:vm';

const HOST_GLOBALS = [
  'document', 'window', 'navigator', 'location', 'history', 'localStorage', 'sessionStorage', 'performance', 'CSS', 'crypto',
  'speechSynthesis', 'SpeechSynthesisUtterance', 'IntersectionObserver', 'ResizeObserver', 'MutationObserver', 'matchMedia',
  'getComputedStyle', 'getSelection', 'scrollTo', 'scrollBy', 'scrollX', 'scrollY', 'innerWidth', 'innerHeight', 'devicePixelRatio',
  'visualViewport', 'fetch', 'confirm', 'alert', 'print', 'open', 'close', 'focus', 'blur', 'postMessage', 'parent', 'top', 'self',
  'Node', 'Element', 'HTMLElement', 'Event', 'CustomEvent', 'KeyboardEvent', 'MouseEvent', 'Blob', 'File', 'FileReader', 'Image',
  'URL', 'URLSearchParams', 'TextEncoder', 'TextDecoder', 'AbortController', 'DOMParser', 'XMLSerializer', 'Worker', 'EventSource',
  'structuredClone', 'atob', 'btoa', 'requestIdleCallback', 'cancelIdleCallback', 'cancelAnimationFrame', 'clearInterval', 'clearTimeout',
  '__TAURI_INTERNALS__', 'isSecureContext', 'origin', 'name', 'opener', 'frames', 'length', 'closed', 'screen', 'console',
];
const SCHEDULERS = ['setTimeout', 'setInterval', 'requestAnimationFrame', 'queueMicrotask'];
const EVENT_VARIANTS = [{}, { key: 'Escape' }, { key: 'Enter' }, { key: '/' }, { key: 'g' }, { key: 'ArrowDown' }, { key: 'ArrowUp' }, { key: 'k', metaKey: true }];
const KEY_STATE = { metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, defaultPrevented: false, button: 0 };
const MAX_HANDLER_CALLS = 4000;
const MAX_SCHEDULED_RUNS = 2000;

const hostPrimitive = hint => (hint === 'number' ? 0 : '');

function describeValue(value, pathOf) {
  if (pathOf.has(value)) return `<${pathOf.get(value)}>`;
  if (typeof value === 'function') return '<fn>';
  if (typeof value === 'string') return JSON.stringify(value);
  if (value === null || typeof value !== 'object') return String(value);
  return `{${Object.keys(value).sort().join(',')}}`;
}

const HOST_BUILT_INS = { [Symbol.toPrimitive]: hostPrimitive, [Symbol.iterator]: () => [][Symbol.iterator](), length: 0, then: undefined, toJSON: undefined };

function hostGet(world, path, key, overrides) {
  if (Object.hasOwn(overrides, key)) return overrides[key];
  if (Object.hasOwn(HOST_BUILT_INS, key)) return HOST_BUILT_INS[key];
  if (typeof key === 'symbol') return undefined;
  if (key === 'addEventListener') return (type, handler) => world.listen(path, type, handler);
  return world.host(`${path}.${key}`);
}

function hostObject(world, path, overrides = {}) {
  const target = function host() {};
  const proxy = new Proxy(target, {
    get: (_target, key) => hostGet(world, path, key, overrides),
    set: (_target, key, value) => world.record(`${path}.${String(key)}=${world.describe(value)}`),
    apply: (_target, _this, args) => world.call(path, args),
    construct: (_target, args) => world.call(`new ${path}`, args),
    has: (_target, key) => Object.hasOwn(overrides, key),
    ownKeys: () => ['prototype'],
    deleteProperty: (_target, key) => world.record(`delete ${path}.${String(key)}`),
  });
  world.pathOf.set(proxy, path);
  return proxy;
}

function newWorld() {
  const world = { log: [], handlers: [], scheduled: [], pathOf: new WeakMap() };
  world.describe = value => describeValue(value, world.pathOf);
  world.record = line => world.log.push(line) > 0;
  world.host = (path, overrides) => hostObject(world, path, overrides);
  world.call = (path, args) => {
    world.record(`${path}(${args.map(world.describe).join(',')})`);
    for (const arg of args) if (typeof arg === 'function') world.scheduled.push(arg);
    return world.host(`${path}()`);
  };
  world.listen = (path, type, handler) => {
    world.record(`${path}.addEventListener(${JSON.stringify(type)})`);
    world.handlers.push(handler);
  };
  return world;
}

function contextFor(world) {
  const globals = Object.fromEntries(HOST_GLOBALS.map(name => [name, world.host(name)]));
  for (const name of SCHEDULERS) globals[name] = (...args) => world.call(name, args);
  globals.addEventListener = (type, handler) => world.listen('globalThis', type, handler);
  globals.removeEventListener = (type) => world.record(`globalThis.removeEventListener(${JSON.stringify(type)})`);
  return vm.createContext(globals);
}

function settle(world, call) {
  try {
    const result = call();
    if (result && typeof result.catch === 'function') result.catch(error => world.record(`rejected ${error?.constructor?.name}`));
  } catch (error) {
    world.record(`threw ${error?.constructor?.name}`);
  }
}

function eventFor(world, variant, index) {
  return world.host(`event${index}`, { ...KEY_STATE, ...variant, preventDefault: () => world.record('preventDefault'), stopPropagation: () => world.record('stopPropagation') });
}

function fireEveryHandler(world) {
  let calls = 0;
  for (let index = 0; index < world.handlers.length && calls < MAX_HANDLER_CALLS; index += 1) {
    const handler = world.handlers[index];
    for (const variant of EVENT_VARIANTS) settle(world, () => handler(eventFor(world, variant, index)));
    calls += EVENT_VARIANTS.length;
  }
}

function runScheduled(world) {
  for (let runs = 0; world.scheduled.length && runs < MAX_SCHEDULED_RUNS; runs += 1) {
    const callback = world.scheduled.shift();
    settle(world, () => callback(world.host('scheduledArgument')));
  }
}

const microtasksDrained = () => new Promise(resolve => setImmediate(resolve));

export async function recordedRun(script) {
  const world = newWorld();
  const context = contextFor(world);
  settle(world, () => vm.runInContext(script, context));
  for (const round of [1, 2]) {
    await microtasksDrained();
    world.record(`round ${round}`);
    fireEveryHandler(world);
    runScheduled(world);
  }
  await microtasksDrained();
  return { log: world.log, handlers: world.handlers.length };
}
