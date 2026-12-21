// Grok (xAI) for the admin "Objave" tab: current trends for social media posts (searches X and the web)
// and pictures for posts. Only the owner uses it; no guest data is sent.
// Secret XAI_API_KEY; optional XAI_MODEL (text, default grok-4.6), XAI_IMAGE_MODEL (default grok-imagine-image),
// GROK_DAILY (searches + pictures per day, default 40). XAI_URL is for local tests only.

export const grokConfigured = env => !!env.XAI_API_KEY;
export const grokDaily = env => Math.max(1, parseInt(env.GROK_DAILY, 10) || 40);
const base = env => String(env.XAI_URL || 'https://api.x.ai').replace(/\/$/, '');

async function xai(env, path, body) {
  const r = await fetch(base(env) + path, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + env.XAI_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  let data = null;
  try { data = JSON.parse(text); } catch {}
  if (!r.ok) {
    const e = new Error((data && (data.error?.message || data.error || data.message)) || text.slice(0, 300) || 'HTTP ' + r.status);
    e.status = r.status;
    throw e;
  }
  return data || {};
}

const RESTAURANT = `Deveron Gastro Pub, a restaurant and pizzeria in Mali Lošinj (island of Lošinj, Kvarner, Croatia), open all year.
Fresh fish and seafood, homemade pasta, pizza (also gluten-free), breakfast, Croatian wines. Gault&Millau Croatia 12,5/20.
Guests: locals all year, tourists (German, Italian, Austrian, Slovenian, English-speaking) mostly from May to October.
Instagram @deveronpub, Facebook. Website deveronpub.com (menu, booking, Deveron klub).`;

// Trends and post ideas for the coming days. Returns { text, sources: [url] }
export async function grokTrends(env, focus, today) {
  const from = new Date(Date.parse(today + 'T00:00:00Z') - 30 * 86400000).toISOString().slice(0, 10);
  const prompt = `${RESTAURANT}

Today is ${today}. Search X and the web for what is trending now and in the coming two weeks that this restaurant could use for Instagram and Facebook posts: food and drink trends, Croatian and Kvarner events and holidays, Mali Lošinj news, popular post formats and hashtags (Croatian and international), what restaurants in Croatia and the region are posting.${focus ? `\nThe owner wants to focus on: ${focus}` : ''}

Answer in Croatian, plain text without Markdown tables, in this order:
TRENDOVI – 5 short bullet points: what is trending and why it matters for Deveron.
IDEJE ZA OBJAVE – 5 ideas. For each: a title; when to post (date and time of day); what photo to take of real food or the restaurant; a ready caption in Croatian and in English (max 3 sentences each); 8–12 hashtags; and one line starting "AI slika:" with an English prompt for a picture WITHOUT any food, text or logos (atmosphere, sea, island, table setting, season) that could be used as a background.
Keep it practical. Do not invent events you did not find; say where you found each trend.`;
  const tools = [{ type: 'x_search', from_date: from }, { type: 'web_search' }];
  const d = await xai(env, '/v1/responses', { model: env.XAI_MODEL || 'grok-4.6', input: [{ role: 'user', content: prompt }], tools });
  let text = typeof d.output_text === 'string' ? d.output_text : '';
  const sources = new Set();
  for (const item of Array.isArray(d.output) ? d.output : []) {
    for (const c of Array.isArray(item.content) ? item.content : []) {
      if (!d.output_text && (c.type === 'output_text' || c.type === 'text') && c.text) text += (text ? '\n' : '') + c.text;
      for (const a of Array.isArray(c.annotations) ? c.annotations : []) if (a.url) sources.add(a.url);
    }
  }
  for (const u of Array.isArray(d.citations) ? d.citations : []) if (typeof u === 'string') sources.add(u);
  text = text.replace(/\*\*/g, '').trim();
  if (!text) throw new Error('empty');
  return { text, sources: [...sources].filter(u => /^https?:\/\//.test(u)).slice(0, 20) };
}

const ASPECTS = ['3:4', '9:16', '1:1', '4:3', '16:9'];
// One picture. The prompt is kept free of text and logos (the admin page adds the Deveron logo and the title).
// Returns { image: 'data:image/...;base64,...' }
export async function grokImage(env, prompt, aspect) {
  const body = {
    model: env.XAI_IMAGE_MODEL || 'grok-imagine-image',
    prompt: `${prompt}\n\nPhotorealistic, natural light, Mediterranean, elegant. No text, no letters, no logos, no watermarks.`,
    n: 1,
    response_format: 'b64_json',
    aspect_ratio: ASPECTS.includes(aspect) ? aspect : '3:4',
  };
  const d = await xai(env, '/v1/images/generations', body);
  const img = Array.isArray(d.data) ? d.data[0] : null;
  if (img?.b64_json) return { image: (img.b64_json.startsWith('data:') ? '' : 'data:image/jpeg;base64,') + img.b64_json };
  if (img?.url) {
    const r = await fetch(img.url);
    if (!r.ok) throw new Error('image fetch ' + r.status);
    const buf = new Uint8Array(await r.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return { image: `data:${r.headers.get('Content-Type') || 'image/jpeg'};base64,` + btoa(bin) };
  }
  throw new Error('no image');
}
