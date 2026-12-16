import { allMatching, isEnglish, markPressedWhere, onClick, setHidden } from './site-dom.ts';

const COPIED_LABEL_SECONDS = 1.6;

function listenToFeatureFilters(): void {
  const filterChips = allMatching('[data-filter]');
  const featureCards = allMatching('[data-cat]');
  onClick(filterChips, pickedChip => {
    const filter = pickedChip.getAttribute('data-filter');
    markPressedWhere(filterChips, chip => chip.getAttribute('data-filter') === filter);
    featureCards.forEach(card => setHidden(card, filter !== 'all' && card.getAttribute('data-cat') !== filter));
  });
}

async function copyTargetOf(copyButton: Element): Promise<void> {
  const target = document.getElementById(copyButton.getAttribute('data-copy') ?? '');
  if (!target) return;
  try {
    await navigator.clipboard.writeText((target.textContent ?? '').trim());
    const labelBeforeCopy = copyButton.textContent;
    copyButton.textContent = isEnglish() ? 'Copied' : 'コピー済み';
    setTimeout(() => {
      copyButton.textContent = labelBeforeCopy;
    }, COPIED_LABEL_SECONDS * 1000);
  } catch {
    copyButton.textContent = 'Select & copy';
  }
}

const listenToCopyButtons = (): void => onClick(allMatching('[data-copy]'), copyTargetOf);

export { listenToCopyButtons, listenToFeatureFilters };
