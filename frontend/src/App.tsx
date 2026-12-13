import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, api } from "./api";
import { arcadiaToken } from "./arcadia";
import { ArcadiaBanner } from "./components/ArcadiaBanner";
import { AccountButton, AccountModal } from "./components/AccountModal";
import { ClueBar } from "./components/ClueBar";
import { EndCard } from "./components/EndCard";
import { GuessInput } from "./components/GuessInput";
import { GuessRow } from "./components/GuessRow";
import { Header } from "./components/Header";
import { MysteryCard } from "./components/MysteryCard";
import { PhotoCard } from "./components/PhotoCard";
import { HelpModal } from "./components/HelpModal";
import { FeedbackInbox, FeedbackModal } from "./components/FeedbackModal";
import { Landing } from "./components/Landing";
import { StatsModal } from "./components/StatsModal";
import { applyResult, finishStreakRound, parseChallenge, streakExclude, type Challenge } from "./logic";
import { celebrate } from "./confetti";
import { storage } from "./storage";
import { useAccount } from "./useAccount";
import type { BuildingName, Clue, DailyMeta, DailyMode, GameState, Mode, ServerGame, StreakRun } from "./types";

function toGameState(sg: ServerGame): GameState {
  return {
    mode: sg.mode, puzzle: sg.puzzle, maxGuesses: sg.maxGuesses, hintAfter: sg.hintAfter, guesses: sg.guesses, status: sg.status,
    hint: sg.hint ?? undefined, answer: sg.answer, clues: sg.clues, server: true, scored: sg.scored,
  };
}

