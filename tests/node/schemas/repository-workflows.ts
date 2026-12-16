import { type Document, type Pair, isMap, isPair, isScalar, parseDocument, visit } from 'yaml';

export type YamlValue = string | number | boolean | null | readonly YamlValue[] | YamlRecord;

export interface YamlRecord {
  readonly [key: string]: YamlValue;
}

export interface WorkflowStep {
  readonly name: string | undefined;
  readonly id: string | undefined;
  readonly uses: string | undefined;
  readonly run: string | undefined;
  readonly condition: string | undefined;
  readonly inputs: Readonly<Record<string, string>>;
  readonly env: Readonly<Record<string, string>>;
}

export interface WorkflowJob {
  readonly id: string;
  readonly needs: readonly string[];
  readonly condition: string | undefined;
  readonly environment: string | undefined;
  readonly permissions: Readonly<Record<string, string>>;
  readonly matrix: Readonly<Record<string, readonly string[]>>;
  readonly timeoutMinutes: string | undefined;
  readonly steps: readonly WorkflowStep[];
  readonly text: string;
}

export interface PinnedAction {
  readonly action: string;
  readonly ref: string;
  readonly comment: string;
}

export interface Workflow {
  readonly triggers: YamlValue;
  readonly permissions: Readonly<Record<string, string>>;
  readonly concurrency: Readonly<Record<string, string>>;
  readonly env: Readonly<Record<string, string>>;
  readonly jobs: readonly WorkflowJob[];
  readonly actions: readonly PinnedAction[];
}

const EVERY_SCOPE = '*';
const NOT_AN_ACTION = /^(?:\.\/|docker:\/\/)/;

const isRecord = (value: unknown): value is YamlRecord => typeof value === 'object' && value !== null && !Array.isArray(value);

function yamlValue(value: unknown, where: string): YamlValue {
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.map((item: unknown, index) => yamlValue(item, `${where}[${index}]`));
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, yamlValue(item, `${where}.${key}`)]));
  throw new TypeError(`${where} is not a YAML scalar, list or mapping`);
}

function recordOf(value: YamlValue | undefined, where: string): YamlRecord {
  if (value === undefined || value === null) return {};
  if (isRecord(value)) return value;
  throw new TypeError(`${where} is not a mapping`);
}

function scalarText(value: YamlValue | undefined, where: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'object') throw new TypeError(`${where} is not a scalar`);
  return String(value);
}

function textsOf(value: YamlValue | undefined, where: string): readonly string[] {
  if (Array.isArray(value)) return value.map((item: YamlValue) => (typeof item === 'object' && item !== null ? JSON.stringify(item) : String(item)));
  const text = scalarText(value, where);
  return text === undefined ? [] : [text];
}

function scalarsOf(value: YamlValue | undefined, where: string): Readonly<Record<string, string>> {
  const entries = Object.entries(recordOf(value, where)).map(([key, item]): [string, string] => [key, scalarText(item, `${where}.${key}`) ?? '']);
  return Object.fromEntries(entries);
}

function permissionsOf(value: YamlValue | undefined, where: string): Readonly<Record<string, string>> {
  if (typeof value === 'string') return { [EVERY_SCOPE]: value };
  return scalarsOf(value, where);
}

function environmentName(value: YamlValue | undefined, where: string): string | undefined {
  if (isRecord(value)) return scalarText(value['name'], `${where}.name`);
  return scalarText(value, where);
}

function matrixOf(strategy: YamlValue | undefined, where: string): Readonly<Record<string, readonly string[]>> {
  const matrix = recordOf(strategy, where)['matrix'];
  if (typeof matrix === 'string') return { [EVERY_SCOPE]: [matrix] };
  return Object.fromEntries(Object.entries(recordOf(matrix, `${where}.matrix`)).map(([key, item]) => [key, textsOf(item, `${where}.matrix.${key}`)]));
}

function stepOf(value: YamlValue, where: string): WorkflowStep {
  const step = recordOf(value, where);
  return {
    name: scalarText(step['name'], `${where}.name`),
    id: scalarText(step['id'], `${where}.id`),
    uses: scalarText(step['uses'], `${where}.uses`),
    run: scalarText(step['run'], `${where}.run`),
    condition: scalarText(step['if'], `${where}.if`),
    inputs: scalarsOf(step['with'], `${where}.with`),
    env: scalarsOf(step['env'], `${where}.env`),
  };
}

function stepsOf(value: YamlValue | undefined, where: string): readonly WorkflowStep[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new TypeError(`${where} is not a list`);
  return value.map((step: YamlValue, index) => stepOf(step, `${where}[${index}]`));
}

