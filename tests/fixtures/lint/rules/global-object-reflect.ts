export const storageOf = (): unknown => Reflect.get(window, 'localStorage');
