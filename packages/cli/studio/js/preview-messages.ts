import { uiText } from './language.ts';
import { openExternalLink } from './links.ts';
import { keepPreviewSettingForThisSession } from './preview-store.ts';
import { postToPreview, syncPreviewScroll } from './preview.ts';
import { type PreviewMessage, listenToPreviewMessages } from './schemas/preview.ts';
import { appState, previewFrame, showToast } from './state.ts';
import { updateCursorStats } from './status.ts';
import { openPreviewLink, workspaceLinkTarget } from './workspace-links.ts';

function onPreviewLink(href: string): void {
  if (/^https?:/i.test(href)) {
    openExternalLink(href);
    return;
  }
  if (workspaceLinkTarget(href)) {
    openPreviewLink(href);
    return;
  }
  showToast(uiText('toast.previewLinkBlocked'));
}

function onPreviewReady(): void {
  appState.pvLoaded = true;
  if (appState.syncScroll) {
    syncPreviewScroll();
    return;
  }
  if (appState.pvScrollY > 0) postToPreview({ type: 'scroll', y: appState.pvScrollY });
}

function rememberPreviewScrollPosition(message: PreviewMessage): void {
  const scrollY = message['y'];
  if (typeof scrollY === 'number' && Number.isFinite(scrollY) && scrollY >= 0) appState.pvScrollY = scrollY;
}

function keepPreviewSettingAndRecountTheReadingTime(message: PreviewMessage): void {
  keepPreviewSettingForThisSession(message['key'], message['value']);
  updateCursorStats();
}

function followPreviewLink(message: PreviewMessage): void {
  const href = message['href'];
  if (typeof href === 'string') onPreviewLink(href);
}

const PREVIEW_MESSAGE_HANDLERS = new Map<string, (message: PreviewMessage) => void>([
  ['ready', onPreviewReady],
  ['scroll', rememberPreviewScrollPosition],
  ['store', keepPreviewSettingAndRecountTheReadingTime],
  ['link', followPreviewLink],
]);

function onPreviewMessage(message: PreviewMessage): void {
  PREVIEW_MESSAGE_HANDLERS.get(message.type)?.(message);
}

listenToPreviewMessages(previewFrame, () => appState.pvSession, onPreviewMessage);

export { followPreviewLink, keepPreviewSettingAndRecountTheReadingTime, onPreviewLink, onPreviewMessage, onPreviewReady, rememberPreviewScrollPosition };
