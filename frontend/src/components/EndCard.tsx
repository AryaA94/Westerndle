import { lazy, Suspense, useEffect, useState } from "react";
import { api } from "../api";
import { CHALLENGE_TEXT, challengeUrl, compareChallenge, shareText, streakShareText, type Challenge } from "../logic";
import { copyImage, dailyCard, downloadImage, renderCard, shareAbilities, shareImage, streakCard } from "../shareCard";
import type { GameState, GlobalStats, StreakRun } from "../types";
import { Distribution } from "./StatsModal";
import { Facts } from "./Facts";
import { useCountdown } from "../useCountdown";

// Leaflet is only needed once a game ends, so keep it out of the first page load.
const CampusMap = lazy(() => import("./CampusMap"));

export function EndCard(props: { game: GameState; run?: StreakRun; challenge?: Challenge; onNext?: () => void }) {
  const { game, run, challenge, onNext } = props;
  const won = game.status === "won";
  const answerName = won ? game.guesses[game.guesses.length - 1].name : game.answer?.name;
  const answer = game.answer;
  const [note, setNote] = useState("");
  const [card, setCard] = useState<Blob>();
  const [global, setGlobal] = useState<GlobalStats>();
  const countdown = useCountdown();

  useEffect(() => {
    if (game.mode !== "streak" && game.puzzle) api.stats(game.puzzle, game.mode).then(setGlobal).catch(() => {});
  }, [game.mode, game.puzzle]);

  // Build the result image once the game is over, so the share buttons respond instantly.
  useEffect(() => {
    if (game.status === "playing") return;
    const url = window.location.origin;
    const input =
      run && game.mode === "streak"
        ? streakCard(run, url)
        : game.mode !== "streak" && game.puzzle
          ? dailyCard({ mode: game.mode, puzzle: game.puzzle, guesses: game.guesses, won, maxGuesses: game.maxGuesses, url })
          : undefined;
    if (!input) return;
    let cancelled = false;
    renderCard(input).then((b) => !cancelled && setCard(b)).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [game.status, game.mode, game.puzzle, game.guesses, run?.current, won]); // eslint-disable-line react-hooks/exhaustive-deps

  const flash = (msg: string) => {
    setNote(msg);
    setTimeout(() => setNote(""), 3000);
  };
  const abilities = shareAbilities(card);

  const shareTextBody = () =>
    run
      ? streakShareText(run.current, run.best, window.location.origin)
      : shareText({
          puzzle: game.puzzle,
          photo: game.mode === "photo",
          guesses: game.guesses,
          won,
          maxGuesses: game.maxGuesses,
          // The link carries this score, so whoever opens it sees a friend's result to beat.
          url: game.mode !== "streak" && game.puzzle ? challengeUrl(window.location.origin, game.mode, game.puzzle, won ? game.guesses.length : null) : window.location.origin,
        });

  const share = async () => {
    const text = shareTextBody();
    try {
      if (card && abilities.nativeFile) {
        await shareImage(card, text); // phone share sheet: iMessage, WhatsApp, Instagram...
      } else if (navigator.share && /Mobi/i.test(navigator.userAgent)) {
        await navigator.share({ text });
      } else {
        await navigator.clipboard.writeText(text);
        flash("Copied! Paste it in any chat.");
      }
    } catch {
      /* cancelled */
    }
  };

  const copyPicture = async () => {
    if (!card) return;
    try {
      await copyImage(card);
      flash("Image copied! Paste it in any chat.");
    } catch {
      downloadImage(card);
      flash("Saved as an image.");
    }
  };

  return (
    <section className="flip-in rounded-2xl bg-purple-western p-5 text-white shadow-lg">
      {run && (
        <div className="mb-3 flex items-center justify-between rounded-xl bg-white/10 px-4 py-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-purple-200">{run.over ? "Run over" : "Streak"}</p>
            <p className="font-display text-3xl font-extrabold">🔥 {run.current}</p>
          </div>
          <div className="text-right">
            <p className="text-xs font-semibold uppercase tracking-widest text-purple-200">Best</p>
            <p className="font-display text-3xl font-extrabold">{run.best}</p>
          </div>
        </div>
      )}
      <p className="text-sm font-semibold uppercase tracking-widest text-purple-200">
        {won ? `Solved in ${game.guesses.length}/${game.maxGuesses}` : "Out of guesses"}
      </p>
      <h2 className="mt-1 text-2xl font-bold">{answerName}</h2>
      {challenge && (
        <p className="mt-2 rounded-xl bg-close px-4 py-2 text-sm font-bold text-purple-deep">
          🎯 Friend {challenge.score === null ? "missed it" : `got it in ${challenge.score}/${game.maxGuesses}`} · you {won ? `${game.guesses.length}/${game.maxGuesses}` : "missed"}.{" "}
          {CHALLENGE_TEXT[compareChallenge(won ? game.guesses.length : null, challenge.score)]}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button onClick={share} className="rounded-full bg-white px-5 py-2 font-bold text-purple-western hover:bg-purple-mist">
          {run ? "Share streak" : "Share result"}
        </button>
        {card && !abilities.nativeFile && (
          <button onClick={copyPicture} className="rounded-full border-2 border-white px-4 py-1.5 text-sm font-bold hover:bg-white/10">
            {abilities.copyImage ? "Copy image" : "Save image"}
          </button>
        )}
        {card && abilities.nativeFile && null}
        {game.mode === "streak" ? (
          <button onClick={onNext} className="rounded-full border-2 border-white px-5 py-1.5 font-bold hover:bg-white/10">
            {run?.over ? "Start a new run" : "Next building →"}
          </button>
        ) : (
          <span className="text-sm text-purple-200">
            Next building in <b className="font-mono text-white">{countdown}</b>
          </span>
        )}
      </div>
      {note && (
        <p role="status" className="mt-2 text-sm font-semibold text-purple-100">
          {note}
        </p>
      )}
      {answer?.photo && (
        <figure className="mt-3">
          <img src={answer.photo} alt={answerName} className="max-h-72 w-full rounded-lg object-cover" />
          {answer.photoCredit && (
            <figcaption className="mt-1 text-[11px] text-purple-200">
              Photo:{" "}
              {answer.photoSource ? (
                <a href={answer.photoSource} target="_blank" rel="noreferrer" className="underline hover:text-white">
                  {answer.photoCredit}
                </a>
              ) : (
                answer.photoCredit
              )}
            </figcaption>
          )}
        </figure>
      )}
      {answer && <Facts answer={answer} />}
      {answer && (
        <div className="mt-3 bg-white/10 text-neutral-900 rounded-lg">
          <Suspense fallback={<div className="h-64" />}>
            <CampusMap answer={answer} guesses={game.guesses} />
          </Suspense>
        </div>
      )}

      {global && global.plays > 0 && (
        <div className="mt-4 rounded-xl bg-white/10 p-3">
          <p className="mb-2 text-sm">
            {global.plays} {global.plays === 1 ? "player has" : "players have"} finished today ·{" "}
            {Math.round((global.wins / global.plays) * 100)}% solved it
          </p>
          <Distribution counts={global.distribution} max={Math.max(1, ...global.distribution)} highlight={won ? game.guesses.length : undefined} />
        </div>
      )}

    </section>
  );
}
