import { useRef, useState } from "react";
import { goal, GrokExample, operations } from "./GrokExample";
import "./walkthrough.css";

const steps = [
  ["Plan", "One goal becomes a team",
    "Press Generate and the conductor picks the agents, their tools and whose results each one needs. This goal calls for a guide, so the team includes a writer."],
  ["Perform", "Four direct Olostep tasks",
    "Search, Crawl and Batch start in parallel. Scrape reads the first link that Search finds. Senfoni calls Olostep directly for all four tasks."],
  ["Compare", "Grok compares the evidence",
    "The analyst receives both spec sheets, two reviews and their source links. It can check owner feedback on X before weighing the trade-offs."],
  ["Write", "The writer builds the guide",
    "The writer turns the analysis into a buying guide with sources. On stage, each seat represents a task and the spotlight shows who’s working."],
  ["Review", "Back to the same conductor",
    "The conductor reads the evidence alongside its original goal and plan. It asks the analyst to compare the test conditions behind two battery figures."],
  ["Revise", "Only affected work repeats",
    "The analyst checks the existing evidence and the writer updates the guide. All four Olostep results stay available without another retrieval."],
  ["Deliver", "The guide is ready",
    "The same conductor sees its earlier feedback alongside the revised results and delivers the guide as Markdown. For a simple question, it can answer directly without a writer."],
];

const seats = [
  { x: 240, y: 40, name: "Conductor", role: "Plan", start: 0 },
  { x: 80, y: 138, name: "iPhone", role: "Search", start: 1 },
  { x: 240, y: 138, name: "Galaxy", role: "Crawl", start: 1 },
  { x: 400, y: 138, name: "Reviews", role: "Batch", start: 1 },
  { x: 80, y: 233, name: "Spec sheet", role: "Scrape", start: 1 },
  { x: 240, y: 318, name: "Analyst", role: "Compare + X", start: 2 },
  { x: 240, y: 414, name: "Writer", role: "Buying guide", start: 3 },
];

function Score({ step }: { step: number }) {
  return (
    <svg className="score" viewBox="0 0 506 468" role="img" aria-label="Olostep Search feeds Scrape. Scrape, Crawl and Batch feed the Grok analyst and then the writer. The guide returns to the same conductor.">
      <g fill="none" strokeWidth="2">
        <path className={step === 1 ? "cue" : ""} d="M240 73V105 M240 89H92Q80 89 80 101V105 M240 89H388Q400 89 400 101V105 M80 171V200" />
        <path className={step === 2 ? "cue" : ""} d="M80 266V295Q80 318 110 318H171 M240 171V285 M400 171V295Q400 318 370 318H309" />
        <path className={step === 3 || step === 5 ? "cue" : ""} d="M240 351V381" />
        <path className={step === 4 || step === 6 ? "cue" : ""} d="M309 414H468Q492 414 492 390V64Q492 40 468 40H315 M325 33L315 40L325 47" />
        {step === 5 && <path className="cue" d="M171 40H18Q4 40 4 54V350Q4 369 24 369H192V351" />}
      </g>
      {seats.map(({ x, y, name, role, start }, index) => {
        const revision = step === 5 && [5, 6].includes(index);
        const conductor = index === 0;
        const active = (conductor && (step === 4 || step === 5)) || step === start || revision;
        const done = step > start && (!conductor || step === 6);
        const label = conductor ? ["Plan", "Waiting", "Waiting", "Waiting", "Review", "Send back", "✓ Delivered"][step]
          : revision ? index === 5 ? "1. Recheck" : "2. Rewrite"
          : active ? role : done ? "✓ Done" : role;
        return (
          <g data-provider={[1, 2, 3, 4].includes(index) ? "olostep" : "grok"} key={index} transform={`translate(${x} ${y})`} className={active ? "playing" : done ? "finished" : ""}>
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
  const [mode, setMode] = useState<"Diagram" | "Grok API" | "Olostep API">("Diagram");
  const [operation, setOperation] = useState(0);
  const external = mode === "Olostep API";
  const current = external ? operation : step;
  const move = external ? setOperation : setStep;
  const names = external ? operations.map((o) => o.actor) : steps.map(([name]) => name);
  const last = names.length - 1;
  const [, title, description] = steps[step]!;
  return (
    <>
      <button className="tour-open" aria-haspopup="dialog" onClick={() => {
        setStep(0);
        setMode("Diagram");
        setOperation(0);
        dialog.current?.showModal();
      }}>How it works</button>
      <dialog className="tour" ref={dialog} aria-labelledby="tour-title" onKeyDown={(event) => {
        if (event.key === "ArrowRight") move(Math.min(last, current + 1));
        if (event.key === "ArrowLeft") move(Math.max(0, current - 1));
      }}>
        <header>
          <strong id="tour-title">How Senfoni works</strong>
          <div className="tour-modes">
            {(["Diagram", "Grok API", "Olostep API"] as const).map((name) => (
              <button key={name} aria-pressed={mode === name} onClick={() => setMode(name)}>{name}</button>
            ))}
          </div>
          <button aria-label="Close walkthrough" onClick={() => dialog.current?.close()}>×</button>
        </header>
        {mode !== "Diagram" ? <GrokExample step={current} olostep={external} /> : (
        <div className="tour-body">
          <section aria-live="polite" aria-atomic="true">
            <blockquote>“{goal}”</blockquote>
            <span>Example · {step + 1} / {steps.length} · {steps[step]![0]}</span>
            <h2>{title}</h2>
            <p>{description}</p>
          </section>
          <div className="tour-score"><Score step={step} /><div className="provider-counts"><span data-provider="grok">Grok</span><span data-provider="olostep">Olostep</span></div></div>
        </div>
        )}
        <footer>
          <button disabled={!current} onClick={() => move(current - 1)}>Back</button>
          <nav aria-label="Walkthrough steps">
            {names.map((name, i) => (
              <button key={name} title={name} aria-label={name} aria-current={i === current ? "step" : undefined}
                onClick={() => move(i)} />
            ))}
          </nav>
          <button className="tour-next" onClick={() => move(current === last ? 0 : current + 1)}>
            {current === last ? "Replay" : "Next"}
          </button>
        </footer>
      </dialog>
    </>
  );
}
