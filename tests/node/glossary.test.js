import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileMd, diagnoseMd, findingMessage } from '../../doc_kit/studio/js/compiler.js';

const findingsOf = (md, code) => diagnoseMd(md).findings.filter(finding => finding.code === code);
const meaningsOf = md => findingsOf(md, 'two-meanings');

test('one abbreviation with two meanings names both lines issue 144', () => {
  const md = '# Access\n\nIAP (Identity-Aware Proxy) guards the admin page.\n\nCoins are sold through IAP（アプリ内課金）.\n';
  assert.deepEqual(meaningsOf(md), [{ code: 'two-meanings', line: 5, term: 'IAP', first: 'Identity-Aware Proxy', firstLine: 3, second: 'アプリ内課金' }]);
  assert.equal(findingMessage('en', meaningsOf(md)[0]), 'IAP has two meanings: "Identity-Aware Proxy" (line 3) and "アプリ内課金" (line 5): keep one meaning per abbreviation; spell one out or give it another name, so its ? balloon explains the right one');

  const shifted = `---\nlead: Two products.\n---\n\n${md}`;
  assert.deepEqual(meaningsOf(shifted).map(f => [f.firstLine, f.line]), [[7, 9]], 'lines count from the top of the file');

  const reversed = '# Access\n\nThe Identity-Aware Proxy (IAP) guards the admin page.\n\nAn In-App Purchase (IAP) sells coins.\n';
  assert.deepEqual(meaningsOf(reversed).map(f => [f.first, f.firstLine, f.second, f.line]), [['Identity-Aware Proxy', 3, 'In-App Purchase', 5]], 'the expansion may come first, with the abbreviation in parentheses');
});

test('a glossary entry whose expansion differs from one in the text is one abbreviation with two meanings issue 144', () => {
  const head = '# Store\n\nCoins are sold through IAP (In-App Purchase).\n\n:::glossary\n- IAP (Identity-Aware Proxy): Checks who you are before a page opens.\n:::\n';
  assert.deepEqual(meaningsOf(head), [{ code: 'two-meanings', line: 6, term: 'IAP', first: 'In-App Purchase', firstLine: 3, second: 'Identity-Aware Proxy' }]);
  const alias = '# Store\n\nCoins are sold through IAP (In-App Purchase).\n\n:::glossary\n- IAP | Identity-Aware Proxy: Checks who you are before a page opens.\n:::\n';
  assert.deepEqual(meaningsOf(alias).map(f => [f.firstLine, f.line, f.second]), [[3, 6, 'Identity-Aware Proxy']], 'an alias that spells the abbreviation is its expansion');
  const japanese = '# Store\n\nCoins are sold through IAP (In-App Purchase).\n\n:::glossary\n- IAP | アイデンティティ認識型プロキシ: 本人確認をしてからページを開く仕組み。\n:::\n';
  assert.deepEqual(meaningsOf(japanese).map(f => f.second), ['アイデンティティ認識型プロキシ']);
});

test('one meaning written several ways and parentheses that are not expansions are no finding issue 144', () => {
  const same = [
    '# 用語',
    '',
    'SSO (Single Sign-On) と SSO（シングルサインオン）と SSO (single sign on) と SSO（シングル・サインオン）。',
    'IAP (In-App Purchase) と IAP（アプリ内課金）。CI (Continuous Integration) と CI（継続的インテグレーション）。',
    'OIDC (OpenID Connect) と OIDC（Entra ID）。JSON (JavaScript Object Notation)。PKCE (Proof Key for Code Exchange)。',
    'API (v2) と API (see below) と API（後述）。SSO（一度のログインで全部使える仕組み）。OT (operational transformation) と OT（操作変換）。',
    '`IAP (Identity-Aware Proxy)` is code.',
    '',
    ':::glossary',
    '- SSO | Single Sign-On: 一度のログインで全部使える仕組み。',
    '- IAP（アプリ内課金）: アプリの中での買い物。',
    ':::',
    '',
  ].join('\n');
  assert.deepEqual(meaningsOf(same), []);
  assert.deepEqual(meaningsOf('# T\n\nIAP (Identity-Aware Proxy) and IAP (identity aware proxy).\n'), [], 'case, spaces and hyphens do not change a meaning');
  assert.deepEqual(meaningsOf('# T\n\nPR (pull requests) and PR (Pull Request). PKCE (Proof Key for Code Exchange) and PKCE (Proof Key Code Exchange).\n'), [], 'nor a plural or a small word');
});

const balloonsOf = md => [...compileMd(md, 'doc.md').bodyHtml.matchAll(/<button type="button" class="dk-term" data-term="([^"]+)"[^>]*>([^<]*)<span class="dk-help"/g)].map(m => `${m[2]}→${m[1]}`);

test('a known term inside a compound word gets its balloon issue 144', () => {
  const md = '# Access\n\nIAPトークンを確認します。\n\n## CI\n\nCI環境とオーケストレーター設定。Identity-Aware Proxy の設定。\n\n:::glossary\n- IAP (Identity-Aware Proxy): Checks who you are before a page opens.\n- CI（継続的インテグレーション）: 変更のたびにテストする仕組み。\n- オーケストレーター: コンテナを配置する仕組み。\n:::\n';
  assert.deepEqual(balloonsOf(md).slice(0, 4), ['IAP→glossary-iap-identity-aware-proxy', 'CI→glossary-ci-継続的インテグレーション', 'オーケストレーター→glossary-オーケストレーター', 'Identity-Aware Proxy→glossary-iap-identity-aware-proxy']);
  assert.deepEqual(balloonsOf('# T\n\nPod (Kubernetes) and Kubernetes.\n\n:::glossary\n- Pod (Kubernetes): The smallest unit.\n:::\n'), ['Pod (Kubernetes)→glossary-pod-kubernetes'], 'a parenthesis that is not an expansion stays part of the name');
});

test('a known term inside a compound word counts as a use of that term issue 144', () => {
  assert.deepEqual(findingsOf('# T\n\nIAPトークンを使う。CI環境で動かす。IAPトークンとCI環境。\n', 'glossary').map(f => f.terms), [[{ term: 'IAP', count: 2 }, { term: 'CI', count: 2 }]]);
  assert.deepEqual(findingsOf('# T\n\nIAP認証を使う。IAP認証で守る。\n\n:::glossary\n- IAP認証: 本人確認をしてからページを開く仕組み。\n:::\n', 'glossary'), [], 'IAP inside the glossary term IAP認証 is a use of IAP認証, which has its balloon');
  assert.deepEqual(findingsOf('# T\n\n本番IAPを使う。IAP認証で守る。本番IAPも。\n\n:::glossary\n- IAP認証: 本人確認をしてからページを開く仕組み。\n:::\n', 'glossary').map(f => f.terms), [[{ term: 'IAP', count: 2 }]], 'IAP outside it still counts');
  assert.deepEqual(findingsOf('# T\n\nIAPトークン and IAPトークン.\n\n:::glossary\n- IAP (Identity-Aware Proxy): Checks who you are.\n:::\n', 'glossary'), []);
});
