class Base {
  run(): string {
    return 'base';
  }
}

export class Child extends Base {
  run(): string {
    return 'child';
  }
}
