import type { WidenDict } from '../../types';
import type { pages as zhPages } from '../zh/pages';

export const pages: WidenDict<typeof zhPages> = {
  pairing: {
    title: 'MCP client pairing request',
    subtitle: 'A local app wants to control the browser',
    codePrompt: "Enter the pairing code shown in your MCP client's terminal",
    codePlaceholder: 'e.g. GMC-1234',
    clientLabel: 'Client',
    unnamedClient: 'Unnamed client',
    endpointLabel: 'Endpoint',
    securityNote: 'Once approved, the client can only access controlled tabs. Blocklist and click approvals still apply.',
    reject: 'Reject',
    approve: 'Approve',
    verifying: 'Verifying...',
    submitting: 'Submitting...',
    approvedMessage: 'Pairing approved. You can return to your client.',
    rejectedMessage: 'Connection rejected. No browser access was granted.',
    errors: {
      expiredOrMissing: 'Pairing request expired or not found. Please retry from your client.',
      missingRequestId: 'Missing pairing request ID.',
      missingCode: "Enter the pairing code shown in your MCP client's terminal.",
      submitFailed: 'Failed to submit pairing decision. Check host connection.'
    }
  },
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
