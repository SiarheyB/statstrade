"use client";

import { useI18n } from "@/lib/i18n/provider";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Send, CheckCircle2, RotateCcw } from "lucide-react";

type Msg = { id: string; authorRole: string; message: string; createdAt: string };
type Ticket = { id: string; subject: string; status: string; createdAt: string };
type UserInfo = { email: string | null; name: string | null };

// Тред одного тикета + кнопка закрыть/переоткрыть.
export default function AdminSupportThread({ ticketId }: { ticketId: string }) {
  const en = useI18n().locale === "en";
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [user, setUser] = useState<UserInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const load = useCallback((signal?: AbortSignal) => {
    return fetch(`/api/admin/support/${ticketId}`, { signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        const d = await res.json();
        if (signal?.aborted) return;
        setTicket(d.ticket ?? null);
        setMessages(d.messages ?? []);
        setUser(d.user ?? null);
        setError(null);
      })
      .catch(() => {
        if (!signal?.aborted) setError(en ? "Could not load ticket." : "Не удалось загрузить обращение.");
      })
      .finally(() => {
        if (!signal?.aborted) setLoading(false);
      });
  }, [ticketId, en]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages]);

  async function send() {
    const message = text.trim();
    if (!message) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/support/${ticketId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message }),
      });
      if (res.ok) {
        setText("");
        await load();
      } else {
        const d = await res.json().catch(() => ({}));
        setError(en ? "Could not send your reply." : d.error ?? "Ошибка отправки");
      }
    } catch {
      setError(en ? "Could not send your reply." : "Ошибка отправки");
    } finally {
      setSending(false);
    }
  }

  async function setStatus(status: "open" | "closed") {
    setError(null);
    try {
      const res = await fetch(`/api/admin/support/${ticketId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) throw new Error(String(res.status));
      const d = await res.json();
      setTicket(d.ticket ?? null);
    } catch {
      setError(en ? "Could not update ticket status." : "Не удалось изменить статус обращения.");
    }
  }

  const fmt = (iso: string) => new Date(iso).toLocaleString(en ? "en-US" : "ru-RU");
  const isOpen = ticket?.status === "open";

  return (
    <div>
      <Link href="/admin/support" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg mb-4">
        <ArrowLeft size={16} /> {en ? "All tickets" : "Все обращения"}
      </Link>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold truncate">{ticket?.subject ?? "…"}</h1>
          <p className="text-sm text-muted">
            {user?.email ?? ""}
            {user?.name ? ` · ${user.name}` : ""}
            {ticket && (
              <span className={`ml-2 text-[11px] font-semibold px-1.5 py-0.5 rounded align-middle ${
                isOpen ? "bg-accent-soft text-accent" : "bg-surface-2 text-faint"
              }`}>
                {isOpen ? (en ? "Open" : "Открыт") : (en ? "Closed" : "Закрыт")}
              </span>
            )}
          </p>
        </div>
        {ticket && (
          <button
            onClick={() => setStatus(isOpen ? "closed" : "open")}
            className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm transition ${
              isOpen
                ? "bg-surface-2 text-muted hover:text-profit"
                : "bg-surface-2 text-muted hover:text-accent"
            }`}
          >
            {isOpen ? (
              <>
                <CheckCircle2 size={15} /> {en ? "Close ticket" : "Закрыть тикет"}
              </>
            ) : (
              <>
                <RotateCcw size={15} /> {en ? "Reopen" : "Открыть заново"}
              </>
            )}
          </button>
        )}
      </div>

      <div className="card mt-4 flex flex-col" style={{ height: "60vh" }}>
        <div ref={listRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-2">
          {loading ? (
            <div className="text-sm text-faint">{en ? "Loading…" : "Загрузка…"}</div>
          ) : messages.length === 0 ? (
            <div className="text-sm text-faint">{en ? "No messages yet." : "Сообщений пока нет."}</div>
          ) : (
            messages.map((m) => {
              const mine = m.authorRole === "admin";
              return (
                <div key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                  <div
                    className={`max-w-[80%] rounded-xl px-3 py-2 text-sm whitespace-pre-wrap break-words ${
                      mine ? "bg-accent text-white" : "bg-surface-2 text-fg"
                    }`}
                  >
                    {m.message}
                    <div className={`text-[10px] mt-1 ${mine ? "text-white/70" : "text-faint"}`}>{fmt(m.createdAt)}</div>
                  </div>
                </div>
              );
            })
          )}
        </div>
        <div className="p-3 border-t border-border shrink-0">
          {error && <div className="mb-2 text-sm text-loss">{error}</div>}
          <div className="flex items-end gap-2">
            <textarea
              rows={2}
              maxLength={4000}
              className="input-base flex-1 resize-none"
              placeholder={en ? "Your reply…" : "Ваш ответ…"}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
            />
            <button
              onClick={send}
              disabled={sending || text.trim().length === 0}
              className="p-2.5 rounded-lg bg-accent text-white hover:bg-accent/90 transition disabled:opacity-50 shrink-0"
              title={en ? "Send" : "Отправить"}
            >
              <Send size={16} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
