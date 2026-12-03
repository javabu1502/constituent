/**
 * The model the org assistant runs on. It used to default to the top model,
 * 'claude-opus-5'. It now defaults to the model the rest of the app uses for
 * generation (CLAUDE_MODEL, falling back to 'claude-sonnet-4-6', exactly as
 * lib/claude.ts does), so a tool-using chat is priced like the other
 * generation routes. ORG_ASSISTANT_MODEL still overrides.
 */
export function orgAssistantModel(e: Record<string, string | undefined> = process.env): string {
  return e.ORG_ASSISTANT_MODEL || e.CLAUDE_MODEL || 'claude-sonnet-4-6';
}
