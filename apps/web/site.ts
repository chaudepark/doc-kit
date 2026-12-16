import { listenToDepthButtons, listenToScaleButtons, listenToSourceToggle } from './site-demo.ts';
import { listenToCopyButtons, listenToFeatureFilters } from './site-features.ts';
import { listenToLanguageButton, restoreSavedLanguage } from './site-language.ts';
import { listenToTermPopovers } from './site-popovers.ts';
import { trackChecklistProgress } from './site-progress.ts';
import { listenToThemeButtons, restoreSavedTheme } from './site-theme.ts';

restoreSavedTheme();
listenToThemeButtons();
listenToDepthButtons();
listenToSourceToggle();
listenToScaleButtons();
listenToTermPopovers();
trackChecklistProgress();
listenToFeatureFilters();
listenToCopyButtons();
restoreSavedLanguage();
listenToLanguageButton();
