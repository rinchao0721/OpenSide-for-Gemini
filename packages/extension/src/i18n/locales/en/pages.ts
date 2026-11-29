import type { WidenDict } from '../../types';
import type { pages as zhPages } from '../zh/pages';

export const pages: WidenDict<typeof zhPages> = {
  blocked: {
    title: 'This site is blocked by security rules',
    description: 'OpenSide will not read, capture, or act on this page.',
    siteLabel: 'Site',
    ruleLabel: 'Matched rule',
    fallbackDomain: 'Unspecified site',
    fallbackRule: 'Local security rule',
    back: 'Back',
    securitySettings: 'Security settings'
  },
  gifViewer: {
    title: 'Replays',
    loading: 'Loading saved GIF replays...',
    emptyTitle: 'No exported GIF replays yet',
    emptyDesc: 'After running a task in the sidepanel, use "Export GIF" from the slash menu to save replays here.',
    framesLabel: 'Frames',
    durationLabel: 'Duration',
    sizeLabel: 'Size',
    createdLabel: 'Created',
    unknownTime: 'Unknown',
    download: 'Download GIF',
    delete: 'Delete',
    recentTitle: 'Recent exports',
    recentCount: '{count} items',
    clearAll: 'Clear all',
    altReplay: 'Replay {id}',
    notice: {
      downloadStarted: 'Downloading {filename}',
      downloadFailed: 'Download failed. Right-click the GIF to save.',
      deletedOne: 'Replay deleted',
      clearedAll: 'Cleared all GIF replays'
    }
  }
};
