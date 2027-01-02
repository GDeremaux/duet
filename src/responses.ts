import type { ProxyOutput, ResponsesRequest } from "./types.ts";
import { COMPUTER_TOOL_NAME, TOOL_SEARCH_NAME, toolDescriptors } from "./request.ts";

type OutputItem = Record<string, unknown>;

const id = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;

function outputItems(request: ResponsesRequest, output: ProxyOutput): OutputItem[] {
  const items: OutputItem[] = [];
  if (output.text) {
    items.push({
      id: id("msg"),
      type: "message",
      status: "completed",
      role: "assistant",
      content: [{ type: "output_text", annotations: [], text: output.text }],
    });
  }
  const descriptors = toolDescriptors(request.tools ?? []);
  for (const call of output.toolCalls) {
    const descriptor = descriptors.find((tool) => tool.proxyName === call.name);
    if (call.name === TOOL_SEARCH_NAME || descriptor?.type === "tool_search") {
      let argumentsValue: unknown;
      try {
        argumentsValue = JSON.parse(call.arguments);
      } catch {
        throw new Error("Tool search arguments must be valid JSON");
      }
      if (
        !argumentsValue ||
        typeof argumentsValue !== "object" ||
        typeof (argumentsValue as { query?: unknown }).query !== "string"
      ) {
        throw new Error("Tool search arguments must include a query string");
      }
      items.push({
        id: id("ts"),
        type: "tool_search_call",
        status: "completed",
        call_id: call.callId ?? id("call"),
        execution: "client",
        arguments: argumentsValue,
      });
      continue;
    }
    if (call.name === COMPUTER_TOOL_NAME || descriptor?.type === "computer") {
      let action: unknown;
      try {
        action = JSON.parse(call.arguments);
      } catch {
        throw new Error("Computer tool arguments must be valid JSON");
      }
      const batched =
        action &&
        typeof action === "object" &&
        Array.isArray((action as { actions?: unknown }).actions)
          ? (action as { actions: unknown[] }).actions
          : undefined;
      items.push({
        id: id("cu"),
        type: "computer_call",
        status: "completed",
        call_id: call.callId ?? id("call"),
        pending_safety_checks: [],
        ...(batched ? { actions: batched } : { action }),
      });
      continue;
    }
    if (descriptor?.type === "custom") {
      items.push({
        id: id("ctc"),
        type: "custom_tool_call",
        status: "completed",
        call_id: call.callId ?? id("call"),
        name: descriptor.name,
        namespace: descriptor.namespace,
        input: call.arguments,
      });
      continue;
    }
    items.push({
      id: id("fc"),
      type: "function_call",
      status: "completed",
      call_id: call.callId ?? id("call"),
      name: descriptor?.name ?? call.name,
      namespace: descriptor?.namespace,
      arguments: call.arguments,
    });
  }
  return items;
}

export function responseObject(request: ResponsesRequest, output: ProxyOutput) {
  return {
    id: id("resp"),
    object: "response",
    created_at: Math.floor(Date.now() / 1000),
    status: "completed",
    error: null,
    incomplete_details: null,
    model: request.model,
    output: outputItems(request, output),
    parallel_tool_calls: true,
    tool_choice: request.tool_choice ?? "auto",
    tools: request.tools ?? [],
    usage: {
      input_tokens: output.usage.inputTokens,
      input_tokens_details: { cached_tokens: 0 },
      output_tokens: output.usage.outputTokens,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: output.usage.totalTokens,
    },
  };
}

type ResponseData = ReturnType<typeof responseObject>;

// Keep one set of IDs and a single sequence counter for partial text and final tools.
export function createResponseStream(request: ResponsesRequest, write: (frame: string) => void) {
  const responseId = id("resp");
  const createdAt = Math.floor(Date.now() / 1000);
  const messageId = id("msg");
  const messageRef = { item_id: messageId, output_index: 0, content_index: 0 };
  let sequence = 0,
    prefix = "";
  let ended = false;
  function event(type: string, fields: Record<string, unknown>) {
    if (ended) throw Error("Response already closed");
    const data = { type, sequence_number: sequence++, ...fields };
    write("event: " + type + "\ndata: " + JSON.stringify(data) + "\n\n");
  }
  function start() {
    if (sequence !== 0) return;
    const empty = responseObject(request, {
      text: "",
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
    });
    event("response.created", {
      response: {
        ...empty,
        id: responseId,
        created_at: createdAt,
        status: "in_progress",
        usage: null,
      },
    });
  }
  function push(text: string) {
    if (!text) return;
    start();
    if (!prefix) {
      event("response.output_item.added", {
        output_index: 0,
        item: {
          id: messageId,
          type: "message",
          role: "assistant",
          status: "in_progress",
          content: [],
        },
      });
      event("response.content_part.added", {
        ...messageRef,
        part: { type: "output_text", annotations: [], text: "" },
      });
    }
    event("response.output_text.delta", { ...messageRef, delta: text });
    prefix += text;
  }
  function finish(response: ResponseData) {
    const first = response.output[0];
    const part =
      first?.type === "message" ? (first.content as Array<{ text: string }>)[0] : undefined;
    const text = part?.text ?? "";
    if (!text.startsWith(prefix)) throw Error("Claude revised already streamed text");
    start();
    // The final result may include a tail, or the whole message on a CLI without deltas.
    push(text.slice(prefix.length));
    const output = response.output.map((item, output_index) => {
      if (item.type === "message") {
        item = { ...item, id: messageId };
        event("response.output_text.done", { ...messageRef, text });
        event("response.content_part.done", { ...messageRef, part });
      } else {
        const pending: OutputItem = { ...item, status: "in_progress" };
        if (item.type === "function_call") pending.arguments = "";
        if (item.type === "custom_tool_call") pending.input = "";
        event("response.output_item.added", { output_index, item: pending });
        const ref = { item_id: item.id, output_index };
        if (item.type === "function_call") {
          event("response.function_call_arguments.delta", { ...ref, delta: item.arguments });
          event("response.function_call_arguments.done", { ...ref, arguments: item.arguments });
        } else if (item.type === "custom_tool_call") {
          const custom = { ...ref, call_id: item.call_id };
          event("response.custom_tool_call_input.delta", { ...custom, delta: item.input });
          event("response.custom_tool_call_input.done", { ...custom, input: item.input });
        }
      }
      event("response.output_item.done", { output_index, item });
      return item;
    });
    event("response.completed", {
      response: { ...response, id: responseId, created_at: createdAt, output },
    });
    ended = true;
    write("data: [DONE]\n\n");
  }
  return { push, finish };
}
