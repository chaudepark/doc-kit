import { followOrHideOpenBalloonOnScroll } from './balloon.ts';
import { rootElement } from './dom.ts';
import { locationHash } from './schemas/address.ts';

const markCurrentTocLink=(tocLinks:readonly Element[],tocLinkByHeadingId:ReadonlyMap<string,Element>,heading:Element):void=>{
tocLinks.forEach(link=>link.removeAttribute('aria-current'));
tocLinkByHeadingId.get(heading.id)?.setAttribute('aria-current','location');
};
const observeIfPresent=(observer:IntersectionObserver,id:string):void=>{const heading=document.getElementById(id);if(heading)observer.observe(heading);};
const observeTocHeadings=(tocLinks:readonly Element[]):void=>{
const tocLinkByHeadingId=new Map(tocLinks.map((link):[string,Element]=>[(link.getAttribute('href')??'').slice(1),link]));
const observer=new IntersectionObserver(entries=>{
for(const entry of entries){
if(!entry.isIntersecting)continue;
markCurrentTocLink(tocLinks,tocLinkByHeadingId,entry.target);
}
},{rootMargin:'-8% 0px -75% 0px'});
for(const id of tocLinkByHeadingId.keys())observeIfPresent(observer,id);
};
const highlightCurrentTocSection=():void=>{
const tocLinks=[...document.querySelectorAll('.dk-toc a[href^="#"]')];
if(!tocLinks.length||!('IntersectionObserver'in window))return;
observeTocHeadings(tocLinks);
};
const markCurrentTab=(tabs:readonly Element[]):void=>{
const currentHash=locationHash()||'#home';
tabs.forEach(tab=>tab.toggleAttribute('aria-current',tab.getAttribute('href')===currentHash));
tabs.forEach(tab=>{if(tab.getAttribute('href')===currentHash)tab.setAttribute('aria-current','page');});
};
const followHashWithTabs=():void=>{
const tabs=[...document.querySelectorAll('.dk-tabs .dk-tab[href^="#"]')];if(!tabs.length)return;
const syncTabs=():void=>markCurrentTab(tabs);
addEventListener('hashchange',syncTabs);syncTabs();
};
let progressUpdateScheduled=false;
const roundingOfWholePixelSizesPlusOneDevicePixel=():number=>2+1/(window.devicePixelRatio||1);
const updateReadingProgress=():void=>{
progressUpdateScheduled=false;
const max=Math.max(1,document.documentElement.scrollHeight-innerHeight);
const atBottom=scrollY>0&&max-scrollY<=roundingOfWholePixelSizesPlusOneDevicePixel();
rootElement.style.setProperty('--dk-progress',(atBottom?1:Math.min(1,Math.max(0,scrollY/max))).toFixed(4));
};
const scheduleProgressUpdate=():void=>{
if(progressUpdateScheduled)return;
progressUpdateScheduled=true;requestAnimationFrame(updateReadingProgress);
};
const followScroll=():void=>{
addEventListener('scroll',()=>{followOrHideOpenBalloonOnScroll();scheduleProgressUpdate();},{passive:true});
updateReadingProgress();
};
export { followHashWithTabs, followScroll, highlightCurrentTocSection };
