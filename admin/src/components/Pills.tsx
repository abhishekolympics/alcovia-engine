const STATUS_TONE: Record<string, string> = {
  delivered: 'ok', sent: 'info', queued: '', held: 'warn', sending: 'info', failed: 'bad', bounced: 'bad', cancelled: '',
};
export function StatusPill({ status }: { status: string }) {
  return <span className={`pill ${STATUS_TONE[status] ?? ''}`}>{status}</span>;
}

const STAGE_TONE: Record<string, string> = {
  AWAITING_PARENT_FORM: 'warn', AWAITING_APP_LOGIN: 'info', IN_APP_ONBOARDING: 'info', ACTIVE: 'ok',
};
export function StagePill({ stage, label }: { stage: string; label: string }) {
  return <span className={`pill ${STAGE_TONE[stage] ?? ''}`}>{label}</span>;
}

export function Messages({ error, notice }: { error?: string | null; notice?: string | null }) {
  return (
    <>
      {error && <div className="error">{error}</div>}
      {notice && <div className="notice">{notice}</div>}
    </>
  );
}
