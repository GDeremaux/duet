import type { ResponsesRequest } from "./types.ts";

const descriptions = {
  low: "Quick answers for simple tasks",
  medium: "Balance speed and reasoning depth",
  high: "More reasoning for complex tasks",
  xhigh: "Extra reasoning for difficult problems",
  max: "Maximum reasoning effort",
};
export type Effort = keyof typeof descriptions;

export function supportedEfforts(row: {
  supportsEffort?: boolean;
  supportedEffortLevels?: unknown;
}): Effort[] {
  const values = row.supportedEffortLevels;
  if (row.supportsEffort === false || !Array.isArray(values)) return [];
  return (Object.keys(descriptions) as Effort[]).filter((level) => values.includes(level));
}

export function effortSettings(levels: readonly Effort[]) {
  // A single placeholder keeps older clients usable without advertising a slider.
  if (!levels.length)
    return {
      supports_reasoning_effort_updates: false,
      supported_reasoning_levels: [{ effort: "medium", description: "Claude Code default" }],
      default_reasoning_level: "medium",
    };
  return {
    supports_reasoning_effort_updates: levels.length > 1,
    supported_reasoning_levels: levels.map((effort) => ({
      effort,
      description: descriptions[effort],
    })),
    default_reasoning_level: levels.includes("medium") ? "medium" : levels[0],
  };
}

export function effortForTurn(
  request: ResponsesRequest,
  levels: readonly Effort[],
): Effort | undefined {
  if (!levels.length) return undefined;
  // Some Codex clients keep the first turn's effort on the envelope and append
  // typed configuration updates to the input. User messages never set flags.
  const update = Array.isArray(request.input)
    ? request.input.findLast(
        (item) => item.type === "configuration_update" && item.reasoning?.effort != null,
      )
    : undefined;
  const requested = update?.reasoning?.effort ?? request.reasoning?.effort;
  if (requested == null) return undefined;
  const selected = levels.find((level) => level === requested);
  if (!selected) throw new RangeError("Unsupported Claude reasoning effort");
  return selected;
}
