import { arcadiaToken } from "./arcadia";
import type { Answer, BuildingName, Clue, DailyMeta, DailyMode, Feedback, GlobalStats, Mode, ServerGame, ServerStats, User, Yesterday, AdminFeedback } from "./types";

/** An error from the server that keeps its status and body (a 409 carries the game as the server has it). */
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly body: { game?: ServerGame | null }) {
    super(message);
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const arcadia = arcadiaToken();
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(arcadia ? { "X-Arcadia-Token": arcadia } : {}), ...init?.headers },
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
  stats: (puzzle: number, mode: DailyMode = "daily") => call<GlobalStats>(`/stats/${puzzle}?mode=${mode}`),
  /** Photo-mode picture for a zoom level (0 = tightest). Plain URL so the browser can cache it. */
  // ?of= changes when the number of zoom levels does, so browsers don't reuse an old cached crop.
  photoUrl: (puzzle: number, level: number, levels: number) => `/api/photo/${puzzle}/${level}?of=${levels}`,
  // Accounts. Cookies are sent automatically: the API is on the same site as the page.
  authConfig: () => call<{ googleClientId: string | null }>("/auth/config"),
  me: () => call<{ user: User | null; imported: boolean; isAdmin?: boolean }>("/me"),
  signIn: (credential: string) => post<{ user: User; imported: boolean; isAdmin?: boolean }>("/auth/google", { credential }),
  signOut: () => post<{ ok: boolean }>("/auth/logout"),
  // Daily and photo games are held by the server for everyone (a guest cookie identifies guests).
  games: () => call<{ puzzle: number; games: Partial<Record<DailyMode, ServerGame>> }>("/games"),
  playGuess: (mode: DailyMode, puzzle: number, buildingId: string) => post<ServerGame>(`/games/${mode}/guess`, { puzzle, buildingId }),
  playHint: (mode: DailyMode, puzzle: number) => post<ServerGame>(`/games/${mode}/hint`, { puzzle }),
  myStats: () => call<{ daily: ServerStats; photo: ServerStats; endlessBest: number; imported: boolean }>("/me/stats"),
  sendFeedback: (body: { category: string; message: string; contact: string | null; replyToAccount: boolean; context: Record<string, string | number | null>; website: string }) =>
    post<{ ok: boolean }>("/feedback", { category: body.category, message: body.message, contact: body.contact, reply_to_account: body.replyToAccount, context: body.context, website: body.website }),
  adminFeedback: () => call<AdminFeedback[]>("/admin/feedback"),
  // The Arcadia game hub: where to link back to (null when this server isn't connected), and a resend of a finished game.
  arcadiaConfig: () => call<{ url: string | null }>("/arcadia/config"),
  arcadiaReport: (puzzle: number) => post<{ queued: boolean }>("/arcadia/report", { puzzle }),
  importStats: (payload: unknown) => post<{ ok: boolean }>("/me/import", payload),
};
