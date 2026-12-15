import { label } from '../label.ts';

export const savedLabel = (): string => localStorage.getItem('dk-label') ?? label;
