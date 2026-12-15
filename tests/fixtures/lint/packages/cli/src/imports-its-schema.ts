import { savedTheme } from './schemas/saved-theme.ts';

document.documentElement.dataset['theme'] = savedTheme();
