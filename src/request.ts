import type { ResponseInputItem, ResponsesRequest, ResponseTool } from "./types.ts";

export const COMPUTER_TOOL_NAME = "__codex_computer_use";
export const TOOL_SEARCH_NAME = "__codex_tool_search";

export type ToolDescriptor = {
  proxyName: string;
  name: string;
  namespace?: string;
  type: "function" | "custom" | "computer" | "tool_search";
  description?: string;
  contract?: unknown;
};

export function toolDescriptors(tools: ResponseTool[]): ToolDescriptor[] {
  const descriptors: ToolDescriptor[] = [];
  for (const tool of tools) {
    if (tool.type === "tool_search") {
      descriptors.push({
        proxyName: TOOL_SEARCH_NAME,
        name: "tool_search",
        type: "tool_search",
        description:
          tool.description ??
          "Search deferred Codex tools and load matching tools for the next model call.",
        contract: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "Specific names and capabilities of the deferred tools to load.",
            },
            limit: { type: "number", description: "Maximum tools to load. Defaults to 8." },
          },
          required: ["query"],
          additionalProperties: false,
        },
      });
      continue;
    }
    if (tool.type === "namespace") {
      descriptors.push(
        ...toolDescriptors(tool.tools ?? []).map((nested) => ({
          ...nested,
          namespace: tool.name,
          proxyName: `${tool.name}.${nested.proxyName}`,
        })),
      );
      continue;
    }
    if (tool.type === "computer" || tool.type === "computer_use_preview") {
      descriptors.push({
        proxyName: COMPUTER_TOOL_NAME,
        name: "computer",
        type: "computer",
        description: "Control the Codex Desktop browser using visual computer actions.",
      });
      continue;
    }
    if (!tool.name) continue;
    descriptors.push({
      proxyName: tool.namespace ? `${tool.namespace}.${tool.name}` : tool.name,
      name: tool.name,
      namespace: tool.namespace,
      type: tool.type === "custom" ? "custom" : "function",
      description: tool.description,
      contract: tool.type === "custom" ? tool.format : tool.parameters,
    });
  }
  return descriptors;
}

const textFromContent = (content: ResponseInputItem["content"]): string => {
  if (typeof content === "string") return content;
  return (content ?? [])
    .filter((part) => ["input_text", "output_text", "text"].includes(part.type ?? ""))
    .map((part) => part.text ?? "")
    .join("\n");
};

const serializeItem = (item: ResponseInputItem): string => {
  if (item.type === "tool_search_call") {
    return `<assistant_tool_call name=${JSON.stringify(TOOL_SEARCH_NAME)} call_id=${JSON.stringify(item.call_id)}>\n${JSON.stringify(item.arguments ?? {})}\n</assistant_tool_call>`;
  }
  if (item.type === "tool_search_output") {
    return `<tool_result call_id=${JSON.stringify(item.call_id)}>\n${JSON.stringify(item.tools ?? [])}\n</tool_result>`;
  }
  if (item.type === "function_call" || item.type === "custom_tool_call") {
    return `<assistant_tool_call name=${JSON.stringify([item.namespace, item.name].filter(Boolean).join("."))} call_id=${JSON.stringify(item.call_id)}>\n${item.arguments ?? item.input ?? "{}"}\n</assistant_tool_call>`;
  }
  if (item.type === "function_call_output" || item.type === "custom_tool_call_output") {
    const output = typeof item.output === "string" ? item.output : JSON.stringify(item.output);
    return `<tool_result call_id=${JSON.stringify(item.call_id)}>\n${output ?? ""}\n</tool_result>`;
  }
  if (item.type === "computer_call") {
    return `<assistant_computer_call call_id=${JSON.stringify(item.call_id)}>\n${JSON.stringify(item.actions ?? item.action ?? {})}\n</assistant_computer_call>`;
  }
  if (item.type === "computer_call_output") {
    return "<computer_result>" + JSON.stringify(item.output) + "</computer_result>";
  }
  if (item.type === "reasoning" || item.type === "configuration_update") return "";
  const role = item.role ?? (item.type === "message" ? "user" : (item.type ?? "input"));
  return `<${role}>\n${textFromContent(item.content)}\n</${role}>`;
};

const COMPUTER_ACTIONS = {
  actions: [
    { type: "click", x: 100, y: 200, button: "left", keys: [] },
    { type: "double_click", x: 100, y: 200, keys: [] },
    { type: "move", x: 100, y: 200, keys: [] },
    { type: "scroll", x: 100, y: 200, scroll_x: 0, scroll_y: 500, keys: [] },
    { type: "keypress", keys: ["ENTER"] },
    { type: "type", text: "text to enter" },
    {
      type: "drag",
      path: [
        { x: 100, y: 200 },
        { x: 200, y: 300 },
      ],
      keys: [],
    },
    { type: "screenshot" },
    { type: "wait" },
  ],
};

