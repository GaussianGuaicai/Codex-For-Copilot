import * as vscode from 'vscode';
import { CODEX_WEB_SEARCH_TOOL_NAME } from './hostedToolPlan';

export const WEB_SEARCH_CODEX_ONLY_MESSAGE =
  'Web Search is available only to Codex for Copilot models. Switch to a Codex model to search the web; no search was run.';

/**
 * Registers the single user-visible `#webSearch` tool.
 *
 * For Codex For Copilot models the provider intercepts this tool name and
 * swaps in OpenAI's hosted `web_search` tool, so `invoke` is never reached.
 * Any other caller, whether another provider's model or an extension using
 * `vscode.lm.invokeTool`, is refused without sending a request: a search would
 * use the user's ChatGPT credentials and plan outside this extension.
 */
export function registerWebSearchTool(): vscode.Disposable {
  return vscode.lm.registerTool(CODEX_WEB_SEARCH_TOOL_NAME, {
    invoke() {
      throw new Error(WEB_SEARCH_CODEX_ONLY_MESSAGE);
    }
  });
}
