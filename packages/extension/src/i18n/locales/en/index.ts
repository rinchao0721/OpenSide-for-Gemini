import type { WidenDict } from '../../types';
import type { zhDict } from '../zh';
import { common } from './common';
import { options } from './options';
import { optionsMore } from './optionsMore';
import { pages } from './pages';
import { sidepanel } from './sidepanel';

export const enDict: WidenDict<typeof zhDict> = { common, sidepanel, options, optionsMore, pages };
