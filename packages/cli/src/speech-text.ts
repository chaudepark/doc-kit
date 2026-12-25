import { firstMatching } from './dom.ts';
import { readerText } from './reader-text.ts';
import { isSimpleView } from './views.ts';

const spokenText=(element:Element):string=>{
const copy=element.cloneNode(true);if(!(copy instanceof Element))return'';
copy.querySelectorAll('.dk-help,.dk-sec-num,.dk-anchor,.dk-speak-sec,.dk-code,pre,rp,button:not(.dk-term)').forEach(node=>node.remove());
copy.querySelectorAll('ruby').forEach(ruby=>ruby.replaceChildren(...ruby.querySelectorAll('rt')));
copy.querySelectorAll('svg').forEach(drawing=>drawing.replaceWith([...drawing.querySelectorAll('title,desc')].map(words=>words.textContent).join(': ')));
return(copy.textContent||'').replace(/\s*\u2192\s*/g,readerText('speechThen')).replace(/\s*\u2014\s*/g,', ').replace(/\s+/g,' ').trim();
};
const cellText=(cell:Element,columnHeader:Element|undefined):string=>{
const heading=columnHeader&&cell.tagName==='TD'?spokenText(columnHeader):'';
return(heading&&`${heading}: `)+spokenText(cell);
};
const textToRead=(block:Element):string=>{
if(block.tagName==='IMG')return block.getAttribute('alt')??'';
if(block.tagName!=='TR')return spokenText(block);
const columnHeaders=block.closest('table')?.querySelectorAll('thead>tr>th');
return[...block.children].map((cell,column)=>cellText(cell,columnHeaders?.[column])).join(', ');
};
const isReadAloudBlock=(block:Element):boolean=>{
if(block.closest('.dk-toc,.dk-code,.dk-topbar,.dk-tabs,.dk-book'))return false;
if(isSimpleView()&&block.closest('.dk-deep:not(.is-expanded)'))return false;
if(!(block instanceof HTMLElement)||block.offsetParent===null)return false;
return textToRead(block).length>0;
};
const blocksOfSectionStartingAt=(blocks:readonly Element[],sectionHeading:Element):Element[]=>{
const start=blocks.indexOf(sectionHeading);if(start<0)return[];
const section=blocks.slice(start);
const nextSection=section.findIndex((block,index)=>index>0&&block.tagName==='H2');
return nextSection<0?section:section.slice(0,nextSection);
};
const collectBlocks=(sectionHeading:Element|null):Element[]=>{
const shell=firstMatching('.dk-shell');if(!shell)return[];
const blocks=[...shell.querySelectorAll('h1,h2,h3,p,li,blockquote,dt,dd,tbody>tr,img[alt],.dk-flow')].filter(isReadAloudBlock);
if(!sectionHeading)return blocks;
return blocksOfSectionStartingAt(blocks,sectionHeading);
};
export { collectBlocks, textToRead };
