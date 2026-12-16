import { type OpenOptions, type OpenedFile, type OpenedFolder, openOptionsFrom, openedFileFrom, openedFolderFrom } from './workspace.ts';

type NativeBridge = {
  readonly drag: (shown: boolean) => void;
  readonly notice: (message: string) => void;
  readonly openFolder: (payload: OpenedFolder | undefined, opts: OpenOptions) => Promise<void>;
  readonly openFile: (payload: OpenedFile | undefined, opts: OpenOptions) => Promise<void>;
  readonly action: (id: string) => void;
};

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

function exposeNativeBridge(bridge: NativeBridge): void {
  Reflect.set(window, '__dkNative', {
    drag: (shown: unknown): void => bridge.drag(Boolean(shown)),
    notice: (message: unknown): void => bridge.notice(String(message)),
    openFolder: (payload: unknown, opts: unknown): Promise<void> => bridge.openFolder(openedFolderFrom(payload), openOptionsFrom(opts)),
    openFile: (payload: unknown, opts: unknown): Promise<void> => bridge.openFile(openedFileFrom(payload), openOptionsFrom(opts)),
    action: (id: unknown): void => bridge.action(String(id)),
  });
}

export { exposeNativeBridge, hasDesktopBridge, invokeDesktop };
