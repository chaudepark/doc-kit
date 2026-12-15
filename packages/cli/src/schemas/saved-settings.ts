type SavedChecks=Record<string,unknown>;
const savedSetting=(key:string):string|null=>localStorage.getItem(key);
const saveSetting=(key:string,value:string):void=>{try{localStorage.setItem(key,value);}catch{}};
const isSavedChecks=(value:unknown):value is SavedChecks=>typeof value==='object'&&value!==null;
const loadSavedChecks=(storageKey:string):SavedChecks=>{
try{
const parsed:unknown=JSON.parse(localStorage.getItem(storageKey)||'{}');
return isSavedChecks(parsed)?parsed:{};
}catch{return{};}
};
const saveChecks=(storageKey:string,savedChecks:SavedChecks):void=>{try{localStorage.setItem(storageKey,JSON.stringify(savedChecks));}catch{}};
export type { SavedChecks };
export { loadSavedChecks, saveChecks, saveSetting, savedSetting };