function jobOf(id: string, value: YamlValue, text: string): WorkflowJob {
  const job = recordOf(value, `jobs.${id}`);
  return {
    id,
    needs: textsOf(job['needs'], `jobs.${id}.needs`),
    condition: scalarText(job['if'], `jobs.${id}.if`),
    environment: environmentName(job['environment'], `jobs.${id}.environment`),
    permissions: permissionsOf(job['permissions'], `jobs.${id}.permissions`),
    matrix: matrixOf(job['strategy'], `jobs.${id}.strategy`),
    timeoutMinutes: scalarText(job['timeout-minutes'], `jobs.${id}.timeout-minutes`),
    steps: stepsOf(job['steps'], `jobs.${id}.steps`),
    text,
  };
}

function jobPairs(document: Document): readonly Pair[] {
  const root = document.contents;
  const jobs = isMap(root) ? root.get('jobs', true) : undefined;
  if (!isMap(jobs)) throw new TypeError('the workflow has no jobs: mapping');
  return jobs.items.filter(item => isPair(item));
}

function jobText(pair: Pair, source: string): readonly [string, string] {
  const { key, value } = pair;
  if (!isScalar(key) || !isMap(value)) throw new TypeError('a job is not a named mapping');
  const [start] = key.range ?? [];
  const [, , end] = value.range ?? [];
  if (start === undefined || end === undefined) throw new TypeError(`job ${String(key.value)} has no source range`);
  return [String(key.value), source.slice(start, end)];
}

const jobTexts = (document: Document, source: string): ReadonlyMap<string, string> => new Map(jobPairs(document).map(pair => jobText(pair, source)));

function pinOf(uses: string, comment: string): PinnedAction {
  const separator = uses.lastIndexOf('@');
  if (separator === -1) return { action: uses, ref: '', comment };
  return { action: uses.slice(0, separator), ref: uses.slice(separator + 1), comment };
}

function actionsOf(document: Document): readonly PinnedAction[] {
  const actions: PinnedAction[] = [];
  visit(document, {
    Pair(_, pair) {
      if (!isScalar(pair.key) || pair.key.value !== 'uses' || !isScalar(pair.value)) return;
      const uses = String(pair.value.value);
      if (!NOT_AN_ACTION.test(uses)) actions.push(pinOf(uses, `#${pair.value.comment ?? ''}`));
    },
  });
  return actions;
}

function parsedDocument(source: string): Document {
  const document = parseDocument(source, { prettyErrors: false });
  const [problem] = [...document.errors, ...document.warnings];
  if (problem !== undefined) throw new TypeError(`the workflow is not valid YAML: ${problem.message}`);
  return document;
}

export function parseWorkflow(source: string): Workflow {
  const document = parsedDocument(source);
  const plain: unknown = document.toJS();
  const workflow = recordOf(yamlValue(plain, 'the workflow'), 'the workflow');
  const texts = jobTexts(document, source);
  return {
    triggers: workflow['on'] ?? null,
    permissions: permissionsOf(workflow['permissions'], 'permissions'),
    concurrency: scalarsOf(workflow['concurrency'], 'concurrency'),
    env: scalarsOf(workflow['env'], 'env'),
    jobs: Object.entries(recordOf(workflow['jobs'], 'jobs')).map(([id, job]) => jobOf(id, job, texts.get(id) ?? '')),
    actions: actionsOf(document),
  };
}

export function jobNamed(workflow: Workflow, id: string): WorkflowJob {
  const job = workflow.jobs.find(candidate => candidate.id === id);
  if (job === undefined) throw new Error(`the workflow has no ${id} job`);
  return job;
}

export function stepNamed(job: WorkflowJob, name: string): WorkflowStep {
  const step = job.steps.find(candidate => candidate.name === name);
  if (step === undefined) throw new Error(`${job.id} has no step named ${name}`);
  return step;
}

export const scriptOf = (job: WorkflowJob): string => job.steps.flatMap(step => (step.run === undefined ? [] : [step.run])).join('\n');

export const stepConditions = (job: WorkflowJob): readonly (string | undefined)[] => [job.condition, ...job.steps.map(step => step.condition)];

export const stepNames = (workflow: Workflow): readonly (string | undefined)[] => workflow.jobs.flatMap(job => job.steps.map(step => step.name));

export const grantsWrite = (job: WorkflowJob): boolean => Object.values(job.permissions).some(access => access.includes('write'));

export const usesOf = (job: WorkflowJob): readonly string[] => job.steps.flatMap(step => (step.uses === undefined ? [] : [step.uses]));

export function nodeVersions(workflow: Workflow): readonly string[] {
  const pinned = workflow.jobs.flatMap(job => job.steps.flatMap(step => step.inputs['node-version'] ?? []));
  return [...pinned, ...workflow.jobs.flatMap(job => job.matrix['node'] ?? [])];
}
