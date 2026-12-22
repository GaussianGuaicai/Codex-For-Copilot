import { loadBundled, assertEqual } from './testBundleHelper.mjs';

// The account limits view reports usage only; choosing an account there must not switch accounts.
let quickPick;
const configValues = new Map([['credentialsSource', 'secretStorage']]);
const vscodeStub = {
  StatusBarAlignment: { Right: 2 },
  QuickPickItemKind: { Separator: -1 },
  Disposable: { from: (...disposables) => ({ dispose: () => disposables.forEach((disposable) => disposable.dispose()) }) },
  window: {
    createStatusBarItem: () => ({ hide() {}, show() {}, dispose() {} }),
    showInformationMessage: async () => undefined,
    showQuickPick: async (items, options) => {
      quickPick = { items, options };
      return items.find((item) => item.label.includes('second@example.com'));
    }
  },
  workspace: {
    getConfiguration: () => ({ get: (key, fallback) => configValues.has(key) ? configValues.get(key) : fallback }),
    onDidChangeConfiguration: () => ({ dispose() {} })
  }
};

const loaded = await loadBundled('src/accountUsageStatusBar.ts', vscodeStub);
const usage = await loadBundled('src/accountUsage.ts');
let statusBar;
try {
  const { CodexAccountUsageStatusBar } = loaded.exports;
  const switched = [];
  const authManager = {
    async switchAccount(accountKey) {
      switched.push(accountKey);
    },
    async listAccounts() {
      return [];
    }
  };
  const context = { secrets: { async get() { return undefined; } } };
  const logSink = { trace() {}, debug() {}, info() {}, warn() {}, error() {} };
  statusBar = new CodexAccountUsageStatusBar(context, logSink, authManager);
  await statusBar.refresh();

  statusBar.usageByAccount.set('first', { accountKey: 'first', label: 'first@example.com', isActive: true, error: true });
  const snapshot = usage.exports.parseCodexAccountUsage({ credits_balance: 25 }, Date.now(), 'gpt-5.5');
  statusBar.usageByAccount.set('second', { accountKey: 'second', label: 'second@example.com', isActive: false, snapshot });
  await statusBar.showDetails();

  assertEqual(quickPick?.options.title, 'Codex Account Limits', 'the limits view opens');
  const secondItem = quickPick.items.find((item) => item.label.includes('second@example.com'));
  assertEqual(Boolean(secondItem), true, 'the limits view lists every account');
  assertEqual(secondItem.description.includes('25 credits'), true, 'the limits view shows loaded usage');
  assertEqual(/active|switch/i.test(quickPick.options.placeHolder), false, 'the limits view does not offer to change the active account');
  assertEqual(switched.length, 0, 'choosing an account in the limits view does not switch accounts');
  console.log('Smoke test passed: the account limits view reports usage without switching accounts.');
} finally {
  statusBar?.dispose();
  await usage.dispose();
  await loaded.dispose();
}
