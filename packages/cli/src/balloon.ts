import { eventElement } from './dom.ts';
import { hasDrawer, openDrawer } from './drawer.ts';
import { pageDataReparsedWhenItsTextChanged } from './page-data.ts';
import type { TermExplanation } from './schemas/page-data.ts';
import { jumpTo } from './views.ts';

type BalloonParts={readonly pop:HTMLElement;readonly title:HTMLElement;readonly body:HTMLElement;readonly moreLink:HTMLElement};
const balloon=document.getElementById('dk-balloon');
const balloonTitle=document.getElementById('dk-balloon-t');
const balloonBody=document.getElementById('dk-balloon-b');
const balloonMoreLink=document.getElementById('dk-balloon-m');
const BALLOON_PARTS:BalloonParts|null=balloon&&balloonTitle&&balloonBody&&balloonMoreLink?{pop:balloon,title:balloonTitle,body:balloonBody,moreLink:balloonMoreLink}:null;
let pinnedTerm:Element|null=null,activeTerm:Element|null=null,balloonShownAt=0,balloonHideTimer:ReturnType<typeof setTimeout>|undefined;
const positionBalloonBy=(term:Element):void=>{
if(!balloon)return;
const termBox=term.getBoundingClientRect(),balloonWidth=balloon.offsetWidth||300,balloonHeight=balloon.offsetHeight||100;
const left=Math.max(12,Math.min(innerWidth-balloonWidth-12,termBox.left+termBox.width/2-balloonWidth/2));
const topWhenAbove=termBox.top-balloonHeight-10;
const top=topWhenAbove>8?topWhenAbove:termBox.bottom+10;
balloon.style.left=Math.round(left)+'px';balloon.style.top=Math.round(top)+'px';
};
const hideBalloon=():void=>{
if(activeTerm)activeTerm.setAttribute('aria-expanded','false');
pinnedTerm=null;activeTerm=null;balloon?.classList.remove('is-open');
};
const termExplanation=(term:Element):TermExplanation|undefined=>pageDataReparsedWhenItsTextChanged().terms.get(term.getAttribute('data-term')??'');
const collapseActiveTermOtherThan=(term:Element):void=>{if(activeTerm&&activeTerm!==term)activeTerm.setAttribute('aria-expanded','false');};
const showBalloonMoreLink=(moreLink:HTMLElement,href:string):void=>{
if(!href){moreLink.hidden=true;return;}
moreLink.setAttribute('href',href);moreLink.hidden=false;
};
const fillBalloon=(parts:BalloonParts,explanation:TermExplanation):void=>{
parts.title.textContent=explanation.title;parts.body.textContent=explanation.desc;
showBalloonMoreLink(parts.moreLink,explanation.href);
};
const markActiveTerm=(term:Element,pin:boolean):void=>{
clearTimeout(balloonHideTimer);
collapseActiveTermOtherThan(term);
activeTerm=term;balloonShownAt=performance.now();
if(pin)pinnedTerm=term;
term.setAttribute('aria-expanded','true');
};
const showBalloon=(term:Element,pin:boolean):void=>{
if(!BALLOON_PARTS)return;
const explanation=termExplanation(term);if(!explanation)return;
markActiveTerm(term,pin);
fillBalloon(BALLOON_PARTS,explanation);
BALLOON_PARTS.pop.classList.add('is-open');positionBalloonBy(term);
};
const hideBalloonUnlessPinned=():void=>{if(!pinnedTerm)hideBalloon();};
const hideBalloonAfter=(delayMs:number):void=>{balloonHideTimer=setTimeout(hideBalloonUnlessPinned,delayMs);};
const showBalloonForHoveredTerm=(event:Event):void=>{
const target=eventElement(event);
const term=target?.closest('.dk-term');
if(term){showBalloon(term,false);return;}
if(target?.closest('#dk-balloon'))clearTimeout(balloonHideTimer);
};
const isTermOrBalloon=(target:Element|null):boolean=>!!(target?.closest('.dk-term')||target?.closest('#dk-balloon'));
const hideBalloonSoonAfterMouseLeaves=(event:Event):void=>{
if(pinnedTerm)return;
if(isTermOrBalloon(eventElement(event)))hideBalloonAfter(180);
};
const showBalloonForFocusedTerm=(event:Event):void=>{
const term=eventElement(event)?.closest('.dk-term');if(term)showBalloon(term,false);
};
const hideBalloonSoonAfterFocusLeaves=(event:Event):void=>{
if(pinnedTerm)return;
if(eventElement(event)?.closest('.dk-term'))hideBalloonAfter(120);
};
const togglePinnedBalloon=(term:Element,event:Event):void=>{
event.stopPropagation();
if(pinnedTerm===term){hideBalloon();return;}
showBalloon(term,true);
};
const openGlossaryEntryElseJump=(id:string):void=>{
if(hasDrawer()&&id){openDrawer(id,null);return;}
jumpTo('#'+id);
};
const followBalloonMoreLink=(moreLink:Element,event:Event):void=>{
event.preventDefault();
const id=(moreLink.getAttribute('href')||'').replace(/^#/,'');
hideBalloon();
openGlossaryEntryElseJump(id);
};
const followOrHideOpenBalloonOnScroll=():void=>{
if(!balloon?.classList.contains('is-open'))return;
if(performance.now()-balloonShownAt<140&&activeTerm){positionBalloonBy(activeTerm);return;}
hideBalloon();
};
export { followBalloonMoreLink, followOrHideOpenBalloonOnScroll, hideBalloon, hideBalloonSoonAfterFocusLeaves, hideBalloonSoonAfterMouseLeaves, showBalloonForFocusedTerm, showBalloonForHoveredTerm, togglePinnedBalloon };
