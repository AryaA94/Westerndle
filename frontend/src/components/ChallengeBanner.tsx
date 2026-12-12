import { CHALLENGE_TEXT, compareChallenge, type Challenge } from "../logic";
import type { DailyMeta, GameState, Mode } from "../types";

/** On the menu: a friend's score to beat, or how you did against it if you've already played. */
export function ChallengeBanner(props: {
  challenge: Challenge;
  daily: DailyMeta;
  game?: GameState;
  onPlay: (m: Mode) => void;
  onDismiss: () => void;
}) {
  const { challenge, daily, game, onPlay, onDismiss } = props;
  const label = `${challenge.mode === "photo" ? "Photo" : "Daily"} #${challenge.puzzle}`;
  const max = challenge.mode === "photo" ? daily.photoMaxGuesses : daily.maxGuesses;
  const theirs = challenge.score === null ? `missed ${label}` : `got ${label} in ${challenge.score}/${max}`;
  const done = game && game.status !== "playing";
  const expired = challenge.puzzle !== daily.puzzle;

  let body: string;
  if (expired) body = `That challenge was for ${label}, which is over. Today's puzzle is #${daily.puzzle}.`;
  else if (done) {
    const mine = game.status === "won" ? game.guesses.length : null;
    body = `You ${mine === null ? "missed it" : `got it in ${mine}/${max}`}. ${CHALLENGE_TEXT[compareChallenge(mine, challenge.score)]}`;
  } else body = "Can you beat that?";

  return (
    <div className="card-rise relative mt-5 overflow-hidden rounded-3xl bg-gradient-to-r from-close to-[#f0c14b] p-5 pr-12 text-purple-deep shadow-lg">
      <p className="text-xs font-bold uppercase tracking-widest opacity-70">🎯 Friend challenge</p>
      <p className="font-display mt-1 text-xl font-extrabold leading-tight">A friend {theirs}.</p>
      <p className="mt-1 text-sm font-semibold">{body}</p>
      {!expired && !done && (
        <button
          onClick={() => onPlay(challenge.mode)}
          className="mt-3 rounded-full bg-purple-deep px-5 py-2 text-sm font-bold text-white shadow hover:bg-purple-western"
        >
          Play {label} →
        </button>
      )}
      <button onClick={onDismiss} aria-label="Dismiss" className="absolute right-3 top-3 grid h-8 w-8 place-items-center rounded-full text-xl leading-none hover:bg-black/10">
        ×
      </button>
    </div>
  );
}
