import Anthropic from "@anthropic-ai/sdk";
import type { Usage } from "./profile.ts";

export const DEFAULT_MODEL = "claude-haiku-5-5";

// Dollars per million tokens, from the Claude API model table (2026-11-03).
// Cache writes cost 1.25 times the input price and cache reads 0.1 times.
const PRICES: Record<string, { input: number; output: number }> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
};

export type Block =
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "text"; text: string }
  | { type: "other" };

export interface ModelRequest {
  system: string;
  tools: Anthropic.Tool[];
  messages: Anthropic.MessageParam[];
}

export interface ModelReply {
  content: Block[];
  usage: Usage;
  /** The blocks exactly as the API returned them, to send back on the next request. */
  raw?: Anthropic.ContentBlock[];
}

export type FailureKind = "auth" | "rateLimit" | "overloaded" | "timeout" | "badRequest" | "unknown";

// No parameter property: Node runs these files by stripping types only.
export class ModelError extends Error {
  readonly kind: FailureKind;

  constructor(kind: FailureKind) {
    super(kind);
    this.kind = kind;
  }
}

// Shown to the person. Never includes the key, the request, or what they wrote.
export const FAILURE_MESSAGES: Record<FailureKind | "format", string> = {
  auth: "지금은 AI 설명을 쓸 수 없어요. 조건으로 계산한 결과만 보여 드릴게요.",
  rateLimit: "사용하는 사람이 많아 AI 설명이 잠시 막혔어요. 조건으로 계산한 결과만 보여 드릴게요.",
  overloaded: "AI 서버가 바빠요. 조건으로 계산한 결과만 보여 드릴게요.",
  timeout: "AI 응답이 너무 늦어요. 조건으로 계산한 결과만 보여 드릴게요.",
  badRequest: "AI에 보낸 요청에 문제가 있었어요. 조건으로 계산한 결과만 보여 드릴게요.",
  unknown: "AI 설명을 받지 못했어요. 조건으로 계산한 결과만 보여 드릴게요.",
  format: "AI 답의 형식이 맞지 않았어요. 조건으로 계산한 결과만 보여 드릴게요.",
};

export function costOf(model: string, usage: Omit<Usage, "costUsd">): number {
  const price = PRICES[model];
  if (!price) return 0;
  const input = usage.inputTokens + usage.cacheWriteTokens * 1.25 + usage.cacheReadTokens * 0.1;
  return (input * price.input + usage.outputTokens * price.output) / 1_000_000;
}

export function createModelCall(model = process.env.AGENT_MODEL || DEFAULT_MODEL) {
  const client = new Anthropic({ timeout: 60_000, maxRetries: 1 });
  return async ({ system, tools, messages }: ModelRequest): Promise<ModelReply> => {
    try {
      const response = await client.messages.create({
        model,
        max_tokens: 4000,
        output_config: { effort: "low" },
        system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
        tools,
        tool_choice: { type: "auto", disable_parallel_tool_use: true },
        messages,
      });
      const usage = {
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
        cacheReadTokens: response.usage.cache_read_input_tokens ?? 0,
        cacheWriteTokens: response.usage.cache_creation_input_tokens ?? 0,
      };
      const content: Block[] = response.stop_reason === "max_tokens" || response.stop_reason === "refusal" ? [] :
        response.content.map((block) =>
          block.type === "tool_use" ? { type: "tool_use", id: block.id, name: block.name, input: block.input }
            : block.type === "text" ? { type: "text", text: block.text } : { type: "other" });
      return { content, usage: { ...usage, costUsd: costOf(model, usage) }, raw: response.content };
    } catch (error) {
      if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) throw new ModelError("auth");
      if (error instanceof Anthropic.RateLimitError) throw new ModelError("rateLimit");
      if (error instanceof Anthropic.BadRequestError) throw new ModelError("badRequest");
      if (error instanceof Anthropic.APIConnectionTimeoutError) throw new ModelError("timeout");
      if (error instanceof Anthropic.InternalServerError) throw new ModelError("overloaded");
      throw new ModelError("unknown");
    }
  };
}
