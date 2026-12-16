import assert from 'node:assert/strict';
import { test } from 'vitest';
import { type Finding, compileMd, diagnoseMd, findingMessage } from '../../packages/cli/studio/js/compiler.ts';

const findingsOf = (markdown: string, code: string): Finding[] => diagnoseMd(markdown).findings.filter(finding => finding.code === code);
const meaningsOf = (markdown: string): Finding[] => findingsOf(markdown, 'two-meanings');

function onlyFinding(findings: readonly Finding[]): Finding {
  const [first] = findings;
  assert.ok(first, 'a finding');
  return first;
}

test('one abbreviation with two meanings names both lines issue 144', () => {
  const markdown = '# Access\n\nIAP (Identity-Aware Proxy) guards the admin page.\n\nCoins are sold through IAP（アプリ内課金）.\n';
  assert.deepEqual(meaningsOf(markdown), [{ code: 'two-meanings', line: 5, term: 'IAP', first: 'Identity-Aware Proxy', firstLine: 3, second: 'アプリ内課金' }]);
  assert.equal(findingMessage('en', onlyFinding(meaningsOf(markdown))), 'IAP has two meanings: "Identity-Aware Proxy" (line 3) and "アプリ内課金" (line 5): keep one meaning per abbreviation; spell one out or give it another name, so its ? balloon explains the right one');

  const shifted = `---\nlead: Two products.\n---\n\n${markdown}`;
  assert.deepEqual(meaningsOf(shifted).map(finding => [finding.firstLine, finding.line]), [[7, 9]], 'lines count from the top of the file');

  const reversed = '# Access\n\nThe Identity-Aware Proxy (IAP) guards the admin page.\n\nAn In-App Purchase (IAP) sells coins.\n';
  assert.deepEqual(meaningsOf(reversed).map(finding => [finding.first, finding.firstLine, finding.second, finding.line]), [['Identity-Aware Proxy', 3, 'In-App Purchase', 5]], 'the expansion may come first, with the abbreviation in parentheses');
});

