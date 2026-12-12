import { useState, type ReactNode } from "react";
import { Modal } from "./Modal";
import { Tile } from "./Tile";

/**
 * "How to play": a four-step walkthrough shown automatically on a player's first game and
 * from the ? button any time. It teaches with an example guess at a made-up building.
 */
export function HelpModal({ maxGuesses, photoGuesses, onClose }: { maxGuesses: number; photoGuesses: number; onClose: () => void }) {
  const [step, setStep] = useState(0);

  const steps: { title: string; body: ReactNode }[] = [
    {
      title: "Find the mystery building",
      body: (
        <>
          <p>
            Every day there's a new mystery building somewhere on <b>Western's campus</b>. You have <b>{maxGuesses} guesses</b> to name it.
          </p>
          <p>Each guess tells you how close you are, so you can narrow it down. Let's see how to read the answers.</p>
          <div className="rounded-xl bg-purple-mist p-3 text-center text-sm font-semibold text-purple-western dark:bg-white/10 dark:text-purple-200">
            Type a building name or code (like <b>UCC</b> or <b>Weldon</b>) and pick it from the list.
          </div>
        </>
      ),
    },
    {
      title: "Read the tiles",
      body: (
        <>
          <ExampleHeader />
          <div className="grid grid-cols-4 gap-1.5" aria-label="Example result">
            <Tile label="Zone" value="Core" match="correct" />
            <Tile label="Type" value="Library" match="wrong" />
            <Tile label="Built" value={1972} match="close" hint="lower" />
            <Tile label="Size" value="76k ft²" match="correct" />
          </div>
          <ul className="space-y-1 text-sm">
            <li><b className="text-purple-western dark:text-purple-300">Purple</b>: right (Zone here, and Size, which means within 10%).</li>
            <li><b className="text-close">Gold</b>: close (within 10 years, or within about a third of the size).</li>
            <li><b>White</b>: not a match (the answer isn't a library).</li>
            <li><b>▲ / ▼</b>: the answer is later or bigger (▲), or earlier or smaller (▼). Here it was built before 1972.</li>
            <li><b>?</b>: a dashed tile means we have no verified data for that building, so it tells you nothing.</li>
          </ul>
        </>
      ),
    },
    {
      title: "Follow the arrow",
      body: (
        <>
          <ExampleHeader />
          <div className="flex items-center justify-between rounded-xl bg-white p-3 shadow-sm ring-1 ring-purple-western/10 dark:bg-white/5 dark:ring-white/10">
            <span className="font-semibold">Example Hall</span>
            <span className="flex items-center gap-2">
              <span className="font-display font-bold text-purple-western dark:text-purple-200">450 m</span>
              <span className="grid h-8 w-8 place-items-center rounded-full bg-purple-western text-white shadow">
                <svg width="14" height="14" viewBox="0 0 24 24" style={{ transform: "rotate(45deg)" }} aria-hidden="true">
                  <path d="M12 2 L20 20 L12 15 L4 20 Z" fill="currentColor" />
                </svg>
              </span>
            </span>
          </div>
          <p>
            The arrow points <b>from your guess toward the answer</b>, and the distance says how far. Here the answer is about
            450 m north-east of Example Hall.
          </p>
          <p>The bar under each guess shows how close you are across campus: fuller means closer.</p>
        </>
      ),
    },
    {
      title: "Clues and modes",
      body: (
        <>
          <p>
            You start with a free clue (the building's <b>type</b>). Missing unlocks more: its <b>zone</b>, the <b>decade it was built</b>, then its{" "}
            <b>first letter</b>.
          </p>
          <ul className="space-y-1 text-sm">
            <li>📷 <b>Photo</b>: name the building from a blurry close-up that zooms out with each miss ({photoGuesses} guesses).</li>
            <li>🔥 <b>Endless</b>: building after building with 3 guesses each. How long can you keep your streak?</li>
          </ul>
          <p className="text-sm text-neutral-600 dark:text-neutral-300">
            When you finish, share your result. Friends who open the link see your score and can try to beat it. A new puzzle arrives at midnight
            (London, ON time).
          </p>
          <p className="text-xs text-silver">Fan-made. Not affiliated with or endorsed by Western University.</p>
        </>
      ),
    },
  ];

  const last = step === steps.length - 1;
  const current = steps[step];

  return (
    <Modal title="How to play" onClose={onClose}>
      <div className="space-y-3 text-sm leading-relaxed" aria-live="polite">
        <p className="text-xs font-bold uppercase tracking-widest text-purple-western/70 dark:text-purple-200/70">
          Step {step + 1} of {steps.length}
        </p>
        <h3 className="font-display text-xl font-extrabold text-purple-deep dark:text-white">{current.title}</h3>
        {current.body}
      </div>

      <div className="mt-5 flex items-center justify-between">
        <ol className="flex gap-1.5" aria-hidden="true">
          {steps.map((_, i) => (
            <li key={i} className={`h-2 w-2 rounded-full ${i === step ? "bg-purple-western dark:bg-purple-300" : "bg-purple-mist dark:bg-white/20"}`} />
          ))}
        </ol>
        <div className="flex items-center gap-2">
          {step > 0 ? (
            <button onClick={() => setStep(step - 1)} className="rounded-full px-4 py-2 text-sm font-bold text-purple-western hover:bg-purple-mist dark:text-purple-200 dark:hover:bg-white/10">
              Back
            </button>
          ) : (
            <button onClick={onClose} className="rounded-full px-4 py-2 text-sm font-semibold text-silver hover:text-purple-western">
              Skip
            </button>
          )}
          <button
            onClick={() => (last ? onClose() : setStep(step + 1))}
            className="rounded-full bg-purple-western px-5 py-2 text-sm font-bold text-white shadow hover:bg-purple-deep"
          >
            {last ? "Let's play" : "Next"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function ExampleHeader() {
  return (
    <p className="text-xs font-semibold text-silver">
      Example: you guess <b>Example Hall</b> (a made-up building).
    </p>
  );
}
