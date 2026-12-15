import { greeting } from './sibling.ts';

export const shout = (): string => greeting().toUpperCase();
