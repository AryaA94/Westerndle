import type { BuildingName, DailyMode, Feedback, GameState, Match, StreakRun } from "./types";

const EMOJI: Record<Match, string> = { correct: "🟪", close: "🟨", wrong: "⬜", unknown: "⬛" };

export const ARROWS: Record<string, string> = {
  N: "⬆️", NE: "↗️", E: "➡️", SE: "↘️", S: "⬇️", SW: "↙️", W: "⬅️", NW: "↖️",
};

export const DIRECTION_DEGREES: Record<string, number> = {
  N: 0, NE: 45, E: 90, SE: 135, S: 180, SW: 225, W: 270, NW: 315,
};

/** Spoiler-free text for sharing a result, Wordle-style. */
export function shareText(opts: {
  puzzle?: number;
  photo?: boolean;
  guesses: Feedback[];
  won: boolean;
  maxGuesses: number;
  url: string;
}): string {
  const { puzzle, guesses, won, maxGuesses, url, photo } = opts;
  const title = `Westerndle ${photo ? "📷 " : ""}#${puzzle}`;
  const score = won ? `${guesses.length}/${maxGuesses}` : `X/${maxGuesses}`;
  const rows = guesses.map((g) => {
    const tiles = [g.zone.match, g.category.match, g.yearBuilt.match, g.size.match].map((m) => EMOJI[m]).join("");
    const where = g.correct ? "🎓" : `${ARROWS[g.direction ?? "N"]} ${formatDistance(g.distanceM)}`;
    return `${tiles} ${where}`;
  });
  return [`${title} ${score}`, ...rows, url].join("\n");
}

/**
 * Games saved before the Floors tile became Size have no `size` on their guesses. Treat that
 * tile as unknown rather than crashing; everything else about the saved game stays as it was.
 */
export function upgradeGame<T extends GameState | undefined>(game: T): T {
  if (!game) return game;
  return { ...game, guesses: game.guesses.map((g) => (g.size ? g : { ...g, size: { value: null, match: "unknown" as const, hint: null } })) };
}

/** A friend's result on a daily puzzle, carried in a link. score is null if they missed it. */
export interface Challenge {
  mode: DailyMode;
  puzzle: number;
  score: number | null;
}

/** e.g. https://site/?c=d102.4 (daily #102 solved in 4) or ?c=p102.x (photo #102 missed). */
export function challengeUrl(origin: string, mode: DailyMode, puzzle: number, score: number | null): string {
  return `${origin}/?c=${mode === "photo" ? "p" : "d"}${puzzle}.${score ?? "x"}`;
}

export function parseChallenge(search: string): Challenge | null {
  const m = /^([dp])(\d{1,5})\.(\d{1,2}|x)$/.exec(new URLSearchParams(search).get("c") ?? "");
  if (!m) return null;
  const score = m[3] === "x" ? null : Number(m[3]);
  if (score !== null && (score < 1 || score > 9)) return null;
  return { mode: m[1] === "p" ? "photo" : "daily", puzzle: Number(m[2]), score };
}

export type ChallengeResult = "win" | "tie" | "lose" | "both-missed";

/** Compare your guess count with a friend's. A miss is null and always loses to a solve. */
export function compareChallenge(mine: number | null, theirs: number | null): ChallengeResult {
  if (mine === null && theirs === null) return "both-missed";
  if (mine === null) return "lose";
  if (theirs === null || mine < theirs) return "win";
  return mine === theirs ? "tie" : "lose";
}

export const CHALLENGE_TEXT: Record<ChallengeResult, string> = {
  win: "You beat your friend! 🎉",
  tie: "A tie! You matched your friend's score.",
  lose: "Your friend wins this one. Rematch tomorrow?",
  "both-missed": "Neither of you got it this time.",
};

/** Share text for an endless run. */
export function streakShareText(streak: number, best: number, url: string): string {
  const flames = "🔥".repeat(Math.min(streak, 10)) || "🧊";
  return [`Westerndle Endless: ${streak} in a row`, flames, `Best: ${best}`, url].join("\n");
}

/**
 * Which buildings the next endless round should avoid: the most recent ones, one short of
 * the whole list. Keeps the request small on long runs and means that once every building
 * has been used, the one just played still can't come straight back.
 */
export function streakExclude(seen: string[], total: number): string[] {
  const keep = Math.max(total - 1, 0);
  return keep === 0 ? [] : seen.slice(-keep);
}

/** Record a finished round in an endless run. */
export function finishStreakRound(run: StreakRun, answerId: string, won: boolean): StreakRun {
  const current = won ? run.current + 1 : run.current;
  // Only the recent past matters for avoiding repeats, so don't let the list grow forever.
  const seen = [...run.seen, answerId].slice(-200);
  return { ...run, current, best: Math.max(run.best, current), seen, over: !won };
}

/** Gross floor area for a tile: 76,226 -> "76k ft²". */
export function formatSize(sqft: number): string {
  return sqft >= 10_000 ? `${Math.round(sqft / 1000)}k ft²` : `${sqft.toLocaleString("en-CA")} ft²`;
}

export function formatDistance(m: number): string {
  return m < 1000 ? `${m} m` : `${(m / 1000).toFixed(1)} km`;
}

/** Autocomplete: match on name or alias, prefix matches first, already-guessed ids removed. */
export function searchBuildings(all: BuildingName[], query: string, exclude: Set<string>, limit = 8): BuildingName[] {
  const q = normalize(query);
  if (!q) return [];
  const scored: [number, BuildingName][] = [];
  for (const b of all) {
    if (exclude.has(b.id)) continue;
    const names = [b.name, ...b.aliases].map(normalize);
    let best = Infinity;
    for (const n of names) {
      if (n === q) best = Math.min(best, 0);
      else if (n.startsWith(q)) best = Math.min(best, 1);
      else if (n.split(" ").some((w) => w.startsWith(q))) best = Math.min(best, 2);
      else if (n.includes(q)) best = Math.min(best, 3);
    }
    if (best < Infinity) scored.push([best, b]);
  }
  scored.sort((a, b) => a[0] - b[0] || a[1].name.localeCompare(b[1].name));
  return scored.slice(0, limit).map(([, b]) => b);
}

function normalize(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]/g, "").trim();
}

export interface LocalStats {
  played: number;
  wins: number;
  streak: number;
  maxStreak: number;
  lastPuzzle?: number;
  distribution: number[];
}

export function emptyStats(maxGuesses: number): LocalStats {
  return { played: 0, wins: 0, streak: 0, maxStreak: 0, distribution: Array(maxGuesses).fill(0) };
}

/** Fold one finished daily puzzle into the player's stats. A missed day breaks the streak. */
export function applyResult(stats: LocalStats, puzzle: number, won: boolean, guesses: number): LocalStats {
  if (stats.lastPuzzle !== undefined && puzzle <= stats.lastPuzzle) return stats;
  const consecutive = stats.lastPuzzle === puzzle - 1;
  const streak = won ? (consecutive ? stats.streak + 1 : 1) : 0;
  const distribution = [...stats.distribution];
  if (won) distribution[guesses - 1] = (distribution[guesses - 1] ?? 0) + 1;
  return {
    played: stats.played + 1,
    wins: stats.wins + (won ? 1 : 0),
    streak,
    maxStreak: Math.max(stats.maxStreak, streak),
    lastPuzzle: puzzle,
    distribution,
  };
}
