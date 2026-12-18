import type { LearningContext, LessonHistory } from "../knowledge";
import { ConversationMemory } from "./ConversationMemory";

const targetLabel = (target: string) => target.replace(/^(pattern|word|theme):/, "");
const patternState = { independent: "未见紧邻示范的表达", "after-model": "在示范或选项后表达", "not-observed": "本次尚未观察到" };
const progressState = { observed: "已接触", supported: "需要支持", independent: "有独立表达证据", stable: "跨日稳定使用" };
const sessionState = { active: "上课中", disconnected: "断线待续", incomplete: "中断后整理", completed: "已完成" };
const bridgeState = { "needs-confirmation": "待确认含义或是否需要帮助", modelled: "有英文示范，尚未观察到对应尝试", "modelled-and-tried": "示范后有对应尝试（不等于掌握）" };

export function LearningHistory({ history, context, loading, error, onRefresh }: {
  history: LessonHistory[];
  context: LearningContext | null;
  loading: boolean;
  error: string;
  onRefresh: () => void;
}) {
  const plan = context?.adaptivePlan;
  return (
    <section className="history-card" aria-busy={loading}>
      <div className="conversation-head">
        <div><div className="section-kicker">LOCAL LEARNING MEMORY</div><h2>学习记录与课后反馈</h2></div>
        <button className="history-refresh" onClick={onRefresh} disabled={loading}>{loading ? "读取中…" : "刷新"}</button>
      </div>
      {error && <div className="error-box" role="alert">{error}</div>}
      {context && <ConversationMemory context={context} />}
      {plan && (
        <div className="next-plan">
          <h3>下一次怎么学</h3>
          <p>主目标：<strong>{targetLabel(plan.mainTarget)}</strong></p>
          {plan.reviewTargets.length > 0 && <p>穿插复习：{plan.reviewTargets.map(targetLabel).join("、")}</p>}
          {plan.optionalChallenge && <p>主目标在两种情境独立使用后，可试：{targetLabel(plan.optionalChallenge)}</p>}
          <p className="report-note">{plan.reason}</p>
          {context.targetProgress.length > 0 && (
            <details><summary>查看累计学情</summary><ul className="report-list">
              {context.targetProgress.map(item => <li key={item.target}>{targetLabel(item.target)} · {progressState[item.state]}</li>)}
            </ul></details>
          )}
        </div>
      )}
      {!loading && !error && history.length === 0 && <div className="empty-state">第一次上课后，这里会保存对话、知识点和学习反馈。</div>}
      <div className="history-list">
        {history.map(session => (
          <article className="history-item" key={session.id}>
            <div className="history-item-topline">
              <strong>{session.theme}</strong>
              <span>{sessionState[session.status]} · {new Date(session.startedAt).toLocaleString("zh-CN")}</span>
            </div>
            <p className="report-note">
              开始 {new Date(session.startedAt).toLocaleTimeString("zh-CN")}
              {session.endedAt ? ` · 结束 ${new Date(session.endedAt).toLocaleTimeString("zh-CN")}` : ""}
            </p>
            {session.report ? (
              <>
                <p className="history-summary">{session.report.summary}</p>
                <div className="history-columns">
                  <div><h3>本次优点</h3><ul className="report-list">{session.report.strengths.map(item => <li key={item}>{item}</li>)}</ul></div>
                  <div><h3>可以提高的地方</h3><ul className="report-list">{session.report.practiceNext.map(item => <li key={item}>{item}</li>)}</ul></div>
                  <div><h3>下一课安排</h3><ul className="report-list">{session.report.nextLesson.map(item => <li key={item}>{item}</li>)}</ul></div>
                </div>
                <p className="report-adjustment">{session.report.progressAdjustment}</p>
                {Boolean(session.report.languageBridges?.length) && (
                  <details className="report-details">
                    <summary>中文与混合表达：怎样帮孩子说成英文</summary>
                    {session.report.languageBridges!.map(item => (
                      <div className="knowledge-evidence" key={item.turnId}>
                        <strong>原话：“{item.original}”</strong>
                        <p className="report-note">{bridgeState[item.state]}</p>
                        {item.englishModels.length > 0 && <p>Emma 提供的表达：{[...new Set(item.englishModels.map(model => model.text))].join(" / ")}</p>}
                        <ul className="report-list">
                          {item.teacherTurns.map(turn => <li key={turn.turnId}>Emma：“{turn.quote}”</li>)}
                          {item.attempts.map(turn => <li key={turn.turnId}>家长或孩子的后续尝试：“{turn.quote}”</li>)}
                        </ul>
                      </div>
                    ))}
                    <p className="report-note">根据原话和邻近明确示范保守整理，可能漏记；示范并非已核实的翻译，不据此判断不会、独立掌握或发音好坏，也无法可靠区分家长与孩子。</p>
                  </details>
                )}
                {Boolean(session.report.discoveries?.length) && (
                  <details className="report-details">
                    <summary>一起探索的知识与后续连接</summary>
                    {Boolean(session.report.explorationWords?.length) && (
                      <div className="knowledge-evidence">
                        <strong>探索中听到和尝试的词</strong>
                        {session.report.explorationWords!.map(item => (
                          <div key={item.word}>
                            <p><b>{item.word}</b> · {item.learnerQuotes.length ? "转写中有尝试使用" : "听到 Emma 使用"}</p>
                            <ul className="report-list">
                              {item.teacherQuotes.slice(0, 1).map(quote => <li key={quote}>Emma：“{quote}”</li>)}
                              {item.learnerQuotes.map(quote => <li key={quote}>家长或孩子：“{quote}”</li>)}
                            </ul>
                          </div>
                        ))}
                      </div>
                    )}
                    {session.report.discoveries!.map(point => (
                      <div className="knowledge-evidence" key={point.id}>
                        <strong>{point.title}</strong><span className="report-note"> · {point.domain}</span>
                        <ul className="report-list">{point.evidence.map(item => <li key={item.turnId}>Emma：“{item.quote}”</li>)}</ul>
                        <p className="report-note">以后可接着聊：{point.connections.map(item => item.title).join("、")}</p>
                        <p className="report-note">
                          内容参考：<a href={point.source.url} target="_blank" rel="noreferrer">{point.source.name}</a>
                          {point.source.publishedOn ? ` · 资料发布于 ${point.source.publishedOn}` : ""}
                          {` · 来源核对于 ${point.source.checkedOn}`}
                        </p>
                      </div>
                    ))}
                    <p className="report-note">根据 Emma 实际转写中的解释线索整理。参考资料用于后续核对，不代表模型每句解释已获验证，也不代表孩子已经掌握。</p>
                  </details>
                )}
                <details className="report-details">
                  <summary>知识点与孩子的原话</summary>
                  <p>聊到的话题：{session.report.topics.join("、")}</p>
                  {session.report.words.map(word => (
                    <div className="knowledge-evidence" key={word.value}>
                      <strong>{word.value}</strong><ul className="report-list">{word.evidence.map(quote => <li key={quote}>“{quote}”</li>)}</ul>
                    </div>
                  ))}
                  {session.report.patterns.map(pattern => (
                    <div className="knowledge-evidence" key={pattern.value}>
                      <strong>{pattern.value}</strong><span className="report-note"> · {patternState[pattern.state]}</span>
                      <ul className="report-list">{pattern.evidence.map(quote => <li key={quote}>“{quote}”</li>)}</ul>
                    </div>
                  ))}
                  <p className="report-note">{session.report.progressNote}</p>
                </details>
              </>
            ) : <p className="history-summary">对话已逐轮记录。课程结束后生成反馈；断线超过 30 秒会整理为中断记录。</p>}
            <details className="report-details">
              <summary>完整课堂对话（{session.turns.filter(turn => turn.text.trim()).length} 条）</summary>
              <ol className="transcript-list">
                {session.turns.filter(turn => turn.text.trim()).map(turn => (
                  <li key={turn.id} className={turn.speaker === "You" ? "transcript-child" : ""}>
                    <span>{turn.speaker === "You" ? "孩子" : "Emma"} · {new Date(turn.at).toLocaleTimeString("zh-CN")}{turn.interrupted ? " · 被打断" : ""}</span>
                    <p>{turn.text}</p>
                  </li>
                ))}
              </ol>
              {!session.turns.some(turn => turn.text.trim()) && <p className="report-note">暂无可用的语音转写。</p>}
            </details>
          </article>
        ))}
      </div>
    </section>
  );
}
