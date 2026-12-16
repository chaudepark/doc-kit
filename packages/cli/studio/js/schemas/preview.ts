type PreviewMessage = Readonly<Record<string, unknown>> & { readonly type: string };

function isPreviewRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return Boolean(value) && typeof value === 'object';
}

function isFromThePreviewWindow(event: MessageEvent, frame: HTMLIFrameElement): boolean {
  return Boolean(frame.contentWindow) && event.source === frame.contentWindow && event.origin === 'null';
}

function isPreviewMessageOfSession(message: unknown, session: string): message is PreviewMessage {
  return isPreviewRecord(message) && message['dk'] === 'pv' && message['s'] === session && typeof message['type'] === 'string';
}

function previewMessageOf(event: MessageEvent, frame: HTMLIFrameElement, session: string): PreviewMessage | undefined {
  const message: unknown = event.data;
  if (!isFromThePreviewWindow(event, frame)) return undefined;
  return isPreviewMessageOfSession(message, session) ? message : undefined;
}

function listenToPreviewMessages(frame: HTMLIFrameElement, currentSession: () => string, handle: (message: PreviewMessage) => void): void {
  window.addEventListener('message', event => {
    const message = previewMessageOf(event, frame, currentSession());
    if (message !== undefined) handle(message);
  });
}

export { type PreviewMessage, listenToPreviewMessages };