export default function App() {
  const [buildings, setBuildings] = useState<BuildingName[]>([]);
  const [daily, setDaily] = useState<DailyMeta>();
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [screen, setScreen] = useState<"menu" | "play">("menu");
  const [mode, setMode] = useState<Mode>("daily");
  const [run, setRun] = useState<StreakRun>(() => storage.streak());
  const [game, setGame] = useState<GameState>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [clues, setClues] = useState<Clue[]>([]);
  const [modal, setModal] = useState<"help" | "stats" | null>(null);

  // Accounts. Signed-in players' daily and photo games live on the server.
  const account = useAccount();
  const user = account.user;
  const [serverGames, setServerGames] = useState<Partial<Record<DailyMode, ServerGame>>>({});
  const [gamesLoaded, setGamesLoaded] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [importNote, setImportNote] = useState<string>();
  const [serverStats, setServerStats] = useState<Awaited<ReturnType<typeof api.myStats>>>();
  const [syncTick, setSyncTick] = useState(0);
  // A friend's result from a shared link (?c=d102.4). Read once, then tidy the address bar.
  const [challenge, setChallenge] = useState<Challenge | null>(() => parseChallenge(window.location.search));
  useEffect(() => {
    if (window.location.search.includes("c=")) window.history.replaceState(null, "", window.location.pathname);
  }, []);

  useEffect(() => {
    Promise.all([api.buildings(), api.daily()])
      .then(([b, d]) => {
        setBuildings(b);
        setDaily(d);
      })
      .catch(() => setError("Couldn't reach the server. Try refreshing."));
  }, []);

  // A tab left open overnight should move on to the new puzzle when the player comes back.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      setSyncTick((t) => t + 1); // also re-read the server's copy of any game in progress
      api
        .daily()
        .then((d) => setDaily((old) => (old && old.puzzle === d.puzzle ? old : d)))
        .catch(() => {});
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    const timer = setInterval(refresh, 60_000);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      clearInterval(timer);
    };
  }, []);

  // The server holds everyone's daily and photo games. Re-read them on load, on sign-in or out, on focus,
  // every minute and at midnight, so a game follows you between devices and tabs.
  useEffect(() => {
    setGamesLoaded(false);
    setServerGames({});
  }, [user]);
  useEffect(() => {
    api
      .games()
      .then((r) => setServerGames(r.games))
      .catch(() => {})
      .finally(() => setGamesLoaded(true));
  }, [user, syncTick, daily?.puzzle]);

  // Opened from the Arcadia game hub: link back to it, and make sure a finished daily game has been reported
  // (normally the server does it the moment the game ends; this covers a failed first attempt or a page opened later).
  const [arcadiaUrl, setArcadiaUrl] = useState<string | null>(null);
  const reportedRef = useRef(new Set<number>());
  useEffect(() => {
    if (!arcadiaToken()) return;
    api.arcadiaConfig().then((c) => setArcadiaUrl(c.url)).catch(() => {});
  }, []);
  useEffect(() => {
    const g = serverGames.daily;
    if (!arcadiaUrl || !arcadiaToken() || !g || g.status === "playing" || reportedRef.current.has(g.puzzle)) return;
    reportedRef.current.add(g.puzzle);
    api.arcadiaReport(g.puzzle).catch(() => reportedRef.current.delete(g.puzzle));
  }, [arcadiaUrl, serverGames]);

  // First sign-in: bring over the stats and streaks saved in this browser (the server clamps and marks them imported).
  useEffect(() => {
    if (!user || account.imported || !daily) return;
    account.setImported(true);
    api
      .importStats({
        daily: storage.stats("daily", daily.maxGuesses),
        photo: storage.stats("photo", daily.photoMaxGuesses),
        streakBest: storage.streak().best,
      })
      .then(() => setImportNote("Imported the streaks and stats saved on this device. They're marked as imported and kept out of any leaderboards."))
      .catch(() => {});
  }, [user, account.imported, daily]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (modal === "stats" && user) api.myStats().then(setServerStats).catch(() => {});
  }, [modal, user]);

  // The current mode, readable from async code that might finish after the player switches tabs.
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const updateRun = (r: StreakRun) => {
    storage.saveStreak(r);
    setRun(r);
  };

  /** Next round of an endless run, or a fresh run if the last one ended. */
  const nextStreakRound = useCallback(async () => {
    const prev = storage.streak();
    const base = prev.over ? { current: 0, best: prev.best, seen: [], over: false } : prev;
    const { token, maxGuesses, hintAfter } = await api.newStreakRound(streakExclude(base.seen, buildings.length));
    const g: GameState = { mode: "streak", token, maxGuesses, hintAfter, guesses: [], status: "playing" };
    const r = { ...base, game: g };
    storage.saveStreak(r);
    setRun(r);
    // The player may have switched to another tab while this loaded; the round is saved either way.
    if (modeRef.current === "streak") setGame(g);
  }, [buildings.length]);

  const play = (m: Mode) => {
    setMode(m);
    setScreen("play");
    setError(undefined);
    if (!storage.seenHelp()) setModal("help");
  };

  // Load (or start) the game for the selected mode.
  useEffect(() => {
    if (!daily || screen !== "play") return;
    if (mode !== "streak") {
      const fresh: GameState = {
        mode,
        puzzle: daily.puzzle,
        maxGuesses: mode === "photo" ? daily.photoMaxGuesses : daily.maxGuesses,
        hintAfter: mode === "photo" ? daily.photoHintAfter : daily.hintAfter,
        guesses: [],
        status: "playing",
      };
      if (!gamesLoaded) return;
      const sg = serverGames[mode];
      setGame(sg ? toGameState(sg) : { ...fresh, server: true, scored: !!user });
    } else {
      // Pick up where the run left off, including a finished round's result screen.
      const saved = storage.streak().game;
      if (saved) setGame(saved);
      else nextStreakRound().catch(() => setError("Couldn't start a round."));
    }
  }, [mode, daily, screen, nextStreakRound, user, gamesLoaded, serverGames]);

  // Refresh the free clues whenever the guess count changes (classic modes only).
  const made = game?.guesses.length ?? 0;
  useEffect(() => {
    if (!game || game.mode === "photo" || game.status !== "playing") return setClues([]);
    if (game.server) return setClues(game.clues ?? []); // the server counted the guesses and chose the clues
    let cancelled = false;
    api
      .clues({ mode: game.mode, puzzle: game.puzzle, token: game.token }, made)
      .then((c) => !cancelled && setClues(c))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [game?.mode, game?.puzzle, game?.token, game?.status, game?.server, game?.clues, made]); // eslint-disable-line react-hooks/exhaustive-deps

  const guessed = useMemo(() => new Set(game?.guesses.map((g) => g.buildingId)), [game]);

  /** Show the server's copy of a game. A guest's finished game also updates the streak kept in this browser. */
  const applyServer = (sg: ServerGame, before?: GameState) => {
    setServerGames((p) => ({ ...p, [sg.mode]: sg }));
    setGame(toGameState(sg));
    if (before?.status === "playing" && sg.status !== "playing") {
      if (sg.status === "won") celebrate();
      if (!user) storage.saveStats(sg.mode, applyResult(storage.stats(sg.mode, sg.maxGuesses), sg.puzzle, sg.status === "won", sg.guesses.length));
    }
  };

  const save = (g: GameState) => {
    setGame(g);
    if (!g.server) storage.saveStreak({ ...storage.streak(), game: g });
  };

  const onGuess = async (buildingId: string) => {
    if (!game || game.status !== "playing" || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      if (game.server && game.mode !== "streak") {
        applyServer(await api.playGuess(game.mode, game.puzzle!, buildingId), game);
        return;
      }
      // Endless rounds: the answer is hidden in a signed token, and nothing is scored.
      const ref = { mode: game.mode, puzzle: game.puzzle, token: game.token };
      const fb = await api.guess(ref, buildingId);
      const guesses = [...game.guesses, fb];
      let next: GameState = { ...game, guesses };
      if (fb.correct) next.status = "won";
      else if (guesses.length >= game.maxGuesses) next = { ...next, status: "lost", answer: await api.reveal(ref, guesses.length) };
      if (next.status === "won") next.answer = await api.reveal(ref, game.maxGuesses).catch(() => undefined);
      save(next);
      if (next.status === "won") celebrate();
      if (next.status !== "playing") {
        const answerId = next.status === "won" ? fb.buildingId : next.answer?.id;
        if (answerId) updateRun({ ...finishStreakRound(storage.streak(), answerId, next.status === "won"), game: next });
      }
    } catch (e) {
      if (e instanceof ApiError && e.body.game) applyServer(e.body.game); // e.g. another device got there first
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  const onHint = async () => {
    if (!game || busy || !game.server || game.mode === "streak") return;
    setBusy(true);
    try {
      applyServer(await api.playHint(game.mode, game.puzzle!));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't get a hint.");
    } finally {
      setBusy(false);
    }
  };

  const closeModal = () => {
    if (modal === "help") storage.markHelpSeen();
    setModal(null);
  };

  const left = game ? game.maxGuesses - game.guesses.length : 0;
  // Endless keeps its own best streak; the stats button shows the classic stats there.
  const statsMode: DailyMode = mode === "photo" ? "photo" : "daily";
  const statsGuesses = (statsMode === "photo" ? daily?.photoMaxGuesses : daily?.maxGuesses) ?? 7;

  const statusGame = (m: DailyMode) => (serverGames[m] ? toGameState(serverGames[m]!) : undefined);
  const accountButton = (cls: string) => (account.clientId ? <AccountButton user={user} onClick={() => setAccountOpen(true)} className={cls} /> : undefined);
  const headerBtn = "grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/10 ring-1 ring-white/30 transition hover:bg-white/20";
  const menuBtn = "grid h-10 w-10 place-items-center rounded-full bg-white text-purple-western shadow-sm ring-1 ring-purple-western/10 transition hover:bg-purple-mist dark:bg-white/10 dark:text-purple-100 dark:ring-white/10";
  const mine = user && serverStats ? serverStats[statsMode] : undefined;

  const modals = (
    <>
      {accountOpen && account.clientId && (
        <AccountModal
          clientId={account.clientId}
          user={user}
          note={importNote}
          onCredential={async (credential) => {
            await account.signIn(credential);
            setAccountOpen(false);
          }}
          onSignOut={async () => {
            await account.signOut();
            setImportNote(undefined);
            setServerStats(undefined);
            setAccountOpen(false);
          }}
          onInbox={account.isAdmin ? () => { setAccountOpen(false); setInboxOpen(true); } : undefined}
          onClose={() => setAccountOpen(false)}
        />
      )}
      {modal === "help" && <HelpModal maxGuesses={daily?.maxGuesses ?? 7} photoGuesses={daily?.photoMaxGuesses ?? 5} onClose={closeModal} />}
      {feedbackOpen && <FeedbackModal user={user} context={{ screen, mode: game?.mode ?? null, puzzle: game?.puzzle ?? null }} onClose={() => setFeedbackOpen(false)} />}
      {inboxOpen && <FeedbackInbox onClose={() => setInboxOpen(false)} />}
      {modal === "stats" && (
        <StatsModal title={statsMode === "photo" ? "Photo stats" : "Your stats"} stats={mine ?? storage.stats(statsMode, statsGuesses)}
          maxGuesses={statsGuesses}
          note={mine && mine.importedPlayed > 0 ? `Includes ${mine.importedPlayed} games imported from this device.` : undefined}
          onClose={closeModal}
        />
      )}
    </>
  );

  if (screen === "menu") {
    return (
      <>
        <Landing
          onFeedback={() => setFeedbackOpen(true)}
          daily={daily}
          dailyGame={statusGame("daily")}
          photoGame={statusGame("photo")}
          account={accountButton(menuBtn)}
          run={run}
          challenge={challenge}
          onDismissChallenge={() => setChallenge(null)}
          onPlay={play}
          onHelp={() => setModal("help")}
          onStats={() => setModal("stats")}
        />
        {modals}
      </>
    );
  }

  return (
    <div className="min-h-screen">
      {arcadiaUrl && arcadiaToken() && <ArcadiaBanner url={arcadiaUrl} />}
      <Header onHome={() => setScreen("menu")} onHelp={() => setModal("help")} onStats={() => setModal("stats")} account={accountButton(headerBtn)} />

      <main className="mx-auto max-w-2xl space-y-4 px-4 py-6">
        <div className="flex rounded-full bg-white p-1 shadow-sm ring-1 ring-purple-western/10 dark:bg-white/10 dark:ring-white/10" role="tablist">
          {(daily?.photoMode ? (["daily", "photo", "streak"] as const) : (["daily", "streak"] as const)).map((m) => (
            <button
              key={m}
              role="tab"
              aria-selected={mode === m}
              onClick={() => setMode(m)}
              className={`flex-1 rounded-full py-2.5 text-sm font-bold transition ${
                mode === m ? "bg-purple-western text-white shadow-md" : "text-purple-western hover:bg-purple-mist dark:text-purple-200 dark:hover:bg-white/10"
              }`}
            >
              {m === "daily" ? `Daily${daily ? ` #${daily.puzzle}` : ""}` : m === "photo" ? "📷 Photo" : "🔥 Endless"}
            </button>
          ))}
        </div>

        {user && game?.server && game.scored === false && (
          <p className="rounded-xl bg-purple-mist px-4 py-2 text-center text-xs font-semibold text-purple-western dark:bg-white/10 dark:text-purple-200">
            This game started before you signed in, so it won't count for a score.
          </p>
        )}

        {game?.server && daily && game.puzzle !== daily.puzzle && (
          <p className="rounded-xl bg-purple-mist px-4 py-2 text-center text-xs font-semibold text-purple-western dark:bg-white/10 dark:text-purple-200">
            Finishing yesterday's puzzle (#{game.puzzle}). It still counts for that day.
          </p>
        )}

        {game && (
          <>
            {game.mode === "photo" && game.puzzle && game.status === "playing" && (
              <PhotoCard puzzle={game.puzzle} level={game.guesses.length} levels={game.maxGuesses} />
            )}
            {game.mode === "streak" && game.status === "playing" && <StreakBanner run={run} />}
            {game.mode === "daily" && game.status === "playing" && game.guesses.length === 0 && (
              <MysteryCard mode={game.mode} puzzle={game.puzzle} />
            )}
            {game.status === "playing" ? (
              <>
                {game.mode !== "photo" && clues.length > 0 && <ClueBar game={game} clues={clues} busy={busy} onHint={onHint} />}
                <GuessInput buildings={buildings} guessed={guessed} disabled={busy} onGuess={onGuess} />
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <p className="text-xs font-semibold uppercase tracking-widest text-silver">
                    {left} {left === 1 ? "guess" : "guesses"} left
                  </p>
                  {game.mode === "photo" && <HintBadge game={game} busy={busy} onHint={onHint} />}
                </div>
              </>
            ) : (
              <EndCard
                game={game}
                run={game.mode === "streak" ? run : undefined}
                challenge={game.mode !== "streak" && challenge && challenge.mode === game.mode && challenge.puzzle === game.puzzle ? challenge : undefined}
                onNext={() => nextStreakRound().catch(() => setError("Couldn't start the next round."))}
              />
            )}

            {error && <p role="alert" className="rounded-lg bg-red-100 px-4 py-2 text-sm text-red-800">{error}</p>}

            <ol className="space-y-3">
              {game.guesses.map((g, i) => ({ g, i })).reverse().map(({ g, i }) => (
                <GuessRow key={g.buildingId} g={g} index={i} />
              ))}
            </ol>
          </>
        )}
        {!game && !error && <p className="animate-pulse py-10 text-center font-display text-lg font-bold text-purple-western/60">Loading today\u2019s building…</p>}
        {!game && error && <p role="alert" className="rounded-lg bg-red-100 px-4 py-2 text-sm text-red-800">{error}</p>}
      </main>

      <footer className="pb-8 text-center text-xs text-silver">Fan-made · not affiliated with Western University · <button onClick={() => setFeedbackOpen(true)} className="underline">Send feedback</button></footer>

      {modals}
    </div>
  );
}

/** Locked until hintAfter misses, then a button, then the letter itself. */
function HintBadge({ game, busy, onHint }: { game: GameState; busy: boolean; onHint: () => void }) {
  const base = "rounded-full px-3 py-1 text-xs font-bold";
  if (game.hint)
    return <span className={`${base} bg-close text-purple-deep`}>Hint: starts with “{game.hint}”</span>;
  const needed = (game.hintAfter ?? 5) - game.guesses.length; // photo mode always has a hint
  if (needed > 0)
    return (
      <span className={`${base} bg-purple-mist text-purple-western/70 dark:bg-white/10 dark:text-purple-200/70`}>
        🔒 Hint in {needed} {needed === 1 ? "guess" : "guesses"}
      </span>
    );
  return (
    <button onClick={onHint} disabled={busy} className={`${base} bg-purple-western text-white hover:bg-purple-deep disabled:opacity-60`}>
      💡 Show first letter
    </button>
  );
}

/** Shown above the clues during an endless run. */
function StreakBanner({ run }: { run: StreakRun }) {
  return (
    <div className="flex items-center justify-between rounded-2xl bg-gradient-to-r from-purple-deep to-purple-western px-5 py-3 text-white shadow-md">
      <div>
        <p className="text-[11px] font-bold uppercase tracking-widest text-purple-200">Endless · building {run.current + 1}</p>
        <p className="font-display text-2xl font-extrabold">🔥 {run.current} in a row</p>
      </div>
      <div className="text-right">
        <p className="text-[11px] font-bold uppercase tracking-widest text-purple-200">Best</p>
        <p className="font-display text-2xl font-extrabold">{run.best}</p>
      </div>
    </div>
  );
}
