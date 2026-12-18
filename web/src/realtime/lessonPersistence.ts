type LessonSocket = Pick<WebSocket, "readyState" | "send" | "addEventListener" | "removeEventListener">;

/** Prefer the voice socket ACK; HTTP makes saving retryable after disconnection. */
export async function saveLesson(
  sessionId: string,
  socket: LessonSocket | null,
  options: { timeoutMs?: number; fetch?: typeof fetch } = {}
): Promise<void> {
  if (socket?.readyState === 1) {
    const acknowledged = await new Promise<boolean>(resolve => {
      let timer: ReturnType<typeof setTimeout>;
      const done = (saved: boolean) => {
        clearTimeout(timer);
        socket.removeEventListener("message", onMessage);
        socket.removeEventListener("close", onClose);
        resolve(saved);
      };
      const onClose = () => done(false);
      const onMessage = ((event: MessageEvent) => {
        try {
          const data = JSON.parse(String(event.data));
          if (data.type === "littletalk.saved" && data.sessionId === sessionId && data.report) done(true);
          if (data.type === "littletalk.save_failed") done(false);
        } catch { /* Ignore unrelated voice frames. */ }
      }) as EventListener;
      socket.addEventListener("message", onMessage);
      socket.addEventListener("close", onClose);
      timer = setTimeout(() => done(false), options.timeoutMs ?? 2500);
      try { socket.send(JSON.stringify({ type: "littletalk.finish" })); }
      catch { done(false); }
    });
    if (acknowledged) return;
  }
  const response = await (options.fetch ?? fetch)(`/api/sessions/${encodeURIComponent(sessionId)}/finish`, {
    method: "POST",
    keepalive: true,
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) throw new Error("课程报告暂未保存，请重试。");
  const saved = await response.json();
  if (!saved.report) throw new Error("课程报告尚未生成，请重试。");
}
