import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import type { Translation } from '../i18n';
import { estimatePasswordEntropy, passwordAnalysisMaximumLength } from '../lib/password-entropy';
import FeedbackSlot from './FeedbackSlot';

interface PasswordEntropyMeterProperties {
  text: Translation;
  password: string;
  minimumEntropy?: number;
}

interface PasswordEntropyEstimate {
  current: number | null;
  latest: number | null;
}

const calculationDelayMilliseconds: number = 200;

export default function PasswordEntropyMeter({
  text,
  password,
  minimumEntropy,
}: PasswordEntropyMeterProperties): JSX.Element {
  const [configuredMinimumEntropy, setConfiguredMinimumEntropy] = useState<number>(60);
  useEffect((): void => {
    if (minimumEntropy !== undefined) return;
    void fetch('/api/auth/password-requirements', { credentials: 'same-origin' })
      .then(async (response: Response): Promise<void> => {
        if (!response.ok) return;
        const data = (await response.json()) as { minimumPasswordEntropy: number };
        setConfiguredMinimumEntropy(data.minimumPasswordEntropy);
      })
      .catch((): void => undefined);
  }, [minimumEntropy]);
  const estimate: PasswordEntropyEstimate = usePasswordEntropy(password);
  return (
    <PasswordEntropyReadout
      text={text}
      password={password}
      entropy={estimate.latest ?? 0}
      threshold={minimumEntropy ?? configuredMinimumEntropy}
      pending={estimate.current === null}
    />
  );
}

export function usePasswordEntropy(password: string): PasswordEntropyEstimate {
  const [result, setResult] = useState<{ password: string; entropy: number } | null>(null);
  useEffect((): (() => void) | void => {
    if (password.length === 0) {
      setResult(null);
      return;
    }
    const timerId: number = window.setTimeout((): void => {
      setResult({ password, entropy: estimatePasswordEntropy(password) });
    }, calculationDelayMilliseconds);
    return (): void => window.clearTimeout(timerId);
  }, [password]);
  if (password.length === 0) return { current: 0, latest: 0 };
  return {
    current: result?.password === password ? result.entropy : null,
    latest: result?.entropy ?? null,
  };
}

export function PasswordEntropyReadout({
  text,
  password,
  entropy,
  threshold,
  pending,
  reserveFeedbackSpace = false,
}: {
  text: Translation;
  password: string;
  entropy: number;
  threshold?: number;
  pending?: boolean;
  reserveFeedbackSpace?: boolean;
}): JSX.Element {
  const progressWidth: number =
    threshold === undefined ? 0 : Math.min(100, (entropy / threshold) * 50);
  const analysisLimit: JSX.Element = (
    <p className="hint">
      {text.passwordEntropy.analysisLimit.replace(
        '{maximum}',
        String(passwordAnalysisMaximumLength),
      )}
    </p>
  );
  const feedback: JSX.Element = (
    <>
      {threshold === undefined ? null : (
        <p className="hint">
          {text.passwordEntropy.value
            .replace('{entropy}', String(Math.floor(entropy)))
            .replace('{threshold}', String(threshold))}
        </p>
      )}
      {password.length > passwordAnalysisMaximumLength ? analysisLimit : null}
    </>
  );
  return (
    <div className="password-entropy-meter-container" aria-busy={pending}>
      <div
        className="password-entropy-meter"
        role="progressbar"
        aria-label={text.passwordEntropy.progressLabel}
        aria-valuemin={0}
        aria-valuemax={threshold === undefined ? undefined : threshold * 2}
        aria-valuenow={
          threshold === undefined ? undefined : Math.round(Math.min(entropy, threshold * 2))
        }
      >
        <span className="password-entropy-meter__fill" style={{ width: `${progressWidth}%` }} />
        <span className="password-entropy-meter__threshold" aria-hidden="true" />
      </div>
      {reserveFeedbackSpace ? (
        <FeedbackSlot
          variants={[
            <>
              <p className="hint">
                {text.passwordEntropy.value
                  .replace('{entropy}', '999')
                  .replace('{threshold}', '256')}
              </p>
              {analysisLimit}
            </>,
          ]}
        >
          {feedback}
        </FeedbackSlot>
      ) : (
        feedback
      )}
    </div>
  );
}
