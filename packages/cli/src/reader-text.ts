type ReaderText={
readonly switchToDark:string;readonly switchToLight:string;readonly hideDeepBlock:string;readonly showDeepBlock:string;
readonly readingTime:(mins:string)=>string;readonly simpleViewNotice:(foldedCount:number)=>string;readonly fullViewNotice:string;
readonly listen:string;readonly stopListening:string;readonly speechLang:string;readonly noSearchMatches:string;readonly copied:string;
readonly checklistProgress:(done:number,total:number)=>string;
};
declare const __READER_TEXT__:ReaderText;
const READER_TEXT=__READER_TEXT__;
export { READER_TEXT };
