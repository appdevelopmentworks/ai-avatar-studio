import type { MemorySummary, Message, Session } from '../../shared/types';

export interface HistoryExportBundle {
  exportedAt: string;
  scope: 'all' | 'session';
  sessions: Session[];
  messages: Message[];
  memories: MemorySummary[];
  characterNames: Record<string, string>;
}

function formatDateTime(timestamp: number): string {
  const date = new Date(timestamp);
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

function formatTime(timestamp: number): string {
  const date = new Date(timestamp);
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${min}`;
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resolveCharacterName(
  characterId: string,
  characterNames: Record<string, string>
): string {
  return characterNames[characterId] ?? characterId;
}

function groupMessagesBySession(messages: Message[]): Map<string, Message[]> {
  const grouped = new Map<string, Message[]>();
  for (const msg of messages) {
    const bucket = grouped.get(msg.sessionId);
    if (bucket) {
      bucket.push(msg);
    } else {
      grouped.set(msg.sessionId, [msg]);
    }
  }
  return grouped;
}

export function sanitizeFilenameSegment(raw: string, fallback = 'chat'): string {
  const cleaned = raw
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return cleaned || fallback;
}

export function formatHistoryAsMarkdown(bundle: HistoryExportBundle): string {
  const bySession = groupMessagesBySession(bundle.messages);
  const lines: string[] = [];

  const title =
    bundle.scope === 'session' && bundle.sessions[0]
      ? `AI Avatar Studio 会話ログ: ${bundle.sessions[0].title}`
      : 'AI Avatar Studio 会話履歴まとめ';

  lines.push(`# ${title}`);
  lines.push('');
  lines.push(`- **出力日時:** ${formatDateTime(Date.parse(bundle.exportedAt) || Date.now())}`);
  lines.push(`- **セッション数:** ${bundle.sessions.length} 件`);
  lines.push(`- **総メッセージ数:** ${bundle.messages.length} 件`);
  if (bundle.memories.length > 0) {
    lines.push(`- **長期記憶:** ${bundle.memories.length} 件`);
  }
  lines.push('');

  // Table of Contents when exporting multiple sessions
  if (bundle.sessions.length > 1) {
    lines.push('## 目次');
    lines.push('');
    bundle.sessions.forEach((session, idx) => {
      const charName = resolveCharacterName(session.characterId, bundle.characterNames);
      const count = bySession.get(session.id)?.length ?? 0;
      lines.push(
        `${idx + 1}. **${session.title}**（${charName} / ${formatDateTime(session.updatedAt)} / ${count}件）`
      );
    });
    lines.push('');
  }

  // Long-term memory summary section
  if (bundle.memories.length > 0) {
    lines.push('## 長期記憶メモ');
    lines.push('');
    for (const mem of bundle.memories) {
      const charName = resolveCharacterName(mem.characterId, bundle.characterNames);
      const stars = '★'.repeat(Math.max(1, Math.min(5, mem.importance)));
      lines.push(`- **[${charName}] (${stars})** ${mem.summaryText}`);
    }
    lines.push('');
  }

  lines.push('---');
  lines.push('');

  if (bundle.sessions.length === 0) {
    lines.push('_保存されている会話履歴はありません。_');
    lines.push('');
    return lines.join('\n');
  }

  bundle.sessions.forEach((session, idx) => {
    const charName = resolveCharacterName(session.characterId, bundle.characterNames);
    const msgs = bySession.get(session.id) ?? [];

    lines.push(`## ${bundle.sessions.length > 1 ? `${idx + 1}. ` : ''}${session.title}`);
    lines.push('');
    lines.push(
      `> キャラクター: **${charName}** ｜ 開始: ${formatDateTime(session.createdAt)} ｜ 最終更新: ${formatDateTime(session.updatedAt)} ｜ メッセージ数: ${msgs.length}件`
    );
    lines.push('');

    if (msgs.length === 0) {
      lines.push('_（この会話にはまだメッセージがありません）_');
      lines.push('');
      return;
    }

    for (const msg of msgs) {
      const isUser = msg.role === 'user';
      const speaker = isUser ? 'ユーザー' : charName;
      const metaParts: string[] = [formatTime(msg.createdAt)];
      if (!isUser && msg.provider) {
        metaParts.push(msg.model ? `${msg.provider}/${msg.model}` : msg.provider);
      }
      if (!isUser && typeof msg.metadata?.latencyMs === 'number') {
        metaParts.push(`${msg.metadata.latencyMs}ms`);
      }

      lines.push(`### ${speaker}（${metaParts.join(' · ')}）`);
      lines.push('');
      lines.push(msg.content);
      lines.push('');

      const uniqueTags = Array.from(new Set(msg.metadata?.tags ?? []));
      if (!isUser && uniqueTags.length > 0) {
        lines.push(`_タグ: ${uniqueTags.map((t) => `\`${t}\``).join(' ')}_`);
        lines.push('');
      }

      const citations = msg.metadata?.citations ?? [];
      if (!isUser && citations.length > 0) {
        lines.push('**参照資料:**');
        for (const c of citations) {
          const mark = c.cited ? '引用' : '候補';
          lines.push(`- [${mark}] **${c.documentTitle}** (${c.locator}): ${c.snippet}`);
        }
        lines.push('');
      }
    }

    if (idx < bundle.sessions.length - 1) {
      lines.push('---');
      lines.push('');
    }
  });

  return lines.join('\n');
}

export function formatHistoryAsHtml(bundle: HistoryExportBundle): string {
  const bySession = groupMessagesBySession(bundle.messages);
  const title =
    bundle.scope === 'session' && bundle.sessions[0]
      ? `AI Avatar Studio 会話ログ: ${bundle.sessions[0].title}`
      : 'AI Avatar Studio 会話履歴まとめ';

  const exportedStr = formatDateTime(Date.parse(bundle.exportedAt) || Date.now());

  const tocHtml =
    bundle.sessions.length > 1
      ? `<nav class="card toc">
          <h2>目次（全 ${bundle.sessions.length} セッション）</h2>
          <ol>
            ${bundle.sessions
              .map((session, idx) => {
                const charName = resolveCharacterName(session.characterId, bundle.characterNames);
                const count = bySession.get(session.id)?.length ?? 0;
                return `<li><a href="#session-${idx + 1}"><span class="toc-title">${escapeHtml(session.title)}</span><span class="toc-meta">${escapeHtml(charName)} · ${escapeHtml(formatDateTime(session.updatedAt))} · ${count}件</span></a></li>`;
              })
              .join('\n')}
          </ol>
        </nav>`
      : '';

  const memoriesHtml =
    bundle.memories.length > 0
      ? `<section class="card memories">
          <h2>長期記憶メモ（${bundle.memories.length} 件）</h2>
          <ul>
            ${bundle.memories
              .map((mem) => {
                const charName = resolveCharacterName(mem.characterId, bundle.characterNames);
                const stars = '★'.repeat(Math.max(1, Math.min(5, mem.importance)));
                return `<li><span class="badge badge-memory">${escapeHtml(charName)} ${stars}</span><span>${escapeHtml(mem.summaryText)}</span></li>`;
              })
              .join('\n')}
          </ul>
        </section>`
      : '';

  const sessionsHtml =
    bundle.sessions.length === 0
      ? `<section class="card empty"><p>保存されている会話履歴はありません。</p></section>`
      : bundle.sessions
          .map((session, idx) => {
            const charName = resolveCharacterName(session.characterId, bundle.characterNames);
            const msgs = bySession.get(session.id) ?? [];

            const messagesHtml =
              msgs.length === 0
                ? `<p class="empty-note">この会話にはまだメッセージがありません。</p>`
                : msgs
                    .map((msg) => {
                      const isUser = msg.role === 'user';
                      const speaker = isUser ? 'ユーザー' : charName;
                      const metaBits = [formatTime(msg.createdAt)];
                      if (!isUser && msg.provider) {
                        metaBits.push(msg.model ? `${msg.provider}/${msg.model}` : msg.provider);
                      }
                      if (!isUser && typeof msg.metadata?.latencyMs === 'number') {
                        metaBits.push(`${msg.metadata.latencyMs}ms`);
                      }
                      const uniqueTags = Array.from(new Set(msg.metadata?.tags ?? []));
                      const tagsHtml =
                        !isUser && uniqueTags.length > 0
                          ? `<div class="msg-tags">${uniqueTags
                              .map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`)
                              .join('')}</div>`
                          : '';
                      const citations = msg.metadata?.citations ?? [];
                      const citationsHtml =
                        !isUser && citations.length > 0
                          ? `<div class="msg-citations"><div class="citations-title">参照資料</div><ul>${citations
                              .map(
                                (c) =>
                                  `<li><strong>${escapeHtml(c.documentTitle)}</strong> (${escapeHtml(c.locator)}): ${escapeHtml(c.snippet)}</li>`
                              )
                              .join('')}</ul></div>`
                          : '';

                      return `<div class="msg-row ${isUser ? 'is-user' : 'is-assistant'}">
                        <div class="bubble">
                          <div class="msg-header">
                            <span class="speaker">${escapeHtml(speaker)}</span>
                            <span class="msg-meta">${escapeHtml(metaBits.join(' · '))}</span>
                          </div>
                          <div class="msg-body">${escapeHtml(msg.content)}</div>
                          ${citationsHtml}
                          ${tagsHtml}
                        </div>
                      </div>`;
                    })
                    .join('\n');

            return `<section id="session-${idx + 1}" class="card session-card">
              <div class="session-head">
                <h2>${bundle.sessions.length > 1 ? `${idx + 1}. ` : ''}${escapeHtml(session.title)}</h2>
                <div class="session-meta">
                  <span class="badge">${escapeHtml(charName)}</span>
                  <span>開始: ${escapeHtml(formatDateTime(session.createdAt))}</span>
                  <span>最終更新: ${escapeHtml(formatDateTime(session.updatedAt))}</span>
                  <span>${msgs.length} メッセージ</span>
                </div>
              </div>
              <div class="chat-stream">
                ${messagesHtml}
              </div>
            </section>`;
          })
          .join('\n');

  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <style>
    :root {
      --bg: #f1f5f9;
      --surface: #ffffff;
      --border: #e2e8f0;
      --ink: #0f172a;
      --muted: #475569;
      --accent: #0284c7;
      --user-bg: #0284c7;
      --user-ink: #ffffff;
      --assistant-bg: #f8fafc;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 28px 16px 56px;
      background: var(--bg);
      color: var(--ink);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Hiragino Kaku Gothic ProN", "Yu Gothic UI", Meiryo, sans-serif;
      line-height: 1.65;
    }
    .container {
      max-width: 920px;
      margin: 0 auto;
      display: flex;
      flex-direction: column;
      gap: 20px;
    }
    .hero {
      background: linear-gradient(135deg, #0f172a 0%, #1e293b 100%);
      color: #f8fafc;
      border-radius: 16px;
      padding: 24px 28px;
      box-shadow: 0 10px 25px rgba(15, 23, 42, 0.12);
    }
    .hero h1 {
      margin: 0 0 10px;
      font-size: 22px;
      letter-spacing: 0.01em;
    }
    .stats {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      font-size: 13px;
      color: #cbd5e1;
    }
    .stats span {
      background: rgba(255, 255, 255, 0.1);
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 999px;
      padding: 3px 12px;
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 20px 24px;
      box-shadow: 0 2px 8px rgba(15, 23, 42, 0.04);
    }
    .card h2 {
      margin: 0 0 12px;
      font-size: 17px;
      color: var(--ink);
    }
    .toc ol {
      margin: 0;
      padding-left: 20px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .toc a {
      text-decoration: none;
      color: var(--accent);
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 8px;
      padding: 4px 6px;
      border-radius: 8px;
    }
    .toc a:hover { background: #f0f9ff; }
    .toc-title { font-weight: 600; }
    .toc-meta { font-size: 12px; color: var(--muted); }
    .memories ul {
      margin: 0;
      padding: 0;
      list-style: none;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .memories li {
      display: flex;
      align-items: baseline;
      gap: 10px;
      font-size: 14px;
      background: #fdf4ff;
      border: 1px solid #f5d0fe;
      border-radius: 10px;
      padding: 8px 12px;
    }
    .badge {
      display: inline-block;
      font-size: 12px;
      font-weight: 600;
      border-radius: 999px;
      padding: 2px 10px;
      background: #e0f2fe;
      color: #0369a1;
      white-space: nowrap;
    }
    .badge-memory {
      background: #fae8ff;
      color: #86198f;
    }
    .session-head {
      border-bottom: 1px solid var(--border);
      padding-bottom: 12px;
      margin-bottom: 16px;
    }
    .session-head h2 { margin-bottom: 8px; }
    .session-meta {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
      font-size: 12px;
      color: var(--muted);
    }
    .chat-stream {
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .msg-row {
      display: flex;
      width: 100%;
    }
    .msg-row.is-user { justify-content: flex-end; }
    .msg-row.is-assistant { justify-content: flex-start; }
    .bubble {
      max-width: 82%;
      border-radius: 14px;
      padding: 12px 16px;
    }
    .is-user .bubble {
      background: var(--user-bg);
      color: var(--user-ink);
      border-bottom-right-radius: 4px;
    }
    .is-assistant .bubble {
      background: var(--assistant-bg);
      color: var(--ink);
      border: 1px solid var(--border);
      border-bottom-left-radius: 4px;
    }
    .msg-header {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 6px;
      font-size: 12px;
    }
    .speaker { font-weight: 700; }
    .is-user .msg-meta { color: rgba(255, 255, 255, 0.85); }
    .is-assistant .msg-meta { color: var(--muted); }
    .msg-body {
      white-space: pre-wrap;
      word-break: break-word;
      font-size: 14px;
    }
    .msg-tags {
      margin-top: 8px;
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .tag {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 11px;
      background: #e2e8f0;
      color: #334155;
      border-radius: 6px;
      padding: 1px 6px;
    }
    .msg-citations {
      margin-top: 10px;
      padding: 8px 10px;
      background: #f0fdf4;
      border: 1px solid #bbf7d0;
      border-radius: 8px;
      font-size: 12px;
      color: #166534;
    }
    .citations-title {
      font-weight: 700;
      margin-bottom: 4px;
    }
    .msg-citations ul {
      margin: 0;
      padding-left: 16px;
    }
    .empty, .empty-note {
      color: var(--muted);
      font-size: 14px;
      text-align: center;
    }
    @media print {
      body { background: #ffffff; padding: 0; }
      .hero { box-shadow: none; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .card { box-shadow: none; break-inside: avoid-page; }
      .msg-row { break-inside: avoid; }
      .is-user .bubble { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style>
</head>
<body>
  <main class="container">
    <header class="hero">
      <h1>${escapeHtml(title)}</h1>
      <div class="stats">
        <span>出力日時: ${escapeHtml(exportedStr)}</span>
        <span>セッション: ${bundle.sessions.length} 件</span>
        <span>メッセージ: ${bundle.messages.length} 件</span>
        ${bundle.memories.length > 0 ? `<span>長期記憶: ${bundle.memories.length} 件</span>` : ''}
      </div>
    </header>
    ${tocHtml}
    ${memoriesHtml}
    ${sessionsHtml}
  </main>
</body>
</html>
`;
}
