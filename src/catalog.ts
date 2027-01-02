import { effortSettings, type Effort } from "./effort.ts";
export const aliases = new Map([
  ["claude-opus", "Opus"],
  ["claude-fable", "Fable"],
  ["claude-sonnet", "Sonnet"],
  ["claude-haiku", "Haiku"],
]);

type Model = { slug: string; visibility?: string; priority?: number; [key: string]: unknown };

export type CatalogChoice = { slug: string; label: string; efforts: readonly Effort[] };
export function merge(
  models: Model[],
  choices: readonly CatalogChoice[] = Array.from(aliases, ([slug, label]) => ({
    slug,
    label,
    efforts: [],
  })),
) {
  // Inherit the current client's tool dialect, without pinning a specific GPT release.
  const base =
    models.find((m) => m.visibility === "list" && m.slug?.startsWith("gpt-")) ??
    models.find((m) => m.visibility === "list" && !choices.some((c) => c.slug === m.slug));
  if (!base) return models;
  const existing = new Set(models.map((m) => m.slug));
  return [
    ...models,
    ...choices
      .filter(({ slug }) => !existing.has(slug))
      .map(({ slug, label: name, efforts }, i) => ({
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
        ...effortSettings(efforts),
      })),
  ];
}
