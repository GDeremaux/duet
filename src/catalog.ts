export const aliases = new Map([
  ["claude-opus", "Opus"],
  ["claude-fable", "Fable"],
  ["claude-sonnet", "Sonnet"],
  ["claude-haiku", "Haiku"],
]);

type Model = { slug: string; visibility?: string; priority?: number; [key: string]: unknown };

export function merge(models: Model[], labels: ReadonlyMap<string, string> = aliases) {
  // Inherit the current client's tool dialect, without pinning a specific GPT release.
  const base =
    models.find((m) => m.visibility === "list" && m.slug?.startsWith("gpt-")) ??
    models.find((m) => m.visibility === "list" && !labels.has(m.slug));
  if (!base) return models;
  const existing = new Set(models.map((m) => m.slug));
  return [
    ...models,
    ...Array.from(labels)
      .filter(([slug]) => !existing.has(slug))
      .map(([slug, name], i) => ({
        ...base,
        slug,
        display_name: "Claude " + name,
        description: "Via Claude Code. Sends the thread context to Anthropic.",
        model_messages: null,
        base_instructions:
          "You are Claude " + name + " in Codex. Use the supplied tools for actions.",
        comp_hash: null,
        additional_speed_tiers: [],
        service_tiers: [],
        priority: (base.priority ?? 1) + i,
        availability_nux: null,
        upgrade: null,
        context_window: 200000,
        max_context_window: 200000,
        input_modalities: ["text", "image"],
        use_responses_lite: false,
        support_verbosity: false,
        default_verbosity: null,
        supports_reasoning_effort_updates: false,
        supported_reasoning_levels: [{ effort: "medium", description: "Claude Code default" }],
        default_reasoning_level: "medium",
      })),
  ];
}
