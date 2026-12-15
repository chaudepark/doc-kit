const rootElement=document.documentElement;
const eventElement=(event:Event):Element|null=>event.target instanceof Element?event.target:null;
const restartFlash=(element:HTMLElement):void=>{element.classList.remove('dk-flash');void element.offsetWidth;element.classList.add('dk-flash');};
const focusIfFocusable=(element:Element|null):void=>{if(element instanceof HTMLElement||element instanceof SVGElement)element.focus();};
const setHidden=(element:Element,hidden:boolean):void=>{if(element instanceof HTMLElement)element.hidden=hidden;};
const isTypingInField=():boolean=>['INPUT','TEXTAREA'].includes(document.activeElement?.tagName??'');
export { eventElement, focusIfFocusable, isTypingInField, restartFlash, rootElement, setHidden };
