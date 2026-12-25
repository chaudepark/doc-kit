import { rootElement } from './dom.ts';
import { readerTextFor } from './schemas/reader-text.ts';
import type { ReaderTextKey } from './schemas/reader-text.ts';

type TemplateValues={readonly readingTime:{readonly mins:string};readonly simpleViewNotice:{readonly foldedCount:number};readonly checklistProgress:{readonly done:number;readonly total:number};readonly searchMatches:{readonly count:number}};
type TemplateKey=keyof TemplateValues;
const textOfPageLanguage=readerTextFor(rootElement.lang);
const readerText:(key:Exclude<ReaderTextKey,TemplateKey>)=>string=textOfPageLanguage;
const filledTemplate=(template:string,values:Readonly<Record<string,string|number>>):string=>template.replace(/\{(\w+)\}/g,(whole:string,name:string)=>Object.hasOwn(values,name)?String(values[name]):whole);
const filledReaderText=<Key extends TemplateKey>(key:Key,values:TemplateValues[Key]):string=>filledTemplate(textOfPageLanguage(key),values);
export { filledReaderText, readerText };