const describeTool = (tool: ToolDescriptor): string => {
  const contract = tool.type === "computer" ? COMPUTER_ACTIONS : tool.contract;
  return [
    `- name: ${tool.proxyName}`,
    `  type: ${tool.type}`,
    tool.description ? `  description: ${tool.description}` : "",
    contract ? `  argument_contract: ${JSON.stringify(contract)}` : "",
  ]
    .filter(Boolean)
    .join("\n");
};

export function requestToPrompt(request: ResponsesRequest): string {
  const input =
    typeof request.input === "string"
      ? `<user>\n${request.input}\n</user>`
      : request.input.map(serializeItem).join("\n\n");
  const tools = toolDescriptors(request.tools ?? []);
  const toolInstructions =
    tools.length === 0
      ? ""
      : `

<available_tools>
${tools.map(describeTool).join("\n")}
</available_tools>

You are the model inside the Codex agent loop. Return Codex-provided tool requests in tool_calls even when Claude has an equivalent built-in tool. For a function tool, arguments must be a JSON object encoded as a string. For a custom tool, arguments must be the exact raw input string. For ${TOOL_SEARCH_NAME}, arguments must be {"query":"specific tool names and capabilities","limit":8} encoded as JSON; use it before concluding that an instructed MCP, plugin, app, browser, node_repl, or cua_repl tool is unavailable. For ${COMPUTER_TOOL_NAME}, arguments must be one computer action object or {"actions":[...]} encoded as JSON. Use only listed tool names. You may return multiple independent tool calls. Do not claim a Codex tool succeeded until its tool result appears in the conversation. Screenshots are attached directly.`;

  return [
    request.instructions ? `<instructions>\n${request.instructions}\n</instructions>` : "",
    input,
    toolInstructions,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function continuationRequest(
  request: ResponsesRequest,
  callIds: ReadonlySet<string>,
): ResponsesRequest | undefined {
  if (typeof request.input === "string") return undefined;
  const firstOutput = request.input.findIndex(
    (item) =>
      typeof item.call_id === "string" &&
      callIds.has(item.call_id) &&
      [
        "function_call_output",
        "custom_tool_call_output",
        "computer_call_output",
        "tool_search_output",
      ].includes(item.type ?? ""),
  );
  if (firstOutput < 0) return undefined;
  return { ...request, instructions: undefined, input: request.input.slice(firstOutput) };
}

export function outputSchema(tools: ResponseTool[]): Record<string, unknown> {
  const descriptors = toolDescriptors(tools);
  const properties: Record<string, unknown> = {
    text: {
      type: "string",
      description: "Assistant text to show before or instead of tool calls.",
    },
    tool_calls: { type: "array", items: { type: "string" }, maxItems: 0 },
  };

  if (descriptors.length > 0) {
    properties.tool_calls = {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string", enum: descriptors.map((tool) => tool.proxyName) },
          arguments: { type: "string" },
        },
        required: ["name", "arguments"],
        additionalProperties: false,
      },
    };
  }

  return {
    type: "object",
    properties,
    required: ["text", "tool_calls"],
    additionalProperties: false,
  };
}

export function prepareClaudePrompt(request: ResponsesRequest) {
  const images: unknown[] = [];
  const convert = (part: any) => {
    if (typeof part?.image_url !== "string") return part;
    const m = /^data:(image\/(?:png|jpeg|webp|gif));base64,(.+)$/s.exec(part.image_url);
    if (!m) return { type: "input_text", text: "[Remote image unavailable]" };
    images.push({ type: "image", source: { type: "base64", media_type: m[1], data: m[2] } });
    return { type: "input_text", text: "[Attached image " + images.length + "]" };
  };
  const map = (v: any) => (Array.isArray(v) ? v.map(convert) : convert(v));
  const input =
    typeof request.input === "string"
      ? request.input
      : request.input.map((i) => ({ ...i, content: map(i.content), output: map(i.output) }));
  const text = requestToPrompt({ ...request, input });
  return { prompt: [{ type: "text", text }, ...images] };
}
export function validateRequest(value: unknown): ResponsesRequest {
  if (!value || typeof value !== "object") throw new Error("Request body must be a JSON object");
  const request = value as Partial<ResponsesRequest>;
  if (typeof request.model !== "string" || request.model.length === 0)
    throw new Error("model is required");
  if (typeof request.input !== "string" && !Array.isArray(request.input))
    throw new Error("input must be a string or array");
  if (request.tools && !Array.isArray(request.tools)) throw new Error("tools must be an array");
  return request as ResponsesRequest;
}
