// External links from the preview (#109). Studio never navigates for them: the desktop app hands the
// link as written to Rust (open_external_url checks it, asks natively, and opens the OS browser); the
// browser host checks it the same way here, shows it in full in its own dialog, and opens a new tab.
const EXTERNAL_URL_MAX = 2048;
// Control, whitespace, invisible and bidi characters (and "\"), which could make a URL read as another
const EXTERNAL_URL_HIDDEN = /[\p{Cc}\p{White_Space}\\­͏؜ᅟᅠ឴឵᠋-᠏​-‏‪-‮⁠-⁯ㅤ︀-️﻿ﾠ￰-￻\u{E0000}-\u{E0FFF}]/u;

// The same rules and reasons as dockit-core's check_external_url: { url } in normalized ASCII form
// (punycode host, percent-encoded path), or { error }
function checkExternalUrl(raw) {
  const no = error => ({ error });
  if (typeof raw !== 'string' || raw === '') return no('URL が空です');
  if (new TextEncoder().encode(raw).length > EXTERNAL_URL_MAX) return no('URL が長すぎます（2048 文字まで）');
  if (EXTERNAL_URL_HIDDEN.test(raw)) return no('URL に制御文字・空白・見えない文字が含まれています');
  const m = /^https?:\/\//i.exec(raw);
  if (!m) return no('開けるのは http:// と https:// のリンクだけです');
  const after = raw.slice(m[0].length);
  if (after === '' || after.startsWith('/')) return no('URL に接続先がありません');
  let u;
  try { u = new URL(raw); } catch (_) { return no('URL として読めません'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return no('開けるのは http:// と https:// のリンクだけです');
  if (u.username !== '' || u.password !== '') return no('ユーザー名やパスワードを含む URL は開けません');
  if (!u.hostname) return no('URL に接続先がありません');
  const url = u.href;
  if (url.length > EXTERNAL_URL_MAX) return no('URL が長すぎます（2048 文字まで）');
  if (!/^[\x21-\x7e]+$/.test(url)) return no('URL に制御文字・空白・見えない文字が含まれています');
  return { url };
}

async function openExternalLink(href) {
  const refuse = why => showToast('外部リンクを開けませんでした: ' + why);
  // The preview sends at most one character past the limit, so a longer link is never cut short
  if (typeof href !== 'string' || href.length > EXTERNAL_URL_MAX) { refuse('URL が長すぎます（2048 文字まで）'); return; }
  if (IS_TAURI) {
    try { await tauriInvoke('open_external_url', { url: href }); } catch (e) { refuse(errorText(e)); }
    return;
  }
  const checked = checkExternalUrl(href);
  if (checked.error) { refuse(checked.error); return; }
  openLinkConfirm(checked.url);
}

// Browser host: Studio's own dialog. キャンセル has the focus, so Enter does nothing; one at a time.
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
