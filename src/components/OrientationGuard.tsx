import { useEffect, useState } from 'react';

/**
 * 縦画面で開かれた場合に横向きプレイを案内するオーバーレイ
 */
export function OrientationGuard() {
  const [isPortrait, setIsPortrait] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? window.innerHeight > window.innerWidth
      : false,
  );
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    let timers: number[] = [];
    const check = () => {
      const portrait = window.innerHeight > window.innerWidth;
      setIsPortrait(portrait);
      if (!portrait) {
        setDismissed(false);
      }
    };
    const handleOrientation = () => {
      check();
      timers.forEach((id) => window.clearTimeout(id));
      timers = [
        window.setTimeout(check, 120),
        window.setTimeout(check, 320),
      ];
    };

    window.addEventListener('resize', handleOrientation);
    window.addEventListener('orientationchange', handleOrientation);
    window.visualViewport?.addEventListener('resize', check);
    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      window.removeEventListener('resize', handleOrientation);
      window.removeEventListener('orientationchange', handleOrientation);
      window.visualViewport?.removeEventListener('resize', check);
    };
  }, []);

  if (!isPortrait || dismissed) return null;

  return (
    <div className="orientation-guard" role="dialog" aria-modal="true">
      <div className="orientation-card">
        <div className="phone-rotate-icon" aria-hidden="true">
          <div className="phone-outline">
            <span className="phone-screen-dots">● ● ● ●</span>
          </div>
        </div>
        <h2>スマホを横にして遊んでね</h2>
        <p>
          奥行き4レーン（左フチ・左面・右面・右フチ）を両手で叩けるよう、
          横画面レイアウトに最適化されています。
        </p>
        <button
          type="button"
          className="orientation-dismiss-btn"
          onClick={() => setDismissed(true)}
        >
          このまま試す
        </button>
      </div>
    </div>
  );
}
