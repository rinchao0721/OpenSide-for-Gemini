import type { WidenDict } from '../../types';
import type { optionsMore as zhOptionsMore } from '../zh/optionsMore';

export const optionsMore: WidenDict<typeof zhOptionsMore> = {
  security: {
    blacklist: {
      title: 'Blocked domains (hard block)',
      subtitle: 'Enforced locally before any DOM read or script injection. Always overrides the allowlist.',
      removeAria: 'Remove rule {domain}',
      placeholder: 'Add rule, e.g. *.corp-sso.*',
      addRule: 'Add rule',
      added: 'Added blocked domain rule: {rule}'
    },
    allowlist: {
      title: 'Allowed sites',
      empty: 'No permanently allowed sites yet. Choose "Always allow on this site" when prompted.',
      removeAria: 'Remove {domain} from allowlist',
      removed: 'Revoked allowlist access for {domain}'
    },
    redact: {
      title: 'Redact sensitive inputs',
      descBefore: 'Mask password and token fields before ',
      descMid: ' and ',
      descAfter: ' capture.'
    },
    shortcuts: {
      title: 'Shortcuts & workflow recording',
      newBtn: 'New shortcut',
      stepsCount: '{count} steps',
      allDomains: 'All allowed sites',
      runCount: '{count} runs',
      editAria: 'Edit shortcut {command}',
      deleteAria: 'Delete shortcut {command}',
      toggleAria: 'Toggle shortcut {command}',
      deleted: 'Deleted shortcut: {command}',
      recorderTitle: 'Workflow recorder',
      recordingStatus: 'Recording active tab · {count} steps captured',
      recorderDesc: 'Record clicks, inputs, and navigation into a reusable slash command.',
      startRecording: 'Start recording',
      stopRecording: 'Stop recording',
      recordingStarted: 'Recording started. Interact with the target page.',
      recordingStartFailed: 'Unable to start recording',
      recordingStopFailed: 'Failed to stop recording',
      recordingEmpty: 'Recording stopped with no captured steps',
      defaultWorkflowTitle: 'Recorded workflow'
    },
    shortcutDialog: {
      createTitle: 'New shortcut',
      editTitle: 'Edit shortcut',
      description: 'Trigger prompt templates or recorded workflows with a slash command.',
      commandLabel: 'Slash command',
      commandPlaceholder: '/deploy',
      titleLabel: 'Title',
      titlePlaceholder: 'e.g. Summarize page',
      domainLabel: 'Bound domain (optional; leave blank for all allowed sites)',
      domainPlaceholder: 'e.g. github.com or *.corp.example',
      promptLabel: 'Prompt template',
      promptPlaceholder: 'Enter prompt instructions to run...',
      recordedStepsTitle: 'Recorded steps ({count})',
      clearSteps: 'Clear steps',
      invalidCommand: 'Enter a valid slash command name',
      missingTitle: 'Enter a shortcut title',
      missingPrompt: 'Enter prompt instructions',
      updated: 'Updated shortcut: {command}',
      created: 'Created shortcut: {command}'
    },
    steps: {
      navigate: 'Navigate to {url}',
      unknownPage: '(page)',
      click: 'Click {target}',
      defaultElement: 'element',
      input: 'Type into {target}: {value}',
      defaultInput: 'input',
      redacted: '***[redacted]',
      keypress: 'Press {key}',
      submit: 'Submit form {selector}'
    },
    tasks: {
      title: 'Scheduled tasks',
      newBtn: 'New task',
      empty: 'No scheduled tasks yet. Click "New task" to set up recurring runs or reminders.',
      statusOk: 'OK',
      statusError: 'Error',
      statusNotified: 'Notified',
      modeNotifyOnly: 'Notify only',
      modeSilent: 'Run in background',
      soundBadge: 'Sound',
      lastRun: 'Last run: {time}',
      neverRun: 'Never',
      runNow: 'Run now',
      running: 'Running',
      editAria: 'Edit task {title}',
      deleteAria: 'Delete task {title}',
      toggleAria: 'Toggle task {title}',
      removed: 'Removed scheduled task: {title}',
      manualRunOk: 'Manual run completed',
      manualRunFailed: 'Execution failed',
      runFailedToast: 'Run failed: {error}'
    },
    taskDialog: {
      createTitle: 'New scheduled task',
      editTitle: 'Edit scheduled task',
      description: 'Run automatically at intervals, daily, or weekly, or send a reminder.',
      titleLabel: 'Task name',
      titlePlaceholder: 'e.g. Daily 09:00 summary',
      scheduleTypeLabel: 'Schedule',
      scheduleDaily: 'Daily',
      scheduleInterval: 'Interval',
      scheduleWeekly: 'Weekly',
      intervalLabel: 'Interval (min, ≥1)',
      timeLabel: 'Time',
      weekdaysLabel: 'Weekdays',
      modeLabel: 'Execution mode',
      soundLabel: 'Notification sound',
      testSound: 'Test',
      testSoundAria: 'Enable task notification sound',
      promptLabel: 'Task prompt',
      promptPlaceholder: 'Enter prompt to run when triggered...',
      missingTitle: 'Enter a task name',
      missingPrompt: 'Enter a task prompt',
      updated: 'Updated scheduled task: {title}',
      created: 'Created scheduled task: {title}',
      soundPlayed: 'Notification sound played',
      soundFailed: 'Failed to play sound'
    },
    weekdays: {
      mon: 'Mon',
      tue: 'Tue',
      wed: 'Wed',
      thu: 'Thu',
      fri: 'Fri',
      sat: 'Sat',
      sun: 'Sun'
    },
    developerMode: {
      title: 'Developer mode',
      description: 'Show the tool debug console entry in the sidepanel header.',
      enabled: 'Developer mode enabled',
      disabled: 'Developer mode disabled'
    }
  }
};
