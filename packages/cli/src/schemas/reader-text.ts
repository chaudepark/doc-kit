import { fieldOf, parsedJsonOrEmptyObject, textOf } from './page-data.ts';

type ReaderTemplates={
readonly switchToDark:string;readonly switchToLight:string;readonly hideDeepBlock:string;readonly showDeepBlock:string;
readonly readingTime:string;readonly simpleViewNotice:string;readonly fullViewNotice:string;
readonly listen:string;readonly stopListening:string;readonly speechLang:string;readonly noSearchMatches:string;readonly copied:string;
readonly checklistProgress:string;
};
const READER_TEXT_JSON='__READER_TEXT__';
const readerTextsOfLanguage=(lang:string):unknown=>{
const readerText=parsedJsonOrEmptyObject(READER_TEXT_JSON),byLanguage=fieldOf(readerText,'byLanguage');
return typeof byLanguage==='object'&&byLanguage!==null&&Object.hasOwn(byLanguage,lang)?fieldOf(byLanguage,lang):fieldOf(readerText,'fallback');
};
const readerTemplatesFor=(lang:string):ReaderTemplates=>{
const texts=readerTextsOfLanguage(lang);
return{
switchToDark:textOf(texts,'switchToDark'),switchToLight:textOf(texts,'switchToLight'),hideDeepBlock:textOf(texts,'hideDeepBlock'),showDeepBlock:textOf(texts,'showDeepBlock'),
readingTime:textOf(texts,'readingTime'),simpleViewNotice:textOf(texts,'simpleViewNotice'),fullViewNotice:textOf(texts,'fullViewNotice'),
listen:textOf(texts,'listen'),stopListening:textOf(texts,'stopListening'),speechLang:textOf(texts,'speechLang'),noSearchMatches:textOf(texts,'noSearchMatches'),copied:textOf(texts,'copied'),
checklistProgress:textOf(texts,'checklistProgress'),
};
};
export type { ReaderTemplates };
export { readerTemplatesFor };
