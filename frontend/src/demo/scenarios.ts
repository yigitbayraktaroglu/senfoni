/**
 * Goals the static demo offers. The fixture provider picks its scripted scenario by
 * keywords (backend/src/fixture.ts), so free text would mostly land on the same plan;
 * these cover every scenario. They match the fixture prompts in the README.
 */
export interface Scenario {
  goal: string;
  hint: string;
}

export const SCENARIOS: readonly Scenario[] = [
  {
    goal: "Compare the iPhone 17 Pro and Galaxy S26 Ultra and write a buying guide. Retry.",
    hint: "A five-agent guide. The conductor asks for better battery evidence, and the affected branch runs again.",
  },
  { goal: "Which phone has better battery life?", hint: "The conductor streams a direct answer. There is no writer." },
  { goal: "Which phone lasts longer? Retry.", hint: "Only the iPhone researcher repeats. The conductor answers after the second review." },
  { goal: "Write a phone buying guide.", hint: "Three researchers, one analyst and one writer finish without a revision." },
  { goal: "Olostep guide", hint: "Four separate Olostep tasks feed a Grok analyst and writer. All calls are simulated." },
  { goal: "Olostep guide retry", hint: "The analyst and writer repeat. The Olostep counter stays at four because the evidence is reused." },
  { goal: "Write a phone buying guide. Fail.", hint: "The X search fails, the writer is skipped, and the conductor recovers the blocked branch." },
];
