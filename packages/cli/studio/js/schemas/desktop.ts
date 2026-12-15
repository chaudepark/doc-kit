function desktopInternals(): object | undefined {
  const internals: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
  if (typeof internals === 'function') return internals;
  return typeof internals === 'object' && internals !== null ? internals : undefined;
}

function desktopInvokeOf(internals: object | undefined): unknown {
  return internals === undefined ? undefined : Reflect.get(internals, 'invoke');
}

function hasDesktopBridge(): boolean {
  return typeof desktopInvokeOf(desktopInternals()) === 'function';
}

function invokeDesktop(command: string, args: object): unknown {
  const internals = desktopInternals();
  const invoke = desktopInvokeOf(internals);
  if (typeof invoke !== 'function') throw new TypeError('__TAURI_INTERNALS__.invoke');
  return Reflect.apply(invoke, internals, [command, args]);
}

export { hasDesktopBridge, invokeDesktop };
