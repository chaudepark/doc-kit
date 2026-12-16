import { isObject, parsedJsonOrEmptyObject } from './page-data.ts';

type SavedChecks=Record<string,unknown>;
const savedSetting=(key:string):string|null=>localStorage.getItem(key);
const saveSetting=(key:string,value:string):void=>{try{localStorage.setItem(key,value);}catch{}};
const loadSavedChecks=(storageKey:string):SavedChecks=>{
try{
const parsed=parsedJsonOrEmptyObject(localStorage.getItem(storageKey)||'{}');
return isObject(parsed)?parsed:{};
}catch{return{};}
};
const saveChecks=(storageKey:string,savedChecks:SavedChecks):void=>saveSetting(storageKey,JSON.stringify(savedChecks));
export type { SavedChecks };
export { loadSavedChecks, saveChecks, saveSetting, savedSetting };
