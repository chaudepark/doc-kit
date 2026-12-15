export const environmentOf = (): unknown => Reflect.get(process, 'env');
