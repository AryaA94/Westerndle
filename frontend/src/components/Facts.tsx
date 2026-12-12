import type { Answer } from "../types";

/** After a game: sourced facts about the building, and (if any) student lore, clearly marked as unverified. */
export function Facts({ answer }: { answer: Answer }) {
  const facts = answer.facts ?? [];
  const lore = answer.lore ?? [];
  if (facts.length === 0 && lore.length === 0) return null;

  return (
    <div className="mt-3 space-y-3 text-neutral-900">
      {facts.length > 0 && (
        <section aria-label="Did you know?" className="rounded-xl bg-white/95 p-4 shadow-sm">
          <h3 className="text-xs font-bold uppercase tracking-widest text-purple-western">💡 Did you know?</h3>
          <ul className="mt-2 space-y-3">
            {facts.map((f) => (
              <li key={f.text} className="text-sm leading-relaxed">
                {f.text}{" "}
                <a href={f.source.url} target="_blank" rel="noreferrer" className="whitespace-nowrap text-xs font-semibold text-purple-western underline" title={f.source.title} aria-label={`Source: ${f.source.title}`}>
                  Source
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      {lore.length > 0 && (
        <section aria-label="Student lore, not verified" className="rounded-xl border-2 border-dashed border-close bg-[#fff8e5] p-4">
          <h3 className="flex flex-wrap items-center gap-2 text-xs font-bold uppercase tracking-widest text-[#7a5a00]">
            💬 Students say
            <span className="rounded-full bg-close px-2 py-0.5 text-[10px] tracking-wider text-purple-deep">Not verified</span>
          </h3>
          <ul className="mt-2 space-y-3">
            {lore.map((l) => (
              <li key={l.text} className="text-sm leading-relaxed">
                {l.text}
                <span className="block text-xs text-[#7a5a00]">
                  {l.url ? (
                    <a href={l.url} target="_blank" rel="noreferrer" className="underline">
                      {l.heard}
                    </a>
                  ) : (
                    l.heard
                  )}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11px] text-[#7a5a00]">Campus stories people repeat. We couldn't confirm them, so treat them as folklore.</p>
        </section>
      )}
    </div>
  );
}
