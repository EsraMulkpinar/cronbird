import type { Automation } from "./domain.js";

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
  | { readonly kind: "not-connected"; readonly name: string }
  /** A connected integration without a read tool turned on that the draft needs. */
  | { readonly kind: "no-read-tools"; readonly integrationId: string; readonly name: string };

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
    };
