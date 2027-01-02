// Claude Code sends StructuredOutput as a stream of incomplete JSON strings.
// Read only the top-level "text" value. Names, arguments and reasoning must
// never appear as assistant prose. The final result is still validated normally.
export type PartialEvent = {
  type: string;
  index?: number;
  content_block?: { type?: string; name?: string };
  delta?: { type?: string; partial_json?: string };
};

class TextField {
  private depth = 0;
  private key = "";
  private expectingKey = false;
  private quoted: "key" | "text" | "skip" | undefined;
  private escape = "";
  private high = "";
  private finished = false;

  push(json: string): string {
    let output = "";
    for (const c of json) {
      if (this.finished) break;
      if (!this.quoted) {
        if (c === "{" || c === "[") {
          this.depth++;
          this.expectingKey = this.depth === 1 && c === "{";
        } else if (c === "}" || c === "]") {
          this.depth--;
          if (!this.depth) this.finished = true;
        } else if (this.depth === 1 && c === ",") {
          this.expectingKey = true;
          this.key = "";
        } else if (c === '"') {
          this.quoted =
            this.depth !== 1
              ? "skip"
              : this.expectingKey
                ? "key"
                : this.key === "text"
                  ? "text"
                  : "skip";
        }
        continue;
      }

      let value = c;
      if (this.escape) {
        this.escape += c;
        if (this.escape.startsWith("\\u") && this.escape.length < 6) continue;
        value = JSON.parse('"' + this.escape + '"');
        this.escape = "";
      } else if (c === "\\") {
        this.escape = c;
        continue;
      } else if (c === '"') {
        if (this.quoted === "text") this.finished = true;
        this.quoted = undefined;
        this.expectingKey = false;
        continue;
      }
      if (this.quoted === "key") this.key += value;
      if (this.quoted === "text") {
        if (this.high) {
          if (!/^[\uDC00-\uDFFF]$/.test(value)) throw Error("Incomplete Unicode pair");
          output += this.high + value;
          this.high = "";
        } else if (/^[\uD800-\uDBFF]$/.test(value)) this.high = value;
        else output += value;
      }
    }
    return output;
  }
}

export function partialText(emit: (text: string) => void) {
  let index: number | undefined;
  let field: TextField | undefined;
  let sent = false;
  return (event: PartialEvent) => {
    if (
      event.type === "message_start" ||
      (event.type === "content_block_stop" && event.index === index)
    ) {
      index = undefined;
      field = undefined;
    }
    if (
      event.type === "content_block_start" &&
      !sent &&
      event.content_block?.type === "tool_use" &&
      event.content_block.name === "StructuredOutput" &&
      typeof event.index === "number"
    ) {
      index = event.index;
      field = new TextField();
    }
    if (
      field &&
      event.type === "content_block_delta" &&
      event.index === index &&
      event.delta?.type === "input_json_delta" &&
      typeof event.delta.partial_json === "string"
    ) {
      const chunk = field.push(event.delta.partial_json);
      if (chunk) {
        sent = true;
        emit(chunk);
      }
    }
  };
}
