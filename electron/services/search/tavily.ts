export interface WebSearchResultItem {
  title: string;
  url: string;
  content: string;
}

interface TavilyApiResponse {
  answer?: string;
  results?: Array<{
    title?: string;
    url?: string;
    content?: string;
  }>;
}

export async function searchTavily(
  apiKey: string,
  query: string,
  maxResults = 5,
  signal?: AbortSignal
): Promise<{ answer?: string; results: WebSearchResultItem[] }> {
  const trimmedKey = apiKey.trim();
  const trimmedQuery = query.trim();
  if (!trimmedKey || !trimmedQuery) {
    return { results: [] };
  }

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        api_key: trimmedKey,
        query: trimmedQuery,
        search_depth: 'basic',
        include_answer: true,
        max_results: Math.max(1, Math.min(10, maxResults)),
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      return { results: [] };
    }

    const parsed = (await response.json()) as TavilyApiResponse;
    const results: WebSearchResultItem[] = (parsed.results ?? [])
      .filter((r) => Boolean(r.title || r.content))
      .map((r) => ({
        title: (r.title ?? '').trim(),
        url: (r.url ?? '').trim(),
        content: (r.content ?? '').trim().slice(0, 320),
      }));

    return {
      answer: parsed.answer?.trim(),
      results,
    };
  } catch {
    return { results: [] };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

export function formatWebSearchContext(
  query: string,
  answer: string | undefined,
  results: WebSearchResultItem[]
): string {
  if (!answer && results.length === 0) {
    return '';
  }

  const lines: string[] = [
    '',
    '---',
    `## Web検索結果（クエリ: "${query}"）`,
    '以下の最新検索結果を根拠に、簡潔で自然な話し言葉で回答してください。',
  ];

  if (answer) {
    lines.push(`要約: ${answer}`);
  }

  for (let i = 0; i < results.length; i += 1) {
    const item = results[i]!;
    lines.push(`${i + 1}. ${item.title}: ${item.content} (${item.url})`);
  }

  return lines.join('\n');
}
