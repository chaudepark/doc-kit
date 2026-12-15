export function messageOf(run: () => void): string {
  try {
    run();
    return '';
  } catch (error) {
    return error.message;
  }
}
