export const show = (element, name) => {
  element.innerHTML = unwrapMarkup(html`<b>${name}</b>`);
  element.innerHTML = '<hr>';
};
