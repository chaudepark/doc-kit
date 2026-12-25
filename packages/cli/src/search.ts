import { announce, elementById, focusIfFocusable, isOpen, isTypingInField, markClosed, markOpen, newElement } from './dom.ts';
import { pageDataReparsedWhenItsTextChanged } from './page-data.ts';
import { filledReaderText, readerText } from './reader-text.ts';
import type { SearchHit } from './schemas/page-data.ts';
import { jumpTo } from './views.ts';

const searchInput=elementById('dk-search');
const searchResults=elementById('dk-search-res');
const clearSearchResults=(results:HTMLElement):void=>{markClosed(results);results.innerHTML='';announce('');};
const hideSearchResults=():void=>{
if(searchResults?.contains(document.activeElement))searchInput?.focus();
markClosed(searchResults);
};
const showNoSearchMatches=(results:HTMLElement):void=>{
const item=newElement('div');item.className='dk-search-item';item.append(searchHitPart('dk-search-item-sub',readerText('noSearchMatches')));
results.replaceChildren(item);
markOpen(results);announce(readerText('noSearchMatches'));
};
const searchHitPart=(className:string,text:string):HTMLDivElement=>{const part=newElement('div');part.className=className;part.textContent=text;return part;};
const searchHitButton=(hit:SearchHit):HTMLButtonElement=>{
const button=newElement('button');button.type='button';button.className='dk-search-item';button.dataset['jump']=hit.href;
button.append(searchHitPart('dk-search-item-title',hit.title),searchHitPart('dk-search-item-sub',hit.sub));
return button;
};
const showSearchHits=(results:HTMLElement,hits:readonly SearchHit[]):void=>{
results.replaceChildren(...hits.map(searchHitButton));
markOpen(results);announce(filledReaderText('searchMatches',{count:hits.length}));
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
const moveAcrossSearchHits=(event:KeyboardEvent):void=>{
const step=Number(event.key==='ArrowDown')-Number(event.key==='ArrowUp');
if(!step||!searchResults||!isOpen(searchResults))return;
const stops=[searchInput,...searchResults.querySelectorAll('[data-jump]')];
const next=stops[stops.indexOf(document.activeElement)+step];if(!next)return;
event.preventDefault();focusIfFocusable(next);
};
const listenToSearchInput=():void=>{
searchInput?.addEventListener('input',runSearch);
searchInput?.addEventListener('focus',runSearch);
searchInput?.addEventListener('keydown',jumpToFirstSearchHitOnEnter);
searchInput?.parentElement?.addEventListener('keydown',moveAcrossSearchHits);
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
