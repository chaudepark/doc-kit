import { elementById } from './dom.ts';
import { pageDataOf } from './schemas/page-data.ts';
import type { PageData } from './schemas/page-data.ts';

const pageDataElement=elementById('dk-data');
let lastParsedPageDataText:string|null=null,lastParsedPageData:PageData=pageDataOf('{}');
const pageDataText=():string=>pageDataElement?pageDataElement.textContent||'{}':'{}';
const pageDataReparsedWhenItsTextChanged=():PageData=>{
const text=pageDataText();
if(text===lastParsedPageDataText)return lastParsedPageData;
lastParsedPageDataText=text;
lastParsedPageData=pageDataOf(text);
return lastParsedPageData;
};
export { pageDataReparsedWhenItsTextChanged };
