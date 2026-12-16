const store = window.localStorage;

export const remember = value => store.setItem('dk-studio-draft', value);
