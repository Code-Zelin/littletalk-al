import { useEffect, useRef, useState, type FormEvent } from "react";
import { searchConversationMemory, type LearningContext, type MemoryMatch } from "../knowledge";

const stateLabel = { liked: "表达过喜欢", disliked: "表达过不喜欢", mentioned: "曾经聊过" };

export function ConversationMemory({ context }: { context: LearningContext }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MemoryMatch[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState("");
  const [error, setError] = useState("");
  const requestRef = useRef<AbortController | null>(null);
  useEffect(() => () => requestRef.current?.abort(), []);

  const search = async (text: string) => {
    if (!text.trim()) return;
    requestRef.current?.abort();
    const request = new AbortController();
    requestRef.current = request;
    setLoading(true);
    setError("");
    setSearched(text.trim());
    setResults([]);
    try {
      const matches = await searchConversationMemory(text.trim(), request.signal);
      if (!request.signal.aborted) setResults(matches);
    } catch (error) {
      if (!request.signal.aborted) setError(error instanceof Error ? error.message : "暂时无法搜索记忆。");
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  };
  const submit = (event: FormEvent) => { event.preventDefault(); void search(query); };
  const topics = context.rememberedTopics ?? [];
  return (
    <div className="memory-panel">
      <h3>Emma 的对话记忆</h3>
      <p className="report-note">
        已索引 {context.memoryStats?.utterances ?? 0} 条家长或孩子的转写，记录 {topics.length} 个话题。
        原话保留在课堂记录中；Emma 在相关话题出现时查找联系。
      </p>
      {topics.length > 0 && (
        <details className="memory-topics">
          <summary>查看兴趣与聊过的话题</summary>
          <div className="memory-topic-list">
            {topics.map(topic => (
              <button key={topic.name} type="button" className={`memory-topic ${topic.state}`}
                title={topic.quote} onClick={() => { setQuery(topic.name); void search(topic.name); }}>
                <strong>{topic.name}</strong><span>{stateLabel[topic.state]}</span>
              </button>
            ))}
          </div>
        </details>
      )}
      {Boolean(context.discoveryHistory?.length) && (
        <details className="report-details">
          <summary>一起探索过的知识</summary>
          <ul className="report-list">
            {context.discoveryHistory!.map(item => <li key={item.id}>
              {item.title} · {item.domain} · {new Date(item.lastDiscussedAt).toLocaleDateString("zh-CN")}
            </li>)}
          </ul>
          <p className="report-note">记录 Emma 介绍过的知识线索，具体原话见课后反馈；不等于孩子已掌握。</p>
        </details>
      )}
      <form className="memory-search" onSubmit={submit}>
        <label htmlFor="memory-query">找回以前聊过的内容</label>
        <div>
          <input id="memory-query" value={query} maxLength={500}
            onChange={event => setQuery(event.target.value)} placeholder="例如：我的世界、搭积木、房子" />
          <button type="submit" disabled={!query.trim() || loading}>{loading ? "查找中…" : "查找"}</button>
        </div>
      </form>
      <div aria-live="polite" aria-busy={loading}>
        {error && <p className="error-box" role="alert">{error}</p>}
        {!loading && !error && searched && (
          <p className="report-note">“{searched}”：{results.length ? `找到 ${results.length} 条相关原话（最多展示 12 条）` : "暂未找到相关转写，可换原话中的词再找一次。"}</p>
        )}
        {results.map(result => (
          <article className="memory-result" key={result.id}>
            <span className="report-note">{new Date(result.at).toLocaleString("zh-CN")} ·
              {result.matchedOn === "knowledge-link" ? "通过知识关联找到联系"
                : result.matchedOn === "conversation-link" ? "通过相邻对话找到联系" : "原话相关"}</span>
            {result.linkedFrom && <p className="report-note">可能的连接：{result.linkedFrom}</p>}
            <p className="memory-quote">“{result.quote}”</p>
            {result.currentTopics.length > 0 && (
              <p className="report-note">{result.currentTopics.map(topic => `${topic.name} · ${stateLabel[topic.state]}`).join("；")}</p>
            )}
            {result.context.length > 0 && <details>
              <summary>当时 Emma 的回应或提问</summary>
              {result.context.map(turn => <p className="report-note" key={turn.turnId}>Emma：{turn.text}</p>)}
              <p className="report-note">这些内容用于联系话题，不代表孩子说过或做过。</p>
            </details>}
          </article>
        ))}
      </div>
      <p className="report-note">仅能找回成功转写的内容。一次提及会记为“聊过”，明确的喜好和后来的改变分开记录。</p>
    </div>
  );
}
