"use client";
import { useState } from "react";

type Msg = { role: "user" | "assistant"; content: string };

export default function AgentPanel({ accounts }: { accounts: { id: string; name: string }[] }) {
  const [accountId, setAccountId] = useState("");
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);

  async function send() {
    if (!input.trim() || busy) return;
    const next: Msg[] = [...messages, { role: "user", content: input }];
    setMessages([...next, { role: "assistant", content: "" }]);
    setInput("");
    setBusy(true);
    try {
      const res = await fetch("/api/chat", { method: "POST", body: JSON.stringify({ messages: next, accountId }) });
      const reader = res.body!.getReader();
      const dec = new TextDecoder();
      let text = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        text += dec.decode(value, { stream: true });
        setMessages([...next, { role: "assistant", content: text }]);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className="w-96 shrink-0 border-l border-neutral-800 bg-neutral-950 flex flex-col">
      <div className="border-b border-neutral-800 p-3 text-sm font-medium">Agent</div>
      <div className="flex-1 overflow-y-auto p-3 space-y-3 text-sm">
        {messages.length === 0 && (
          <p className="text-neutral-500">Ask about an account, why a product was picked, or what is waiting on you. To analyze a new company, use Accounts.</p>
        )}
        {messages.map((m, i) => (
          <div key={i} className={m.role === "user" ? "rounded-lg bg-neutral-800 p-2" : "whitespace-pre-wrap text-neutral-200"}>
            {m.content || (busy ? "…" : "")}
          </div>
        ))}
      </div>
      <div className="border-t border-neutral-800 p-3 space-y-2">
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
          placeholder="Ask a question"
          className="w-full resize-none rounded-md border border-neutral-700 bg-neutral-900 p-2 text-sm"
          rows={3}
        />
        <select value={accountId} onChange={(e) => setAccountId(e.target.value)} className="w-full rounded-md border border-neutral-700 bg-neutral-900 p-1.5 text-sm">
          <option value="">All accounts</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </div>
    </aside>
  );
}
