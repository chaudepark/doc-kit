export const files = () => fetch('/__api/files');
export const file = path => fetch(`/__api/file?path=${encodeURIComponent(path)}`);
export const sameFile = path => fetch('/__api/file?path=' + encodeURIComponent(path), { method: 'GET' });
export const request = { fetch: 'files' };
