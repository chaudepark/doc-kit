import { uiText } from './language.ts';
import { editor } from './editor.ts';
import { IS_TAURI, errorText, linkCancelButton, linkMod, linkUrlEl, restoreFocus, showToast, tauriInvoke } from './state.ts';

const EXTERNAL_URL_MAX = 2048;
const EXTERNAL_URL_CONTROL_WHITESPACE_INVISIBLE_OR_BIDI_CHARACTER = /[\p{Cc}\p{White_Space}\\­͏؜ᅟᅠ឴឵᠋-᠏​-‏‪-‮⁠-⁯ㅤ︀-️﻿ﾠ￰-￻\u{E0000}-\u{E0FFF}]/u;

type CheckedUrl = { readonly url: string } | { readonly error: string };

const urlTooLong = (): string => uiText('link.error.tooLong', { max: EXTERNAL_URL_MAX });

function urlOrUndefined(raw: string): URL | undefined {
  try {
    return new URL(raw);
  } catch {
    return undefined;
  }
}

function checkExternalUrl(raw: unknown): CheckedUrl {
  const problemAsWritten = externalUrlProblemAsWritten(raw);
  if (problemAsWritten || typeof raw !== 'string') return { error: problemAsWritten };
  const parsed = urlOrUndefined(raw);
  if (parsed === undefined) return { error: uiText('link.error.unreadable') };
  const problemOnceParsed = externalUrlProblemOnceParsed(parsed);
  if (problemOnceParsed) return { error: problemOnceParsed };
  return { url: parsed.href };
}

function externalUrlProblemAsWritten(raw: unknown): string {
  if (typeof raw !== 'string' || raw === '') return uiText('link.error.empty');
  if (new TextEncoder().encode(raw).length > EXTERNAL_URL_MAX) return urlTooLong();
  if (EXTERNAL_URL_CONTROL_WHITESPACE_INVISIBLE_OR_BIDI_CHARACTER.test(raw)) return uiText('link.error.invisible');
  const scheme = /^https?:\/\//i.exec(raw);
  if (!scheme) return uiText('link.error.scheme');
  const afterScheme = raw.slice(scheme[0].length);
  if (afterScheme === '' || afterScheme.startsWith('/')) return uiText('link.error.host');
  return '';
}

function externalUrlProblemOnceParsed(parsed: URL): string {
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return uiText('link.error.scheme');
  if (parsed.username !== '' || parsed.password !== '') return uiText('link.error.credentials');
  if (!parsed.hostname) return uiText('link.error.host');
  const normalizedUrl = parsed.href;
  if (normalizedUrl.length > EXTERNAL_URL_MAX) return urlTooLong();
  if (!/^[!-~]+$/.test(normalizedUrl)) return uiText('link.error.invisible');
  return '';
}

const refuseExternalLink = (why: string): void => showToast(uiText('toast.linkRefused', { reason: why }));

async function openExternalLinkOnDesktop(href: string): Promise<void> {
  try {
    await tauriInvoke('open_external_url', { url: href });
  } catch (error) {
    refuseExternalLink(errorText(error));
  }
}

async function openExternalLink(href: unknown): Promise<void> {
  if (typeof href !== 'string' || href.length > EXTERNAL_URL_MAX) {
    refuseExternalLink(urlTooLong());
    return;
  }
  if (IS_TAURI) {
    await openExternalLinkOnDesktop(href);
    return;
  }
  const checked = checkExternalUrl(href);
  if ('url' in checked) openLinkConfirm(checked.url);
  else refuseExternalLink(checked.error);
}

let linkPending: string | null = null;
let linkReturnFocus: Element | null = null;
function openLinkConfirm(url: string): void {
  if (linkPending !== null) {
    showToast(uiText('toast.linkRefused', { reason: uiText('link.error.busy') }));
    return;
  }
  linkPending = url;
  linkReturnFocus = document.activeElement;
  linkUrlEl.textContent = url;
  linkMod.classList.add('open');
  linkCancelButton.focus();
}

function closeLinkConfirm(): void {
  if (linkPending === null) return;
  linkPending = null;
  linkMod.classList.remove('open');
  restoreFocus(linkReturnFocus, editor);
  linkReturnFocus = null;
}

function confirmLinkOpen(): void {
  const url = linkPending;
  if (url === null) return;
  closeLinkConfirm();
  window.open(url, '_blank', 'noopener,noreferrer');
}

export { EXTERNAL_URL_CONTROL_WHITESPACE_INVISIBLE_OR_BIDI_CHARACTER, EXTERNAL_URL_MAX, checkExternalUrl, closeLinkConfirm, confirmLinkOpen, externalUrlProblemAsWritten, externalUrlProblemOnceParsed, linkPending, linkReturnFocus, openExternalLink, openExternalLinkOnDesktop, openLinkConfirm, refuseExternalLink, urlTooLong };
