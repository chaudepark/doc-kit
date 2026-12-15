import { rootElement } from './dom.ts';
import { readerTemplatesFor } from './schemas/reader-text.ts';
import type { ReaderTemplates } from './schemas/reader-text.ts';

type ReaderText={
readonly switchToDark:string;readonly switchToLight:string;readonly hideDeepBlock:string;readonly showDeepBlock:string;
readonly readingTime:(mins:string)=>string;readonly simpleViewNotice:(foldedCount:number)=>string;readonly fullViewNotice:string;
readonly listen:string;readonly stopListening:string;readonly speechLang:string;readonly noSearchMatches:string;readonly copied:string;
readonly checklistProgress:(done:number,total:number)=>string;
};
type TemplateValues=Readonly<Record<string,string|number>>;
const filledTemplate=(template:string,values:TemplateValues):string=>template.replace(/\{(\w+)\}/g,(whole:string,name:string)=>Object.hasOwn(values,name)?String(values[name]):whole);
const readerTextOf=(templates:ReaderTemplates):ReaderText=>({
...templates,
readingTime:mins=>filledTemplate(templates.readingTime,{mins}),
simpleViewNotice:foldedCount=>filledTemplate(templates.simpleViewNotice,{foldedCount}),
checklistProgress:(done,total)=>filledTemplate(templates.checklistProgress,{done,total}),
});
const READER_TEXT=readerTextOf(readerTemplatesFor(rootElement.lang));
export { READER_TEXT };
