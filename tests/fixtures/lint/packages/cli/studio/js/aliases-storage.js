const store = localStorage;

export const remember = value => store.setItem('dk-tracking', value);
