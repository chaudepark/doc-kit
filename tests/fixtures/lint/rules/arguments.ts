export function joined(): string {
  return Array.prototype.join.call(arguments, ',');
}
