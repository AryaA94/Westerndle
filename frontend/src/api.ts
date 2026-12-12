import type { Answer, BuildingName, Clue, DailyMeta, DailyMode, Feedback, GlobalStats, Mode, ServerGame, ServerStats, User, Yesterday } from "./types";

/** An error from the server that keeps its status and body (a 409 carries the game as the server has it). */
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly body: { game?: ServerGame | null }) {
    super(message);
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}));
    throw new ApiError(detail.detail ?? `Request failed (${res.status})`, res.status, detail);
  }
  return res.json() as Promise<T>;
}

const post = <T>(path: string, body?: unknown) =>
  call<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });

export interface GameRef {
  mode: Mode;
  puzzle?: number;
  token?: string;
}

export const api = {
  buildings: () => call<BuildingName[]>("/buildings"),
  daily: () => call<DailyMeta>("/daily"),
  newStreakRound: (exclude: string[]) =>
    post<{ token: string; maxGuesses: number; hintAfter: number | null }>("/practice", { mode: "streak", exclude }),
  yesterday: () => call<Yesterday | null>("/yesterday"),
  guess: (ref: GameRef, buildingId: string) => post<Feedback>("/guess", { ...ref, buildingId }),
  clues: (ref: GameRef, guesses: number) => post<Clue[]>("/clues", { ...ref, guesses }),
  hint: (ref: GameRef, guesses: number) => post<{ firstLetter: string }>("/hint", { ...ref, guesses }),
  reveal: (ref: GameRef, guesses: number) => post<Answer>("/reveal", { ...ref, guesses }),
  recordResult: (mode: DailyMode, puzzle: number, won: boolean, guesses: number) =>
    post<{ ok: boolean }>("/results", { mode, puzzle, won, guesses }),
  stats: (puzzle: number, mode: DailyMode = "daily") => call<GlobalStats>(`/stats/${puzzle}?mode=${mode}`),
  /** Photo-mode picture for a zoom level (0 = tightest). Plain URL so the browser can cache it. */
  // ?of= changes when the number of zoom levels does, so browsers don't reuse an old cached crop.
  photoUrl: (puzzle: number, level: number, levels: number) => `/api/photo/${puzzle}/${level}?of=${levels}`,
  // Accounts. Cookies are sent automatically: the API is on the same site as the page.
  authConfig: () => call<{ googleClientId: string | null }>("/auth/config"),
  me: () => call<{ user: User | null; imported: boolean }>("/me"),
  signIn: (credential: string) => post<{ user: User; imported: boolean }>("/auth/google", { credential }),
  signOut: () => post<{ ok: boolean }>("/auth/logout"),
  myGames: () => call<{ puzzle: number; games: Partial<Record<DailyMode, ServerGame>> }>("/me/games"),
  myGuess: (mode: DailyMode, puzzle: number, buildingId: string) => post<ServerGame>(`/me/games/${mode}/guess`, { puzzle, buildingId }),
  myHint: (mode: DailyMode, puzzle: number) => post<ServerGame>(`/me/games/${mode}/hint`, { puzzle }),
  adopt: (mode: DailyMode, puzzle: number, buildingIds: string[]) => post<ServerGame>(`/me/games/${mode}/adopt`, { puzzle, buildingIds }),
  myStats: () => call<{ daily: ServerStats; photo: ServerStats; endlessBest: number; imported: boolean }>("/me/stats"),
  importStats: (payload: unknown) => post<{ ok: boolean }>("/me/import", payload),
};
