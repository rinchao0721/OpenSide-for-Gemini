import type { WidenDict } from '../../types';
import type { runtime as zhRuntime } from '../zh/runtime';

export const runtime: WidenDict<typeof zhRuntime> = {
  background: {
    invalidSender: 'Unauthorized message sender',
    pairingLocked: 'Too many invalid pairing codes; this pairing request was rejected',
    pairingCodeInvalid: 'Pairing code verification failed or request expired; check the code in your terminal',
    pairingHostDisconnected: 'Local bridge host is not connected or pairing request expired',
    noActiveTab: 'No available active tab found',
    scheduler: {
      audioUnsupported: 'Audio playback is not supported in this runtime',
      audioNoResponse: 'Offscreen audio playback did not respond',
      alarmsUnavailable: 'chrome.alarms API is unavailable',
      taskNotFound: 'Scheduled task not found: {taskId}',
      notifiedSummary: 'Reminder triggered; click the notification to open the sidepanel and prefill',
      missingCredentials: 'No valid model provider or API Key configured for background execution',
      timedOutSummary: 'Execution timed out (exceeded 10-minute limit and aborted)',
      stoppedSummary: 'Stopped manually',
      completedFallback: 'Background execution completed',
      incompleteFallback: 'Background execution did not finish'
    },
    recorder: {
      titleWithDomain: '{domain} Workflow',
      titleWithLabel: 'Recorded · {label}',
      titleFallback: 'Web Workflow',
      noActiveTab: 'No recordable active tab found',
      noNormalTab: 'No recordable web tab found; open a target webpage before recording',
      restrictedUrl: 'Workflow recording is not supported on restricted browser page: {url}',
      blankPage: 'Blank page',
      blockedDomain: 'Current site matches local high-risk blocklist ({rule}); recording is prohibited',
      blockedPage: 'Recording is prohibited on restricted page: {url}',
      injectFailed: 'Failed to inject workflow recorder script: {error}',
      stoppedRestricted: 'Page navigated to a restricted URL; recording stopped safely',
      stoppedBlocked: 'Page entered a high-risk blocklist site ({rule}); recording stopped safely'
    },
    bridge: {
      missingNativePermission: 'Native messaging permission is not granted yet; please authorize it in Settings.',
      connectNativeUnavailable: 'chrome.runtime.connectNative is unavailable',
      connectFailed: 'Unable to connect to local Native Messaging host',
      hostNotInstalled: 'Local Native Messaging host is not installed or disconnected',
      hostNotConnected: 'Local Native Messaging host is not installed or not connected',
      mcpHostDisconnected: 'Local MCP bridge host is not connected; cannot execute external MCP tools',
      mcpBridgeOffline: 'Local MCP bridge host is not connected',
      sendFrameFailed: 'Failed to send Native Messaging frame',
      hostDisconnected: 'Local Native Messaging host disconnected',
      cliHostNotConnected: 'Local Native Messaging host is not connected; run the host installer and reload the extension',
      cliHostUnexpectedDisconnect: 'Local Native Messaging host disconnected unexpectedly; CLI execution aborted',
      cliStartFailed: 'Failed to send CLI start command to local host',
      rpcTimeout: 'Local bridge request timed out ({requestId})',
      rpcUnavailable: 'Local Native Messaging host connection is unavailable',
      permissionDeniedOrTimeout: 'External operation authorization was rejected or timed out'
    }
  },
  notifications: {
    schedulerReminderTitle: 'Scheduled Task Reminder: {title}',
    schedulerFailedTitle: 'Scheduled Task Failed: {title}',
    schedulerStoppedTitle: 'Scheduled Task Stopped: {title}',
    schedulerCompletedTitle: 'Scheduled Task Completed: {title}',
    mcpPermissionTitle: 'External Client Requests Authorization',
    mcpPermissionBody: '{clientName} requests to "{actionLabel}" on {domain} ({targetLabel})',
    mcpPermissionAllowOnce: 'Allow Once',
    mcpPermissionReject: 'Reject'
  },
  content: {
    indicator: {
      operating: 'Gemini is operating this page',
      stop: 'Stop',
      recording: 'Recording workflow steps...'
    }
  },
  offscreen: {
    noFrames: 'No screenshot frames available to encode',
    canvas2dInitFailed: 'Failed to initialize Offscreen Canvas 2D context',
    audioContextUnsupported: 'AudioContext is not supported in this runtime',
    invalidGifSize: 'Invalid GIF canvas dimensions: {width}x{height}',
    gifRequiresFrame: 'GIF encoding requires at least 1 frame',
    gifBufferTooSmall: 'Frame {index} RGBA buffer too short: expected at least {expected}, got {actual}'
  }
};
