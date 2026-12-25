import { fieldOf, isObject, parsedJsonOrEmptyObject, textOf } from './page-data.ts';

type ReaderTextKey='switchToDark'|'switchToLight'|'hideDeepBlock'|'showDeepBlock'|'readingTime'|'simpleViewNotice'|'fullViewNotice'|'listen'|'stopListening'|'speechLang'|'noSearchMatches'|'copied'|'checklistProgress'|'speechSlow'|'speechNormal'|'speechFast'|'searchMatches'|'speechThen';
const READER_TEXT_JSON='__READER_TEXT__';
const readerTextsOfLanguage=(lang:string):unknown=>{
const readerText=parsedJsonOrEmptyObject(READER_TEXT_JSON),byLanguage=fieldOf(readerText,'byLanguage');
return isObject(byLanguage)&&Object.hasOwn(byLanguage,lang)?fieldOf(byLanguage,lang):fieldOf(readerText,'fallback');
};
const readerTextFor=(lang:string):((key:ReaderTextKey)=>string)=>{
const texts=readerTextsOfLanguage(lang);
return key=>textOf(texts,key);
};
export type { ReaderTextKey };
export { readerTextFor };
