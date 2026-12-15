export type Mode = 'read' | 'write';

export const modes: readonly Mode[] = ['read', 'write'];

export const firstMode = (): Mode => modes[0] ?? 'read';
