import { Injectable, Logger } from '@nestjs/common';
import { env } from '../env';

const SYNONYMS: Record<string, string[]> = {
  coding: ['code', 'coding', 'program', 'python', 'java', 'app', 'website', 'robot', 'computer'],
  sports: ['cricket', 'football', 'sport', 'badminton', 'basketball', 'tennis', 'run', 'swim', 'gym', 'kabaddi'],
  music: ['music', 'sing', 'guitar', 'piano', 'song', 'tabla', 'dance'],
  art: ['draw', 'paint', 'art', 'sketch', 'design', 'craft'],
  reading: ['read', 'book', 'novel', 'writing', 'write', 'poem'],
  gaming: ['game', 'gaming', 'bgmi', 'minecraft', 'valorant', 'chess'],
  business: ['business', 'sell', 'startup', 'money', 'shop', 'entrepreneur'],
  science: ['science', 'experiment', 'physics', 'chemistry', 'biology', 'space', 'astronomy'],
};

/**
 * Free text -> tags from a fixed list. This is the one place an LLM helps in Stage 5: understanding
 * "I make Minecraft mods and play tabla" is hard for keywords, easy for a model. The output is
 * constrained to the allowed tags, it only feeds recommendations (the validator forbids using it
 * for branching), and any failure falls back to keywords. Branching itself stays rule-based.
 */
@Injectable()
export class FactExtractor {
  private readonly log = new Logger(FactExtractor.name);

  async extract(text: string, tags: string[]): Promise<{ tags: string[]; method: 'llm' | 'keywords' }> {
    if (env.llmApiKey && env.llmModel && text.trim()) {
      try {
        return { tags: await this.viaLlm(text, tags), method: 'llm' };
      } catch (e) {
        this.log.warn(`LLM extraction failed, using keywords: ${(e as Error).message}`);
      }
    }
    return { tags: this.viaKeywords(text, tags), method: 'keywords' };
  }

  viaKeywords(text: string, tags: string[]): string[] {
    const lower = text.toLowerCase();
    return tags.filter((t) => (SYNONYMS[t] ?? [t]).some((w) => lower.includes(w)));
  }

  private async viaLlm(text: string, tags: string[]): Promise<string[]> {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: AbortSignal.timeout(4000),
      headers: { 'content-type': 'application/json', 'x-api-key': env.llmApiKey!, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: env.llmModel,
        max_tokens: 100,
        system: 'You label a teenager\'s description of their hobbies. Reply with JSON only: {"tags": [...]}, using only the allowed tags. Use [] if none fit.',
        messages: [{ role: 'user', content: `Allowed tags: ${tags.join(', ')}\nAnswer: """${text.slice(0, 500)}"""` }],
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data: any = await res.json();
    const raw = String(data?.content?.[0]?.text ?? '');
    const parsed = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
    if (!Array.isArray(parsed.tags)) throw new Error('No tags array in response');
    const valid: string[] = (parsed.tags as unknown[]).filter((t): t is string => typeof t === 'string' && tags.includes(t));
    return [...new Set(valid)];
  }
}
