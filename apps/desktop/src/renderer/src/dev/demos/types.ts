/**
 * Small fictional accounts for the dev preview (`pnpm dev:web`), one everyday
 * use each: `?demo=<name>`, with `&lang=tr` for Turkish. Everything is about a
 * made-up "Todo" app (or, for `gmail`, a made-up mailbox); no name, key or
 * address here is real.
 *
 * With `&fresh` the drafted automation does not exist yet: the assistant
 * drafts it from one sentence, and its items arrive once the card is confirmed.
 */

export type DemoName =
  | "sentry"
  | "ci"
  | "mentions"
  | "weekly"
  | "today"
  | "gmail"
  | "review"
  | "overview";

export const DEMO_NAMES: readonly DemoName[] = [
  "sentry",
  "ci",
  "mentions",
  "weekly",
  "today",
  "gmail",
  "review",
  "overview",
];

/** An app and a tool of it, e.g. ["linear", "create_issue"]. */
export type DemoToolRef = readonly [app: string, tool: string];

export interface DemoApp {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  /** Hosts that links from this app may point to. */
  readonly hosts: readonly string[];
  /** "write" tools ask first; with `&fresh` they start off until the card allows them. */
  readonly tools: readonly (readonly [name: string, description: string, cls: "read" | "write"])[];
}

export interface DemoAction {
  readonly label: string;
  readonly tool: DemoToolRef;
  readonly args: Readonly<Record<string, string | number | boolean>>;
  readonly editable: readonly string[];
  /** The app's answer once the change is approved, with a link to what was made. */
  readonly result: string;
}

export interface DemoItem {
  readonly subject: string;
  readonly title: string;
  readonly reason: string;
  readonly body: string;
  readonly tone: "info" | "wait" | "fail";
  readonly links: readonly { readonly label: string; readonly url: string }[];
  readonly minutesAgo: number;
  readonly action?: DemoAction;
}

export interface DemoAutomation {
  readonly id: string;
  readonly name: string;
  /** One line: what it does. Also the summary on the assistant's card. */
  readonly description: string;
  readonly cron: string;
  readonly reads: readonly DemoToolRef[];
  readonly asks: readonly DemoToolRef[];
  readonly prompt: string;
  readonly items: readonly DemoItem[];
}

export interface Demo {
  readonly apps: readonly DemoApp[];
  readonly automations: readonly DemoAutomation[];
  /** Id of the automation the assistant drafts when asked for one. */
  readonly drafted?: string;
  /** What the assistant says to "what is waiting for me today?", with the items it points to. */
  readonly answer?: { readonly text: string; readonly subjects: readonly string[] };
  /**
   * Apps that are not connected yet with `&fresh`: the user connects them from
   * the catalog, and their tools start off like any new app's.
   */
  readonly connectFirst?: readonly string[];
  /** Connected apps whose tools are all still off, as right after signing in. */
  readonly toolsOff?: readonly string[];
  /** Providers the build has its own OAuth client for ("Google"): one-click sign-in. */
  readonly builtInClients?: readonly string[];
}

// The apps the demos share.

export const SENTRY: DemoApp = {
  id: "sentry",
  name: "Sentry",
  url: "https://mcp.sentry.dev/mcp",
  hosts: ["sentry.io"],
  tools: [
    ["search_issues", "Search issues by project, release or time.", "read"],
    ["get_issue_details", "Get an issue with its latest event and stack trace.", "read"],
  ],
};

export const LINEAR: DemoApp = {
  id: "linear",
  name: "Linear",
  url: "https://mcp.linear.app/mcp",
  hosts: ["linear.app"],
  tools: [
    ["list_issues", "List issues by team, cycle, state or assignee.", "read"],
    ["get_issue", "Get an issue with its comments.", "read"],
    ["list_comments", "List comments that mention you.", "read"],
    ["create_issue", "Create an issue.", "write"],
    ["create_comment", "Comment on an issue.", "write"],
  ],
};

export const GITHUB: DemoApp = {
  id: "github",
  name: "GitHub",
  url: "https://api.githubcopilot.com/mcp/",
  hosts: ["github.com"],
  tools: [
    ["search_pull_requests", "Search pull requests by author, reviewer or state.", "read"],
    ["pull_request_read", "Get a pull request with its checks and merge state.", "read"],
    ["get_job_logs", "Get the logs of a failed workflow job.", "read"],
  ],
};

export const SLACK: DemoApp = {
  id: "slack",
  name: "Slack",
  url: "https://mcp.slack.com/mcp",
  hosts: ["todo-app.slack.com"],
  tools: [
    ["slack_search_public_and_private", "Search messages across channels and DMs.", "read"],
    ["slack_read_thread", "Read a thread with all replies.", "read"],
    ["slack_read_user_profile", "Read a user's profile.", "read"],
    ["slack_send_message", "Send a message to a channel or thread.", "write"],
  ],
};

/** The tools the mock lists for the catalog's Gmail once it is connected. */
export const GMAIL: DemoApp = {
  id: "gmail",
  name: "Gmail",
  url: "https://gmailmcp.googleapis.com/mcp/v1",
  hosts: ["mail.google.com"],
  tools: [
    ["search_threads", "Searches the user's mail threads.", "read"],
    ["get_thread", "Gets one thread with its messages.", "read"],
    ["list_labels", "Lists the user's labels.", "read"],
    ["reply", "Replies to a message.", "write"],
    ["create_draft", "Creates a new draft email.", "write"],
    ["send_message", "Sends an email.", "write"],
  ],
};
