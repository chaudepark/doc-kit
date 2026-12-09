const EXTERNAL_URL_MAX = 2048;
const EXTERNAL_URL_CONTROL_WHITESPACE_INVISIBLE_OR_BIDI_CHARACTER = /[\p{Cc}\p{White_Space}\\­͏؜ᅟᅠ឴឵᠋-᠏​-‏‪-‮⁠-⁯ㅤ︀-️﻿ﾠ￰-￻\u{E0000}-\u{E0FFF}]/u;

function checkExternalUrl(raw) {
  const problemAsWritten = externalUrlProblemAsWritten(raw);
  if (problemAsWritten) return { error: problemAsWritten };
  let parsed;
  try { parsed = new URL(raw); } catch (_) { return { error: 'URL として読めません' }; }
  const problemOnceParsed = externalUrlProblemOnceParsed(parsed);
  if (problemOnceParsed) return { error: problemOnceParsed };
  return { url: parsed.href };
}

function externalUrlProblemAsWritten(raw) {
  if (typeof raw !== 'string' || raw === '') return 'URL が空です';
  if (new TextEncoder().encode(raw).length > EXTERNAL_URL_MAX) return 'URL が長すぎます（2048 文字まで）';
  if (EXTERNAL_URL_CONTROL_WHITESPACE_INVISIBLE_OR_BIDI_CHARACTER.test(raw)) return 'URL に制御文字・空白・見えない文字が含まれています';
  const scheme = /^https?:\/\//i.exec(raw);
  if (!scheme) return '開けるのは http:// と https:// のリンクだけです';
  const afterScheme = raw.slice(scheme[0].length);
  if (afterScheme === '' || afterScheme.startsWith('/')) return 'URL に接続先がありません';
  return '';
}

function externalUrlProblemOnceParsed(parsed) {
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '開けるのは http:// と https:// のリンクだけです';
  if (parsed.username !== '' || parsed.password !== '') return 'ユーザー名やパスワードを含む URL は開けません';
  if (!parsed.hostname) return 'URL に接続先がありません';
  const normalizedUrl = parsed.href;
  if (normalizedUrl.length > EXTERNAL_URL_MAX) return 'URL が長すぎます（2048 文字まで）';
  if (!/^[\x21-\x7e]+$/.test(normalizedUrl)) return 'URL に制御文字・空白・見えない文字が含まれています';
  return '';
}

async function openExternalLink(href) {
  const refuse = why => showToast('外部リンクを開けませんでした: ' + why);
  if (typeof href !== 'string' || href.length > EXTERNAL_URL_MAX) { refuse('URL が長すぎます（2048 文字まで）'); return; }
  if (IS_TAURI) {
    try { await tauriInvoke('open_external_url', { url: href }); } catch (e) { refuse(errorText(e)); }
    return;
  }
  const checked = checkExternalUrl(href);
  if (checked.error) { refuse(checked.error); return; }
  openLinkConfirm(checked.url);
}

let linkPending = null;
let linkReturnFocus = null;
function openLinkConfirm(url) {
  if (linkPending !== null) { showToast('外部リンクを開けませんでした: 別の外部リンクを確認しています'); return; }
  linkPending = url;
  linkReturnFocus = document.activeElement;
  linkUrlEl.textContent = url;
  linkMod.classList.add('open');
  linkCancelBtn.focus();
}

function closeLinkConfirm() {
  if (linkPending === null) return;
  linkPending = null;
  linkMod.classList.remove('open');
  restoreFocus(linkReturnFocus, ed);
  linkReturnFocus = null;
}

function confirmLinkOpen() {
  const url = linkPending;
  if (url === null) return;
  closeLinkConfirm();
  window.open(url, '_blank', 'noopener,noreferrer');
}
