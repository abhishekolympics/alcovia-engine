import { useEffect, useState } from 'react';
import { api } from '../api';
import { ist } from '../format';
import { useAction, useLoad } from '../hooks';
import { Messages } from '../components/Pills';

/** Renders a rule as a sentence, so admins can read the tree without parsing JSON. */
function ruleText(c: any): string {
  if (!c) return 'always';
  if (c.all) return c.all.map(ruleText).join(' AND ');
  if (c.any) return `(${c.any.map(ruleText).join(' OR ')})`;
  if (c.not) return `NOT (${ruleText(c.not)})`;
  const v = Array.isArray(c.value) ? c.value.join(' / ') : c.value;
  const op: Record<string, string> = { eq: 'is', neq: 'is not', in: 'is one of', nin: 'is not one of', includes: 'includes' };
  return `${c.fact} ${op[c.op]} ${v}`;
}

/**
 * The question tree is versioned: publishing creates a new version, and every student stays on the
 * version they started with, so an edit can never change the rules under someone mid-onboarding.
 */
export function Questions() {
  const { data, reload } = useLoad<any>(() => api('/admin/questions'), [], 0);
  const [text, setText] = useState('');
  const [check, setCheck] = useState<{ errors: string[]; warnings: string[] } | null>(null);
  const [facts, setFacts] = useState<Record<string, any>>({});
  const [preview, setPreview] = useState<any>(null);
  const [note, setNote] = useState('');
  const action = useAction();

  useEffect(() => {
    if (data?.current) {
      const { questions, content } = data.current;
      setText(JSON.stringify({ questions, content }, null, 2));
    }
  }, [data]);

  const parsed = (() => { try { return JSON.parse(text); } catch { return null; } })();

  const validate = () => action.run(async () => {
    if (!parsed) throw new Error('The JSON is not valid');
    setCheck(await api('/admin/questions/validate', { body: { set: parsed } }));
  });
  const runPreview = (nextFacts: Record<string, any>) => action.run(async () => {
    if (!parsed) throw new Error('The JSON is not valid');
    setFacts(nextFacts);
    setPreview(await api('/admin/questions/preview', { body: { set: parsed, facts: nextFacts } }));
  });
  const publish = () => action.run(async () => {
    if (!parsed) throw new Error('The JSON is not valid');
    const r = await api('/admin/questions/publish', { body: { set: parsed, note } });
    setNote('');
    await reload();
    return r;
  }, 'Published. New students get this version; students already answering stay on theirs.');
  const loadVersion = (v: number) => action.run(async () => {
    const set = await api(`/admin/questions/${v}`);
    setText(JSON.stringify({ questions: set.questions, content: set.content }, null, 2));
  });

  return (
    <>
      <h1>Question tree <span className="muted small">live version {data?.current?.version}</span></h1>
      <Messages error={action.error} notice={action.notice} />
      <div className="grid two">
        <div className="card">
          <h2>Readable view</h2>
          {parsed?.questions?.slice().sort((a: any, b: any) => a.priority - b.priority).map((q: any) => (
            <div key={q.id} style={{ marginBottom: 10 }}>
              <strong>{q.text}</strong> <span className="pill">{q.type}</span> <span className="mono muted">{q.id}</span>
              <div className="small muted">Asked when: {ruleText(q.when)}</div>
              {q.options && <div className="small">{q.options.map((o: any) => <span key={o.value} className="pill" title={o.when ? `only when ${ruleText(o.when)}` : ''}>{o.label}{o.when ? ' *' : ''}</span>)}</div>}
              {q.extract && <div className="small muted">Free text, mapped to {q.extract.fact}: {q.extract.tags.join(', ')} (used for content only)</div>}
            </div>
          ))}
          <p className="small muted">* option shown only when its own rule holds (hover to see it).</p>
          <h3>Content</h3>
          {parsed?.content?.map((c: any) => <div key={c.id} className="small"><strong>{c.title}</strong> <span className="muted">when {ruleText(c.when)}</span></div>)}
        </div>
        <div>
          <div className="card">
            <h2>Edit</h2>
            <textarea rows={22} value={text} onChange={(e) => { setText(e.target.value); setCheck(null); }} />
            <div className="row" style={{ marginTop: 8 }}>
              <button disabled={action.busy} onClick={validate}>Validate</button>
              <button disabled={action.busy} onClick={() => runPreview({})}>Preview from start</button>
              <input placeholder="What changed?" value={note} onChange={(e) => setNote(e.target.value)} />
              <button className="primary" disabled={action.busy || !check || check.errors.length > 0} onClick={publish} title="Validate first">Publish</button>
            </div>
            {check && (
              <div className="small" style={{ marginTop: 8 }}>
                {check.errors.length === 0 && <div className="notice">No errors. You can publish.</div>}
                {check.errors.map((e) => <div key={e} className="error">{e}</div>)}
                {check.warnings.map((w) => <div key={w} className="pill warn">{w}</div>)}
              </div>
            )}
          </div>
          {preview && (
            <div className="card">
              <h2>Preview</h2>
              <div className="small muted mono">Answers so far: {JSON.stringify(facts)}</div>
              {preview.next ? (
                <>
                  <p><strong>{preview.next.text}</strong></p>
                  {preview.next.type === 'text' ? (
                    <button onClick={() => runPreview({ ...facts, [preview.next.id]: 'sample answer', ...(preview.next.extract ? { [preview.next.extract.fact]: [] } : {}) })}>Answer with sample text</button>
                  ) : (
                    <div className="row">{preview.next.options.map((o: any) => (
                      <button key={o.value} onClick={() => runPreview({ ...facts, [preview.next.id]: preview.next.type === 'multi' ? [o.value] : o.value })}>{o.label}</button>
                    ))}</div>
                  )}
                </>
              ) : (
                <>
                  <p>No more questions. The student would see:</p>
                  {preview.content?.map((c: any) => <div key={c.id}>• {c.title}</div>)}
                </>
              )}
            </div>
          )}
          <div className="card">
            <h2>Versions</h2>
            {data?.versions?.map((v: any) => (
              <div key={v.version} className="spread small">
                <span>v{v.version} · {ist(v.publishedAt)} · {v.publishedBy} {v.note && `· ${v.note}`}</span>
                <button onClick={() => loadVersion(v.version)}>Load into editor</button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
