type GlossaryEntry={readonly id:string;readonly term:string;readonly aliases:readonly string[];readonly desc:string};
type TermExplanation={readonly title:string;readonly desc:string;readonly href:string};
type SearchHit={readonly q:string;readonly title:string;readonly sub:string;readonly href:string};
type PageData={readonly glossary:readonly GlossaryEntry[];readonly terms:ReadonlyMap<string,TermExplanation>;readonly search:readonly SearchHit[]};
const parsedJsonOrEmptyObject=(text:string):unknown=>{try{return JSON.parse(text);}catch{return{};}};
const isObject=(value:unknown):value is Record<string,unknown>=>typeof value==='object'&&value!==null;
const fieldOf=(value:unknown,key:string):unknown=>isObject(value)?value[key]:undefined;
const textOf=(value:unknown,key:string):string=>{const field=fieldOf(value,key);return typeof field==='string'?field:'';};
const listOf=(value:unknown,key:string):readonly unknown[]=>{const field=fieldOf(value,key);return Array.isArray(field)?field:[];};
const glossaryEntryOf=(entry:unknown):GlossaryEntry=>({id:textOf(entry,'id'),term:textOf(entry,'term'),aliases:listOf(entry,'aliases').filter(alias=>typeof alias==='string'),desc:textOf(entry,'desc')});
const termExplanationOf=([key,term]:readonly [string,unknown]):[string,TermExplanation][]=>isObject(term)?[[key,{title:textOf(term,'title'),desc:textOf(term,'desc'),href:textOf(term,'href')}]]:[];
const termsOf=(value:unknown):ReadonlyMap<string,TermExplanation>=>{const terms=fieldOf(value,'terms');return new Map(isObject(terms)?Object.entries(terms).flatMap(termExplanationOf):[]);};
const searchHitOf=(hit:unknown):SearchHit=>({q:textOf(hit,'q'),title:textOf(hit,'title'),sub:textOf(hit,'sub'),href:textOf(hit,'href')});
const pageDataOf=(text:string):PageData=>{
const parsed=parsedJsonOrEmptyObject(text);
return{glossary:listOf(parsed,'glossary').map(glossaryEntryOf),terms:termsOf(parsed),search:listOf(parsed,'search').map(searchHitOf)};
};
export type { GlossaryEntry, PageData, SearchHit, TermExplanation };
export { fieldOf, isObject, pageDataOf, parsedJsonOrEmptyObject, textOf };
