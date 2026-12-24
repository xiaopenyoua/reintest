import type { Static, TSchema } from "typebox";

export interface AgentToolTextContent {
  type: "text";
  text: string;
}

export interface AgentToolImageContent {
  type: "image";
  data: string;
  mimeType: string;
}

export type AgentToolContentPart = AgentToolTextContent | AgentToolImageContent;

export interface AgentToolResult<TDetails = unknown> {
  content: AgentToolContentPart[];
  details?: TDetails;
  isError?: boolean;
}

export type AgentToolUpdateCallback<TDetails = unknown> = (
  partial: AgentToolResult<TDetails>,
) => void;

/**
 * Local tool contract shared by platform tools, workspace file tools and the
 * Codex MCP bridge. Kept independent of any model SDK.
 */
export interface ToolDefinition<TParams extends TSchema = TSchema, TDetails = unknown> {
  name: string;
  label: string;
  description: string;
  parameters: TParams;
  execute(
    toolCallId: string,
    params: Static<TParams>,
    signal: AbortSignal | undefined,
    onUpdate: AgentToolUpdateCallback<TDetails> | undefined,
    ctx: unknown,
  ): Promise<AgentToolResult<TDetails>>;
}
