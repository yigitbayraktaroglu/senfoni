import { useRef, useState } from "react";
import { goal, GrokExample } from "./GrokExample";
import "./walkthrough.css";

const steps = [
  ["Plan", "One goal becomes a team",
    "Press Generate and the conductor picks the agents, their tools and whose results each one needs. This goal calls for a guide, so the team includes a writer."],
  ["Perform", "Three searches run together",
    "Press Perform to start. Two researchers check phone specs on the web while a third looks for owner feedback on X. Senfoni runs up to three agents at once."],
  ["Compare", "The analyst can start early",
    "Both spec sheets are ready. The analyst compares them while the third researcher is still reading owner feedback. Each agent waits only for its own inputs."],
  ["Write", "Two paths meet at the writer",
    "The writer combines the comparison and owner feedback into a guide with sources. On stage, a spotlight follows each active agent."],
  ["Review", "Back to the same conductor",
    "Senfoni sends the original goal and plan back to Grok with the team’s results. The same conductor asks the iPhone researcher for a second battery test."],
  ["Revise", "Only affected work repeats",
    "The iPhone researcher checks the claim, then the analyst and writer update their work in order. The other results stay valid. The conductor can request one revision round for up to two agents."],
  ["Deliver", "The guide is ready",
    "The same conductor sees its earlier feedback alongside the revised results and delivers the guide as Markdown. For a simple question, it can answer directly without a writer."],
];

const seats = [
  { x: 240, y: 40, name: "Conductor", role: "Plan", start: 0 },
  { x: 80, y: 146, name: "iPhone", role: "Web search", start: 1 },
  { x: 240, y: 146, name: "Galaxy", role: "Web search", start: 1 },
  { x: 400, y: 146, name: "Owners", role: "X search", start: 1 },
  { x: 160, y: 250, name: "Analyst", role: "Compare", start: 2 },
  { x: 240, y: 350, name: "Writer", role: "Buying guide", start: 3 },

];

function Score({ step }: { step: number }) {
  return (
    <svg className="score" viewBox="0 0 506 446" role="img" aria-label="The iPhone and Galaxy researchers feed the analyst. The analyst and owner research feed the writer. The guide returns to the same conductor for review.">
      <g fill="none" strokeWidth="2">
        <path className={step === 1 ? "cue" : ""} d="M240 73V113 M240 93H92Q80 93 80 105V113 M240 93H388Q400 93 400 105V113" />
        <path className={step === 2 || step === 5 ? "cue" : ""} d="M80 179Q80 198 160 198V217 M240 179Q240 198 160 198" />
        <path className={step === 3 || step === 5 ? "cue" : ""} d="M160 283Q160 300 240 300V317" />
        <path className={step === 3 ? "cue" : ""} d="M400 179V272Q400 300 370 300H240V317" />
        <path className={step === 4 || step === 6 ? "cue" : ""} d="M240 383V395Q240 418 264 418H468Q492 418 492 394V64Q492 40 468 40H315 M325 33L315 40L325 47" />
        {step === 5 && <path className="cue" d="M171 40H104Q80 40 80 64V113" />}
      </g>
      <g>
        <rect x="295" y="400" width="158" height="36" rx="18" />
        <text x="374" y="424">Back for review</text>
      </g>
      {seats.map(({ x, y, name, role, start }, index) => {
        const revision = step === 5 && [1, 4, 5].includes(index);
        const conductor = index === 0;
        const active = (conductor && (step === 4 || step === 5)) || step === start || (index === 3 && step === 2) || revision;
        const done = step > start && (!conductor || step === 6);
        const label = conductor ? ["Plan", "Waiting", "Waiting", "Waiting", "Review", "Send back", "✓ Delivered"][step]
          : revision ? ["", "1. Verify", "", "", "2. Update", "3. Rewrite"][index]
          : active ? role : done ? "✓ Done" : role;
        return (
          <g key={index} transform={`translate(${x} ${y})`} className={active ? "playing" : done ? "finished" : ""}>
            <rect x="-69" y="-33" width="138" height="66" rx="12" />
            <text y="-4">{name}</text>
            <text y="19">{label}</text>
          </g>
        );
      })}
    </svg>
  );
}

export function Walkthrough() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState(0);
  const [api, setApi] = useState(false);
  const last = steps.length - 1;
  const [, title, description] = steps[step]!;
  return (
    <>
      <button className="tour-open" aria-haspopup="dialog" onClick={() => {
        setStep(0);
        setApi(false);
        dialog.current?.showModal();
      }}>How it works</button>
      <dialog className="tour" ref={dialog} aria-labelledby="tour-title" onKeyDown={(event) => {
        if (event.key === "ArrowRight") setStep(Math.min(last, step + 1));
        if (event.key === "ArrowLeft") setStep(Math.max(0, step - 1));
      }}>
        <header>
          <strong id="tour-title">How Senfoni works</strong>
          <button className="tour-mode" aria-pressed={api} onClick={() => setApi(!api)}>
            {api ? "Show diagram" : "Grok request & response"}
          </button>
          <button aria-label="Close walkthrough" onClick={() => dialog.current?.close()}>×</button>
        </header>
        {api ? <GrokExample step={step} /> : (
        <div className="tour-body">
          <section aria-live="polite" aria-atomic="true">
            <blockquote>“{goal}”</blockquote>
            <span>Example · {step + 1} / {steps.length} · {steps[step]![0]}</span>
            <h2>{title}</h2>
            <p>{description}</p>
          </section>
          <Score step={step} />
        </div>
        )}
        <footer>
          <button disabled={!step} onClick={() => setStep(step - 1)}>Back</button>
          <nav aria-label="Walkthrough steps">
            {steps.map(([name], i) => (
              <button key={name} title={name} aria-label={name} aria-current={i === step ? "step" : undefined}
                onClick={() => setStep(i)} />
            ))}
          </nav>
          <button className="tour-next" onClick={() => setStep(step === last ? 0 : step + 1)}>
            {step === last ? "Replay" : "Next"}
          </button>
        </footer>
      </dialog>
    </>
  );
}
