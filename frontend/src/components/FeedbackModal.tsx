import { useEffect, useState } from "react";
import { api } from "../api";
import type { AdminFeedback, User } from "../types";
import { Modal } from "./Modal";

const CATEGORIES = [
  { id: "bug", label: "Bug" },
  { id: "data", label: "Wrong building info" },
  { id: "idea", label: "Idea" },
  { id: "other", label: "Other" },
] as const;

type Category = (typeof CATEGORIES)[number]["id"];
const MAX = 2000;

export function FeedbackModal({ user, context, onClose }: { user: User | null; context: Record<string, string | number | null>; onClose: () => void }) {
  const [category, setCategory] = useState<Category>("idea");
  const [message, setMessage] = useState("");
  const [contact, setContact] = useState("");
  const [replyToAccount, setReplyToAccount] = useState(false);
  const [website, setWebsite] = useState(""); // honeypot: real people never see or fill this
  const [state, setState] = useState<"edit" | "sending" | "sent">("edit");
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (message.trim().length < 3) return setError("Please write a few words.");
    setState("sending");
    setError("");
    try {
      await api.sendFeedback({ category, message: message.trim(), contact: replyToAccount ? null : contact.trim() || null, replyToAccount: !!user && replyToAccount, context, website });
      setState("sent");
    } catch (err) {
      setState("edit");
      setError(err instanceof Error ? err.message : "Couldn't send. Please try again.");
    }
  };

  const field = "w-full rounded-xl border border-purple-western/20 bg-white p-2.5 text-sm dark:border-white/20 dark:bg-white/5";

  return (
    <Modal title="Send feedback" onClose={onClose}>
      {state === "sent" ? (
        <div className="space-y-4 text-sm">
          <p className="font-semibold">Thanks, that reached the developer.</p>
          <button onClick={onClose} className="rounded-full bg-purple-western px-5 py-2 font-bold text-white">Close</button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-3 text-sm">
          <div role="radiogroup" aria-label="Type of feedback" className="flex flex-wrap gap-2">
            {CATEGORIES.map((c) => (
              <button type="button" role="radio" aria-checked={category === c.id} key={c.id} onClick={() => setCategory(c.id)}
                className={`rounded-full px-3 py-1.5 font-semibold ring-1 ring-purple-western/30 ${category === c.id ? "bg-purple-western text-white" : "text-purple-western dark:text-purple-200"}`}>
                {c.label}
              </button>
            ))}
          </div>
          <label className="block">
            <span className="sr-only">Your message</span>
            <textarea value={message} onChange={(e) => setMessage(e.target.value.slice(0, MAX))} rows={5} className={field}
              placeholder={category === "data" ? "Which building, and what's wrong (year, size, photo…)?" : "What's on your mind?"} />
            <span className="block text-right text-xs text-silver">{message.length}/{MAX}</span>
          </label>
          {user ? (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={replyToAccount} onChange={(e) => setReplyToAccount(e.target.checked)} />
              You may reply to my account email
            </label>
          ) : null}
          {!replyToAccount && (
            <label className="block">
              <span className="text-xs text-silver">Contact (optional, only if you want a reply)</span>
              <input value={contact} onChange={(e) => setContact(e.target.value)} maxLength={255} className={field} />
            </label>
          )}
          <input tabIndex={-1} autoComplete="off" aria-hidden="true" name="website" value={website} onChange={(e) => setWebsite(e.target.value)}
            className="absolute -left-[9999px] h-0 w-0 opacity-0" />
          {error && <p role="alert" className="rounded-lg bg-red-100 px-3 py-2 text-red-800">{error}</p>}
          <button disabled={state === "sending"} className="rounded-full bg-purple-western px-5 py-2 font-bold text-white disabled:opacity-60">
            {state === "sending" ? "Sending…" : "Send"}
          </button>
        </form>
      )}
    </Modal>
  );
}

/** Admin-only list of what players sent. The server checks ADMIN_EMAILS; this is just the view. */
export function FeedbackInbox({ onClose }: { onClose: () => void }) {
  const [items, setItems] = useState<AdminFeedback[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api.adminFeedback().then(setItems).catch((e) => setError(e instanceof Error ? e.message : "Couldn't load."));
  }, []);
  return (
    <Modal title="Feedback inbox" onClose={onClose}>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {!items && !error && <p className="text-sm text-silver">Loading…</p>}
      {items?.length === 0 && <p className="text-sm text-silver">Nothing yet.</p>}
      <ul className="space-y-3 text-sm">
        {items?.map((f) => (
          <li key={f.id} className="rounded-xl bg-purple-mist p-3 dark:bg-white/10">
            <p className="text-xs font-bold uppercase text-purple-western dark:text-purple-200">{f.category} · {new Date(f.createdAt).toLocaleString()}</p>
            <p className="mt-1 whitespace-pre-wrap break-words">{f.message}</p>
            <p className="mt-1 break-words text-xs text-silver">{[f.from && `from ${f.from}`, f.contact && `contact ${f.contact}`, f.context && Object.keys(f.context).length ? JSON.stringify(f.context) : null].filter(Boolean).join(" · ")}</p>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
