import type { WidenDict } from '../../types';
import type { contentIndicator as zhContentIndicator } from '../zh/contentIndicator';

export const contentIndicator: WidenDict<typeof zhContentIndicator> = {
  operating: 'OpenSide is operating this page',
  stop: 'Stop',
  recording: 'Recording workflow steps...'
};
