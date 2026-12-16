export const saveDraft = text => localStorage.setItem('dk-studio-draft', text);
export const forgetFolder = () => localStorage.removeItem('dk-last-folder');
