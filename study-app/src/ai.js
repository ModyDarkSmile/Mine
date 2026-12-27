import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { SYSTEM, prompt, clean } from '../public/prompt.js';

const Study = z.object({
  readable: z.boolean(),
  problem: z.string(),
  title: z.string(),
  summary: z.array(z.string()),
  terms: z.array(z.object({ term: z.string(), meaning: z.string() })),
  questions: z.array(z.object({
    type: z.enum(['mcq', 'open']),
    q: z.string(),
    options: z.array(z.string()),
    correct: z.number().int(),
    model_answer: z.string(),
    why: z.string(),
  })),
});

export async function study(env, body) {
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, baseURL: env.ANTHROPIC_BASE_URL || undefined, maxRetries: 1, timeout: 120_000 });
  try {
    const res = await client.beta.messages.parse({
      model: env.MODEL || 'claude-opus-5-6',
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM,
      messages: [{
        role: 'user',
        content: [
          ...body.images.map(data => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } })),
          { type: 'text', text: prompt(body) },
        ],
      }],
      output_config: { effort: 'medium', format: betaZodOutputFormat(Study) },
    });
    if (res.stop_reason !== 'end_turn' || !res.parsed_output) {
      console.error('ai stop', res.stop_reason);
      return { ok: false, problem: 'ما قدرناش نجهز الصفحة دي. ممكن تجربي صورة تانية.' };
    }
    return clean(res.parsed_output);
  } catch (e) {
    console.error('ai error', e?.status, e?.name);
    if (e instanceof Anthropic.AuthenticationError) return { ok: false, problem: 'مفتاح الذكاء الاصطناعي مش مظبوط على السيرفر.' };
    if (e instanceof Anthropic.RateLimitError) return { ok: false, problem: 'الخدمة عليها ضغط. جربي بعد دقيقة.' };
    return { ok: false, problem: 'الخدمة ما ردتش. جربي تاني بعد شوية.' };
  }
}
