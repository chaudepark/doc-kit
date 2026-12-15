import { splitLines, stripStart, strip } from '../../../scripts/hooks/schemas/text.ts';

export interface WorkflowStep {
  name: string | undefined;
  run: string | undefined;
}

export interface WorkflowJob {
  readonly name: string;
  readonly body: string;
}

export interface PinnedAction {
  readonly action: string;
  readonly ref: string;
  readonly comment: string;
}

type StepKey = 'name' | 'run';

interface OpenBlock {
  readonly at: number;
  readonly key: StepKey;
}

interface StepReader {
  readonly steps: WorkflowStep[];
  itemsAt: number | undefined;
  block: OpenBlock | undefined;
}

interface StepEntry {
  readonly key: StepKey;
  readonly value: string;
}

const STEP_KEY = /^(\s*)(- )?([\w-]+): ?(.*)$/;
const STEPS_LINE = /^\s*steps:$/;
const JOB_HEADER = /^ {2}([a-z][\w-]*):\n/m;
const PERMISSIONS_BLOCK = /^ {4}permissions:\n((?: {6}[\w-]+: \w+\n)+)/m;
const SCOPE = /([\w-]+): (\w+)/g;
const ACTION_REFERENCE = /^\s*-?\s*uses:\s*([^\s#]+)/gm;
const PINNED_ACTION = /^\s*-?\s*uses:\s*([^\s@#]+)@(\S+)[ \t]*(#[^\n]*)?$/gm;
const NODE_VERSION = /^\s*node-version:\s*(.+?)\s*$/gm;
const NODE_MATRIX = /^\s*node:\s*\[(.*)\]/gm;
const QUOTED = /"([^"]+)"/g;
const OUTER_QUOTES = /^["']+|["']+$/g;

const indentOf = (line: string): number => line.length - stripStart(line).length;

function appendToBlock(reader: StepReader, line: string): boolean {
  const block = reader.block;
  if (block === undefined) return false;
  const inside = strip(line) === '' || indentOf(line) > block.at;
  reader.block = inside ? block : undefined;
  const step = reader.steps.at(-1);
  if (!inside || step === undefined) return inside;
  step[block.key] = `${step[block.key] ?? ''}${strip(line)}\n`;
  return true;
}

interface StepLine {
  readonly indent: string;
  readonly dash: string;
  readonly key: string;
  readonly value: string;
}

function stepLine(line: string): StepLine | undefined {
  const found = STEP_KEY.exec(line);
  if (found === null) return undefined;
  const [, indent = '', dash = '', key = '', value = ''] = found;
  return { indent, dash, key, value };
}

function stepEntry(line: string, itemsAt: number, steps: WorkflowStep[]): StepEntry | undefined {
  const fields = stepLine(line);
  if (fields === undefined) return undefined;
  const { indent, dash, key, value } = fields;
  if (dash !== '' && indent.length === itemsAt) steps.push({ name: undefined, run: undefined });
  if (indent.length + dash.length !== itemsAt + 2) return undefined;
  if (key !== 'name' && key !== 'run') return undefined;
  return { key, value };
}

function recordStepKey(reader: StepReader, itemsAt: number, line: string): void {
  const entry = stepEntry(line, itemsAt, reader.steps);
  const step = reader.steps.at(-1);
  if (entry === undefined || step === undefined) return;
  const opensBlock = entry.value === '|' || entry.value === '>';
  step[entry.key] = opensBlock ? '' : strip(entry.value);
  if (opensBlock) reader.block = { at: itemsAt + 2, key: entry.key };
}

function readStepLine(reader: StepReader, line: string): void {
  if (appendToBlock(reader, line) || strip(line) === '') return;
  const indent = indentOf(line);
  if (STEPS_LINE.test(line)) {
    reader.itemsAt = indent + 2;
    return;
  }
  if (reader.itemsAt !== undefined && indent < reader.itemsAt) reader.itemsAt = undefined;
  if (reader.itemsAt === undefined) return;
  recordStepKey(reader, reader.itemsAt, line);
}

export function workflowSteps(workflow: string): WorkflowStep[] {
  const reader: StepReader = { steps: [], itemsAt: undefined, block: undefined };
  for (const line of splitLines(workflow)) readStepLine(reader, line);
  return reader.steps;
}

export function workflowJobs(workflow: string): WorkflowJob[] {
  const start = workflow.indexOf('\njobs:\n');
  if (start === -1) throw new Error('the workflow has no jobs: block');
  const parts = workflow.slice(start).split(JOB_HEADER).slice(1);
  const jobs: WorkflowJob[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) jobs.push({ name: parts[i] ?? '', body: parts[i + 1] ?? '' });
  return jobs;
}

export function jobPermissions(body: string): Record<string, string> {
  const block = PERMISSIONS_BLOCK.exec(body);
  if (block === null) return {};
  return Object.fromEntries([...(block[1] ?? '').matchAll(SCOPE)].map(([, scope = '', access = '']) => [scope, access]));
}

export const actionReferences = (workflow: string): string[] => [...workflow.matchAll(ACTION_REFERENCE)].map(([, reference = '']) => reference);

export function pinnedActions(workflow: string): PinnedAction[] {
  const uses = [...workflow.matchAll(PINNED_ACTION)].map(([, action = '', ref = '', comment = '']) => ({ action, ref, comment }));
  return uses.filter(use => !use.action.startsWith('./'));
}

function matrixNodeVersions(workflow: string): string[] {
  const lines = [...workflow.matchAll(NODE_MATRIX)].map(([, line = '']) => line);
  return lines.flatMap(line => [...line.matchAll(QUOTED)].map(([, version = '']) => version));
}

export function nodeVersions(workflow: string): string[] {
  const pinned = [...workflow.matchAll(NODE_VERSION)].map(([, raw = '']) => raw.replace(OUTER_QUOTES, ''));
  return [...pinned, ...matrixNodeVersions(workflow)];
}
