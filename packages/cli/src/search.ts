import { isTypingInField } from './dom.ts';
import { pageDataReparsedWhenItsTextChanged } from './page-data.ts';
import { READER_TEXT } from './reader-text.ts';
import type { SearchHit } from './schemas/page-data.ts';
import { jumpTo } from './views.ts';

const searchInput=document.getElementById('dk-search');
const searchResults=document.getElementById('dk-search-res');
const clearSearchResults=(results:HTMLElement):void=>{results.classList.remove('is-open');results.innerHTML='';};
const hideSearchResults=():void=>searchResults?.classList.remove('is-open');
const showNoSearchMatches=(results:HTMLElement):void=>{
const item=document.createElement('div');item.className='dk-search-item';item.append(searchHitPart('dk-search-item-sub',READER_TEXT.noSearchMatches));
results.replaceChildren(item);
results.classList.add('is-open');
};
const searchHitPart=(className:string,text:string):HTMLDivElement=>{const part=document.createElement('div');part.className=className;part.textContent=text;return part;};
const searchHitButton=(hit:SearchHit):HTMLButtonElement=>{
const button=document.createElement('button');button.type='button';button.className='dk-search-item';button.dataset['jump']=hit.href;
button.append(searchHitPart('dk-search-item-title',hit.title),searchHitPart('dk-search-item-sub',hit.sub));
return button;
};
const showSearchHits=(results:HTMLElement,hits:readonly SearchHit[]):void=>{
results.replaceChildren(...hits.map(searchHitButton));
results.classList.add('is-open');
};
const runSearch=():void=>{
if(!(searchInput instanceof HTMLInputElement)||!searchResults)return;
const query=searchInput.value.trim().toLowerCase();
if(!query){clearSearchResults(searchResults);return;}
const hits=pageDataReparsedWhenItsTextChanged().search.filter(hit=>hit.q.includes(query)).slice(0,12);
if(!hits.length){showNoSearchMatches(searchResults);return;}
showSearchHits(searchResults,hits);
};
const jumpToFirstSearchHitOnEnter=(event:KeyboardEvent):void=>{
if(event.key!=='Enter')return;
const firstHit=searchResults?.querySelector('[data-jump]');
if(firstHit instanceof HTMLElement)firstHit.click();
};
const listenToSearchInput=():void=>{
searchInput?.addEventListener('input',runSearch);
searchInput?.addEventListener('focus',runSearch);
searchInput?.addEventListener('keydown',jumpToFirstSearchHitOnEnter);
};
const jumpFromSearchHitOrLink=(jumpButton:Element):void=>{
jumpTo(jumpButton.getAttribute('data-jump'));
hideSearchResults();
if(searchInput instanceof HTMLInputElement)searchInput.value='';
};
const focusSearchOnSlash=(event:KeyboardEvent):void=>{
if(event.key!=='/'||!searchInput||isTypingInField())return;
event.preventDefault();searchInput.focus();
};
export { focusSearchOnSlash, hideSearchResults, jumpFromSearchHitOrLink, listenToSearchInput };
