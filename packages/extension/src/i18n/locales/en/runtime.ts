import type { WidenDict } from '../../types';
import type { runtime as zhRuntime } from '../zh/runtime';
import { contentIndicator } from './contentIndicator';

export const runtime: WidenDict<typeof zhRuntime> = {
  background: {
    invalidSender: 'Unauthorized message sender',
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
    }
  },
  notifications: {
    schedulerReminderTitle: 'Scheduled Task Reminder: {title}',
    schedulerFailedTitle: 'Scheduled Task Failed: {title}',
    schedulerStoppedTitle: 'Scheduled Task Stopped: {title}',
    schedulerCompletedTitle: 'Scheduled Task Completed: {title}'
  },
  content: {
    indicator: contentIndicator
  },
  offscreen: {
    noFrames: 'No screenshot frames available to encode',
    canvas2dInitFailed: 'Failed to initialize Offscreen Canvas 2D context',
    audioContextUnsupported: 'AudioContext is not supported in this runtime',
    invalidGifSize: 'Invalid GIF canvas dimensions: {width}x{height}',
    gifRequiresFrame: 'GIF encoding requires at least 1 frame',
    gifBufferTooSmall: 'Frame {index} RGBA buffer too short: expected at least {expected}, got {actual}'
  },
  session: {
    newChat: 'New Chat',
    thinking: 'Thinking...',
    taskStopped: 'Task stopped.',
    taskCompleted: 'Task completed.',
    interruptedByPanelClose: 'Task interrupted because the sidepanel was closed',
    abortedByGroupClose: 'Tab group closed; current task aborted',
    abortedBySessionDelete: 'Current session deleted; task aborted',
    abortedByFloatingStop: 'Stopped current task via the page floating stop button',
    otherGroupRunning: 'A task is running in another tab group; stop it before starting a new one',
    shortcutDomainMismatch: 'Current site does not match the domain bound to this shortcut',
    modelUnavailableGuide:
      'The selected model is disabled or unavailable.\nEnable the provider and model in Settings before starting a chat.',
    credentialsNotReadyFallback: 'Provider credentials not ready',
    credentialsGuide: '{reason}.\nEnter a valid API Key or base URL in Settings and try again.',
    indicatorThinking: '{model} is thinking and planning',
    indicatorStep: '{model} is running ({step}/{maxSteps})',
    indicatorStepUnlimited: '{model} is running (step {step})',
    indicatorWaitingPlan: 'Waiting for plan approval',
    indicatorWaitingConfirm: 'Waiting for your confirmation',
    indicatorOperating: '{model} is operating this page',
    domainWhitelisted: 'Added {domain} to site allowlist',
    unknownError: 'Unknown error',
    checkConfigOrNetwork: 'Please check your model provider settings or network connection.',
    executionInterrupted: '{prefix}\n\nExecution interrupted: {error}',
    executionFailed: 'Execution failed: {error}',
    executionException: 'An error occurred during execution: {message}',
    compactNoMessages: 'No messages to compact in this session',
    compactEnableModelFirst: 'Enable a primary model in Settings first',
    compactCredentialsNotConfigured: 'Provider credentials not configured',
    compactCredentialsGuide:
      'Unable to compact chat history: {reason}.\nComplete the configuration in Settings and try again.',
    compactNoTextHistory: 'No valid text history to compact in this session',
    compactSummaryPrefix: '[Compacted Session Context Summary]\n{summary}',
    compactSuccess: 'Session context compacted into a concise summary',
    compactFailed: 'Failed to compact summary: {message}',
    planApprovedToast: 'Execution plan approved',
    planRejectedToast: 'Enter your requested plan adjustments below',
    screenshotRestricted: 'Screenshot is unavailable on this restricted or unsupported page',
    screenshotCaptured: 'Captured screenshot of the active tab',
    recordingStarted: 'Started recording page workflow',
    recordingStartFailed: 'Unable to start workflow recording',
    recordingStopFailed: 'Failed to stop workflow recording',
    recordingNoSteps: 'Recording stopped; no saveable steps were captured',
    gifExported: 'Generated replay GIF and opened it in a new tab',
    gifNoFrames: 'No recorded frames to export; perform actions or record frames first',
    screenshotOmitted: '[Screenshot omitted]',
    previewOmitted: '[Preview omitted]'
  },
  settings: {
    customProviderName: 'Custom',
    providerNotFound: 'Specified provider not found',
    fetchModelsFailed: 'Failed to fetch model list',
    taskNotRunYet: 'Not run yet',
    justNow: 'Just now',
    unnamedTask: 'Untitled Scheduled Task'
  },
  chrome: {
    previewPageTitle: 'Current Page (Preview Mode)',
    noSwResponse: 'No response from Service Worker',
    previewNeedExtensionForTools: 'Running in webpage preview mode; load the extension in Chrome to run engine tools.',
    previewNoDebugger: 'Running in webpage preview mode; Chrome Debugger is unavailable.',
    previewNeedExtensionPermission: 'Running in webpage preview mode; grant permissions in the Chrome extension.',
    previewNoWorkflowStart: 'Running in webpage preview mode; start workflow recording in the Chrome extension.',
    previewNoWorkflowStop: 'Running in webpage preview mode; cannot stop workflow recording.',
    previewNoGifExport: 'Running in webpage preview mode; generate and view replay GIFs in the Chrome extension.',
    previewNoScheduleRun: 'Running in webpage preview mode; cannot run scheduled tasks in background.',
    previewNoSoundTest: 'Running in webpage preview mode; cannot play extension notification sound.'
  },
  speech: {
    notAllowed: 'Microphone permission not granted; allow microphone access in the address bar or extension settings.',
    serviceNotAllowed: 'Speech recognition is disabled in this browser environment.',
    audioCapture: 'No microphone detected; check your audio input device connection.',
    noSpeech: 'No speech detected; move closer to the microphone and try again.',
    network: 'Speech recognition network error; check your connection and try again.',
    unknownError: 'Speech dictation error occurred; please try again later.',
    unsupported: 'Web Speech API dictation is not supported here; please type your prompt.',
    startFailedWithDetail: 'Unable to start speech dictation: {detail}',
    startFailedPermission: 'Unable to start speech dictation; check microphone permissions.'
  },
  shortcut: {
    domainUnavailable: 'Shortcut {command} is restricted to {boundDomain}, and the current page domain is unavailable.',
    domainMismatch: 'Shortcut {command} is bound to {boundDomain}, but the current page is {current}.',
    everyHours: 'Every {hours}h',
    everyMinutes: 'Every {minutes}m',
    dailyAt: 'Daily {time}',
    weekdaysAt: 'Weekdays {time}',
    weeklyAt: 'Weekly ({days}) {time}',
    weekdayJoiner: ', ',
    weekdays: {
      sun: 'Sun',
      mon: 'Mon',
      tue: 'Tue',
      wed: 'Wed',
      thu: 'Thu',
      fri: 'Fri',
      sat: 'Sat'
    }
  },
  provider: {
    experimentalWebDisabled: 'Web bridge is an experimental channel not enabled in this build; switch to another provider.',
    disabled: 'Provider "{name}" is currently disabled',
    missingApiKey: 'Provider "{name}" is missing an API Key',
    missingGcpTarget: 'Provider "{name}" is missing GCP Project ID or Location',
    missingVertexAuth: 'Provider "{name}" is missing Bearer Token and ADC proxy Base URL',
    missingBaseUrl: 'Provider "{name}" is missing Base URL',
    unsupportedProtocol: 'Unsupported provider protocol: {protocol}'
  }
};
