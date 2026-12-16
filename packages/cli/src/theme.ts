import { firstMatching, rootElement } from './dom.ts';
import { readerText } from './reader-text.ts';
import { saveSetting, savedSetting } from './schemas/saved-settings.ts';

const OS_PREFERS_LIGHT=typeof window.matchMedia==='function'?matchMedia('(prefers-color-scheme: light)'):undefined;
const isShownThemeLight=():boolean=>{
const readerChosenTheme=rootElement.getAttribute('data-theme');
return readerChosenTheme?readerChosenTheme==='light':OS_PREFERS_LIGHT?.matches===true;
};
const showTheme=():void=>{
const themeToggle=firstMatching('[data-toggle-theme]');if(!themeToggle)return;
const light=isShownThemeLight();
themeToggle.setAttribute('aria-pressed',String(light));
themeToggle.textContent=light?readerText('switchToDark'):readerText('switchToLight');
};
const toggleTheme=():void=>{
const next=isShownThemeLight()?'dark':'light';
rootElement.setAttribute('data-theme',next);showTheme();
saveSetting('dk-theme',next);
};
const restoreSavedTheme=():void=>{
const savedTheme=savedSetting('dk-theme');
if(savedTheme==='light'||savedTheme==='dark')rootElement.setAttribute('data-theme',savedTheme);
};
const followOsThemeChanges=():void=>{try{OS_PREFERS_LIGHT?.addEventListener('change',showTheme);}catch{}};
export { followOsThemeChanges, restoreSavedTheme, showTheme, toggleTheme };
