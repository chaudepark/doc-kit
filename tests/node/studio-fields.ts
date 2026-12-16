import assert from 'node:assert/strict';
import { HTMLInputElement, HTMLTextAreaElement } from 'happy-dom';
import { callMethod } from './schemas/studio-values.ts';
import type { Studio } from './studio-dom.ts';

export function editorOf(studio: Studio): HTMLTextAreaElement {
  const editor = studio.byId('ed');
  assert.ok(editor instanceof HTMLTextAreaElement, '#ed is a textarea');
  return editor;
}

export function typeOver(editor: HTMLTextAreaElement, text: string): void {
  editor.focus();
  editor.select();
  callMethod(editor.ownerDocument, 'execCommand', ['insertText', false, text]);
}

export function inputById(studio: Studio, id: string): HTMLInputElement {
  const input = studio.byId(id);
  assert.ok(input instanceof HTMLInputElement, `#${id} is an input`);
  return input;
}
