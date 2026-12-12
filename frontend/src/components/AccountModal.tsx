import { useEffect, useRef, useState } from "react";
import type { User } from "../types";
import { Modal } from "./Modal";

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (o: { client_id: string; callback: (r: { credential: string }) => void }) => void;
          renderButton: (el: HTMLElement, o: Record<string, unknown>) => void;
        };
      };
    };
  }
}

function loadGoogle(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("Google sign-in didn't load"));
    document.head.appendChild(s);
  });
}

/** The round button in the top bars: the player's picture or initial, or a person icon when signed out. */
export function AccountButton({ user, onClick, className }: { user: User | null; onClick: () => void; className: string }) {
  return (
    <button onClick={onClick} aria-label={user ? "Account" : "Sign in"} className={`${className} overflow-hidden`}>
      {user?.picture ? (
        <img src={user.picture} alt="" referrerPolicy="no-referrer" className="h-full w-full rounded-full object-cover" />
      ) : user ? (
        <span className="font-bold">{(user.name ?? user.email)[0].toUpperCase()}</span>
      ) : (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" />
        </svg>
      )}
    </button>
  );
}

export function AccountModal(props: {
  clientId: string;
  user: User | null;
  note?: string;
  onCredential: (credential: string) => Promise<void>;
  onSignOut: () => void;
  onInbox?: () => void;
  onClose: () => void;
}) {
  const { clientId, user, note, onCredential, onSignOut, onInbox, onClose } = props;
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef(onCredential);
  latest.current = onCredential;
  const [error, setError] = useState("");

  useEffect(() => {
    if (user) return;
    let gone = false;
    loadGoogle()
      .then(() => {
        if (gone || !box.current) return;
        window.google!.accounts.id.initialize({
          client_id: clientId,
          callback: (r) => latest.current(r.credential).catch(() => setError("Sign-in didn't work. Please try again.")),
        });
        window.google!.accounts.id.renderButton(box.current, { theme: "outline", size: "large", shape: "pill", text: "signin_with" });
      })
      .catch(() => setError("Couldn't load Google sign-in. Check your connection and try again."));
    return () => {
      gone = true;
    };
  }, [user, clientId]);

  return (
    <Modal title={user ? "Your account" : "Sign in"} onClose={onClose}>
      {user ? (
        <div className="space-y-4 text-sm">
          <div className="flex items-center gap-3">
            {user.picture && <img src={user.picture} alt="" referrerPolicy="no-referrer" className="h-12 w-12 rounded-full" />}
            <div className="min-w-0">
              <p className="font-display truncate text-lg font-extrabold">{user.name ?? user.email}</p>
              <p className="truncate text-silver">{user.email}</p>
            </div>
          </div>
          <p>Your daily and photo results are saved to your account, and a game in progress follows you to other devices.</p>
          {note && <p className="rounded-xl bg-purple-mist p-3 font-semibold text-purple-western dark:bg-white/10 dark:text-purple-200">{note}</p>}
          {onInbox && (
            <button onClick={onInbox} className="mr-2 rounded-full bg-purple-western px-5 py-2 font-bold text-white">Feedback inbox</button>
          )}
          <button onClick={onSignOut} className="rounded-full border-2 border-purple-western px-5 py-2 font-bold text-purple-western hover:bg-purple-mist dark:border-purple-300 dark:text-purple-200 dark:hover:bg-white/10">
            Sign out
          </button>
        </div>
      ) : (
        <div className="space-y-4 text-sm">
          <p>Sign in with Google to keep your streaks and stats across devices, continue a game on another device, and have your daily scores count.</p>
          <p className="text-xs text-silver">You can still play without an account. If you've already started today's puzzle as a guest, you can carry on after signing in, but that game won't count for a score.</p>
          <div ref={box} className="flex min-h-11 justify-center" />
          {error && <p role="alert" className="rounded-lg bg-red-100 px-3 py-2 text-red-800">{error}</p>}
        </div>
      )}
    </Modal>
  );
}
