import type { Automation, ToolRef } from "./domain.js";

/** Types of "describe it" (chat-draft.ts), with no runtime imports, for the renderer. */

export interface ChatMessage {
  readonly role: "user" | "assistant";
  readonly text: string;
}

/** An automation as the editor would send it (no id). */
export type DraftAutomation = Omit<Automation, "id">;

/** What a draft needs that the user has not set up. */
export type DraftMissing =
  /** An integration that is not connected; `name` is what the model called it. */
  (
    | { readonly kind: "not-connected"; readonly name: string }
    /** A connected integration without a read tool turned on that the draft needs. */
    | { readonly kind: "no-read-tools"; readonly integrationId: string; readonly name: string }
  ) & {
    /**
     * The draft prepares changes there too: once it is connected, the tool pick
     * offers its change tools as "asks first" with the read tools.
     */
    readonly changes?: boolean;
  };

export type DraftReply =
  | { readonly kind: "question"; readonly text: string }
  | {
      readonly kind: "draft";
      readonly draft: DraftAutomation;
      /** One sentence: what the automation does. */
      readonly summary: string;
      readonly missing: readonly DraftMissing[];
      /** Tools the model named that are not On read tools; they were removed. */
      readonly dropped: readonly string[];
      /** Change tools the draft needs; turned on as "asks first" only by the user's click. */
      readonly writeTools: readonly ToolRef[];
    };

/** What an assistant link points to; the id is checked against real ids. */
export type AssistantLinkKind = "inbox" | "automation" | "run";

export interface AssistantLink {
  readonly kind: AssistantLinkKind;
  readonly id: string;
  /** Taken from Cronbird's own data, never from the model. */
  readonly label: string;
}

/** One-click changes the assistant can offer for an existing automation. */
export type AssistantCommand = "pause" | "resume" | "runNow" | "testRun" | "delete";

/**
 * The assistant's reply (assistant.ts). Every kind is a proposal the user
 * confirms with a click; nothing here has happened yet.
 */
export type AssistantReply =
  | { readonly kind: "question"; readonly text: string }
  /** About the user's own automations, inbox and runs. */
  | { readonly kind: "answer"; readonly text: string; readonly links: readonly AssistantLink[] }
  | {
      readonly kind: "create";
      readonly draft: DraftAutomation;
      readonly summary: string;
      readonly missing: readonly DraftMissing[];
      readonly dropped: readonly string[];
      /**
       * Change tools the draft needs (never destructive). Not in the draft's
       * `actionTools` yet: the card's one click turns them on as "asks first"
       * and saves them as the automation's actions.
       */
      readonly writeTools: readonly ToolRef[];
    }
  | {
      readonly kind: "update";
      readonly automationId: string;
      /** The automation as it is now, and as it would be saved. */
      readonly before: DraftAutomation;
      readonly after: DraftAutomation;
      /**
       * `automationVersion` of the automation when the card was made. Apply
       * refuses to save when the automation has changed since.
       */
      readonly version: string;
      readonly summary: string;
      readonly dropped: readonly string[];
      /**
       * Change tools to add to the automation's actions; `after.actionTools`
       * already lists them. Apply turns them on as "asks first" first.
       */
      readonly writeTools: readonly ToolRef[];
    }
  | {
      readonly kind: AssistantCommand;
      readonly automationId: string;
      /** The automation's own name. */
      readonly name: string;
      readonly summary: string;
    };
