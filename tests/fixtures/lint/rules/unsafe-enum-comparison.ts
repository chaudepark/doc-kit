enum Mode {
  Read = 'r',
}
export const isRead = (mode: Mode): boolean => mode === 'r';
