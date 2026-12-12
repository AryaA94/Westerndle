/** "unknown": we have no verified data for this building, so the tile says nothing. */
export type Match = "correct" | "close" | "wrong" | "unknown";
export type Hint = "higher" | "lower" | null;
/** "daily" is the classic daily puzzle, "photo" the daily photo puzzle, "streak" endless mode. */
export type Mode = "daily" | "photo" | "streak";
export type DailyMode = Exclude<Mode, "streak">;

/** An endless run: buildings back to back until one is missed. */
export interface StreakRun {
  current: number;
  best: number;
  /** Buildings already used this run, so they don't repeat. */
  seen: string[];
  over: boolean;
  game?: GameState;
}

/** Yesterday's classic answer, shown on the menu. */
export interface Yesterday {
  puzzle: number;
  id: string;
  name: string;
  photo: string | null;
}

export interface BuildingName {
  id: string;
  name: string;
  aliases: string[];
}

export interface Feedback {
  buildingId: string;
  name: string;
  correct: boolean;
  zone: { value: string; match: Match };
  category: { value: string; match: Match };
  yearBuilt: { value: number | null; match: Match; hint: Hint };
  /** Gross floor area in square feet, from Western's Facilities Management list. */
  size: { value: number | null; match: Match; hint: Hint };
  distanceM: number;
  direction: string | null;
  proximity: number;
  photo: string | null;
  lat: number;
  lon: number;
}

/** A fact about a building with the document it came from. */
export interface Fact {
  text: string;
  source: { title: string; url: string };
}

/** A story students tell. Not verified, and always shown that way. */
export interface Lore {
  text: string;
  heard: string;
  url: string | null;
}

export interface Answer {
  id: string;
  name: string;
  lat: number;
  lon: number;
  photo: string | null;
  photoCredit: string | null;
  photoSource: string | null;
  /** Games saved before facts existed won't have these. */
  facts?: Fact[];
  lore?: Lore[];
}

/** A free clue about the answer; value is null until enough guesses are made. */
export interface Clue {
  key: string;
  label: string;
  after: number;
  value: string | null;
}

export interface DailyMeta {
  puzzle: number;
  date: string;
  maxGuesses: number;
  hintAfter: number;
  /** Whether the server has building photos, so photo mode can be offered. */
  photoMode: boolean;
  /** Photo mode's own limits: fewer guesses, since the picture is a big clue. */
  photoMaxGuesses: number;
  photoHintAfter: number;
}

export interface GlobalStats {
  puzzle: number;
  plays: number;
  wins: number;
  distribution: number[];
}

/** A game in progress or finished, as saved in localStorage. */
export interface GameState {
  mode: Mode;
  puzzle?: number;
  token?: string;
  maxGuesses: number;
  /** Guesses before the first-letter hint unlocks; null when the mode has none (endless). */
  hintAfter: number | null;
  /** First letter of the answer, once the player has asked for it. */
  hint?: string;
  guesses: Feedback[];
  answer?: Answer;
  status: "playing" | "won" | "lost";
  /** Set for a signed-in player's game: the server keeps the guesses and counts them. */
  server?: boolean;
  /** False when a guest game was carried into an account, so it won't count for a score. */
  scored?: boolean;
  /** Free clues, computed by the server for server-held games. */
  clues?: Clue[];
}

export interface AdminFeedback {
  id: number;
  category: string;
  message: string;
  contact: string | null;
  context: Record<string, string | number | null> | null;
  from: string | null;
  createdAt: string;
  userAgent: string | null;
}

export interface User {
  name: string | null;
  email: string;
  picture: string | null;
}

/** A signed-in player's daily or photo game, as the server holds it. */
export interface ServerGame {
  mode: DailyMode;
  puzzle: number;
  status: "playing" | "won" | "lost";
  scored: boolean;
  maxGuesses: number;
  hintAfter: number | null;
  guesses: Feedback[];
  hint: string | null;
  clues?: Clue[];
  answer?: Answer;
}

export interface ServerStats {
  played: number;
  wins: number;
  streak: number;
  maxStreak: number;
  distribution: number[];
  importedPlayed: number;
}
