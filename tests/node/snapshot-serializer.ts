import type { SnapshotSerializer } from 'vitest';

const NOT_PRINTABLE_AS_IS = /[\u0000-\u0008\u000b-\u001f\u007f]/u;

const serializer: SnapshotSerializer = {
  test: (value: unknown) => typeof value === 'string' && NOT_PRINTABLE_AS_IS.test(value),
  serialize: (value: unknown) => `json ${JSON.stringify(value)}`,
};

export default serializer;