test('a glossary entry whose expansion differs from one in the text is one abbreviation with two meanings issue 144', () => {
  const head = '# Store\n\nCoins are sold through IAP (In-App Purchase).\n\n:::glossary\n- IAP (Identity-Aware Proxy): Checks who you are before a page opens.\n:::\n';
  assert.deepEqual(meaningsOf(head), [{ code: 'two-meanings', line: 6, term: 'IAP', first: 'In-App Purchase', firstLine: 3, second: 'Identity-Aware Proxy' }]);
  const alias = '# Store\n\nCoins are sold through IAP (In-App Purchase).\n\n:::glossary\n- IAP | Identity-Aware Proxy: Checks who you are before a page opens.\n:::\n';
  assert.deepEqual(meaningsOf(alias).map(finding => [finding.firstLine, finding.line, finding.second]), [[3, 6, 'Identity-Aware Proxy']], 'an alias that spells the abbreviation is its expansion');
  const japanese = '# Store\n\nCoins are sold through IAP (In-App Purchase).\n\n:::glossary\n- IAP | アイデンティティ認識型プロキシ: 本人確認をしてからページを開く仕組み。\n:::\n';
  assert.deepEqual(meaningsOf(japanese).map(finding => finding.second), ['アイデンティティ認識型プロキシ']);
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

const balloonsOf = (markdown: string): string[] =>
  [...compileMd(markdown, 'doc.md').bodyHtml.matchAll(/<button type="button" class="dk-term" data-term="([^"]+)"[^>]*>([^<]*)<span class="dk-help"/g)].map(([, term = '', name = '']) => `${name}→${term}`);

test('a known term inside a compound word gets its balloon issue 144', () => {
  const markdown = '# Access\n\nIAPトークンを確認します。\n\n## CI\n\nCI環境とオーケストレーター設定。Identity-Aware Proxy の設定。\n\n:::glossary\n- IAP (Identity-Aware Proxy): Checks who you are before a page opens.\n- CI（継続的インテグレーション）: 変更のたびにテストする仕組み。\n- オーケストレーター: コンテナを配置する仕組み。\n:::\n';
  assert.deepEqual(balloonsOf(markdown).slice(0, 4), ['IAP→glossary-iap-identity-aware-proxy', 'CI→glossary-ci-継続的インテグレーション', 'オーケストレーター→glossary-オーケストレーター', 'Identity-Aware Proxy→glossary-iap-identity-aware-proxy']);
  assert.deepEqual(balloonsOf('# T\n\nPod (Kubernetes) and Kubernetes.\n\n:::glossary\n- Pod (Kubernetes): The smallest unit.\n:::\n'), ['Pod (Kubernetes)→glossary-pod-kubernetes'], 'a parenthesis that is not an expansion stays part of the name');
});

test('a known term inside a compound word counts as a use of that term issue 144', () => {
  assert.deepEqual(findingsOf('# T\n\nIAPトークンを使う。CI環境で動かす。IAPトークンとCI環境。\n', 'glossary').map(finding => finding.terms), [[{ term: 'IAP', count: 2 }, { term: 'CI', count: 2 }]]);
  assert.deepEqual(findingsOf('# T\n\nIAP認証を使う。IAP認証で守る。\n\n:::glossary\n- IAP認証: 本人確認をしてからページを開く仕組み。\n:::\n', 'glossary'), [], 'IAP inside the glossary term IAP認証 is a use of IAP認証, which has its balloon');
  assert.deepEqual(findingsOf('# T\n\n本番IAPを使う。IAP認証で守る。本番IAPも。\n\n:::glossary\n- IAP認証: 本人確認をしてからページを開く仕組み。\n:::\n', 'glossary').map(finding => finding.terms), [[{ term: 'IAP', count: 2 }]], 'IAP outside it still counts');
  assert.deepEqual(findingsOf('# T\n\nIAPトークン and IAPトークン.\n\n:::glossary\n- IAP (Identity-Aware Proxy): Checks who you are.\n:::\n', 'glossary'), []);
});

const termsFound = (markdown: string): unknown[] => findingsOf(markdown, 'glossary').map(finding => [finding.line, finding.terms]);

function assertKeyPlacesNeedADefinition(): void {
  const terms = termsFound;
  assert.deepEqual(terms('---\nlead: Move every login to OIDC by March.\n---\n\n# Plan\n\nWe start next week.\n'), [[2, [{ term: 'OIDC', count: 1 }]]], 'the finding points at the lead');
  assert.deepEqual(terms('# Plan\n\n## RBAC rollout\n\nWe start next week.\n'), [[3, [{ term: 'RBAC', count: 1 }]]]);
  assert.deepEqual(terms('# Plan\n\n:::tldr\n- Ship the SBOM by Friday.\n:::\n'), [[4, [{ term: 'SBOM', count: 1 }]]]);
  assert.deepEqual(terms('---\nlead: Move to OIDC.\n---\n\n# Plan\n\nXYZQ and XYZQ, then OIDC.\n'), [[2, [{ term: 'XYZQ', count: 2 }, { term: 'OIDC', count: 2 }]]], 'a term in the lead counts its uses in the body too');
}

function assertTheFindingNamesTheKeyPlaces(): void {
  const lead = onlyFinding(findingsOf('---\nlead: Move every login to OIDC by March.\n---\n\n# Plan\n\nWe start next week.\n', 'glossary'));
  assert.equal(findingMessage('en', lead), 'terms a newcomer may not know are not explained, some used once in the lead, a TL;DR or a heading: OIDC (1x); define them in :::glossary');
  assert.equal(onlyFinding(findingsOf('# T\n\nXYZQ and XYZQ.\n', 'glossary')).inKeyPlaces, undefined, 'a finding of frequent terms only keeps its shape and its words');
}

function assertExplainedAndCommonTermsNeedNoDefinition(): void {
  const terms = termsFound;
  assert.deepEqual(terms('# Plan\n\nUse XYZQ once.\n'), [], 'once in the body is not a key place');
  assert.deepEqual(terms('# Plan\n\n## HTML output\n\nText.\n'), [], 'a common abbreviation needs no definition');
  assert.deepEqual(terms('# Plan\n\n## SBOM (Software Bill of Materials)\n\nText.\n'), [], 'an abbreviation expanded in the text is explained');
  assert.deepEqual(terms('# Plan\n\n## Test-first (TDD)\n\n## SBOM（部品の一覧）\n\nText.\n'), [], 'so is one glossed in parentheses');
  assert.deepEqual(terms('# Plan\n\n## SBOM\n\nText.\n\n:::glossary\n- SBOM: A list of what a program is built from.\n:::\n'), []);
  assert.deepEqual(terms('# Plan\n\n```\n## SBOM\n```\n'), [], 'code is not a heading');
}

test('an unexplained abbreviation used once in the lead, a TL;DR or a heading needs a definition issue 144', () => {
  assertKeyPlacesNeedADefinition();
  assertTheFindingNamesTheKeyPlaces();
  assertExplainedAndCommonTermsNeedNoDefinition();
});

test('plain japanese words are never flagged, however often and wherever they appear issue 144', () => {
  const markdown = [
    '---', 'lead: ファイルとデータの扱いをまとめます。', '---', '', '# データの扱い', '', ':::tldr', '- ファイルとデータを分けます。', '- メッセージはサーバーに送ります。', ':::', '',
    '## ファイルとデータ', '', 'ファイルを開きます。データを読みます。', '', 'ファイルを閉じます。データを書きます。', '', '## ユーザーとページ', '', 'ユーザーがページを開きます。ユーザーがボタンを押します。', '',
  ].join('\n');
  assert.deepEqual(findingsOf(markdown, 'glossary'), []);
});
