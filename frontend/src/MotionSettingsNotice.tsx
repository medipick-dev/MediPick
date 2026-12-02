import { useEffect, useState } from 'react';
import { ArrowUpRight, ChevronRight, MonitorPlay, Settings2 } from 'lucide-react';
import Dialog from './Dialog';
import './motionSettingsNotice.css';

const motionQuery = '(prefers-reduced-motion: reduce)';

type Platform = 'windows' | 'mac' | 'iphone' | 'ipad' | 'galaxy' | 'android';

function devicePlatform(): Platform | null {
    const agent = navigator.userAgent;
    if (/Windows Phone/i.test(agent)) return null;
    if (/iPad/i.test(agent) || (/Macintosh/i.test(agent) && navigator.maxTouchPoints > 1)) {
        return 'ipad';
    }
    if (/iPhone|iPod/i.test(agent)) return 'iphone';
    if (/Android/i.test(agent)) {
        return /SamsungBrowser|SAMSUNG|SM-/i.test(agent) ? 'galaxy' : 'android';
    }
    if (/Windows NT/i.test(agent)) return 'windows';
    if (/Macintosh|Mac OS X/i.test(agent) && navigator.maxTouchPoints < 2) return 'mac';
    return null;
}

const settings = {
    windows: {
        name: 'Windows',
        path: ['설정', '접근성', '시각 효과'],
        option: '애니메이션 효과',
        action: '켜기',
        url: 'ms-settings:easeofaccess-visualeffects'
    },
    mac: {
        name: 'macOS',
        path: ['시스템 설정', '손쉬운 사용', '동작'],
        option: '동작 줄이기',
        action: '끄기',
        url: 'x-apple.systempreferences:com.apple.Accessibility-Settings.extension?Motion'
    },
    iphone: {
        name: 'iPhone',
        path: ['설정', '손쉬운 사용', '동작'],
        option: '동작 줄이기',
        action: '끄기',
        url: 'https://support.apple.com/ko-kr/111781'
    },
    ipad: {
        name: 'iPad',
        path: ['설정', '손쉬운 사용', '동작'],
        option: '동작 줄이기',
        action: '끄기',
        url: 'https://support.apple.com/ko-kr/111781'
    },
    galaxy: {
        name: '갤럭시 · 갤럭시 탭',
        path: ['설정', '접근성', '시인성 향상'],
        option: '애니메이션 삭제',
        action: '끄기',
        url: 'https://g.co/android/animations'
    },
    android: {
        name: 'Android',
        path: ['설정', '접근성', '색상 및 모션'],
        option: '애니메이션 삭제',
        action: '끄기',
        url: 'https://g.co/android/animations'
    }
};

export default function MotionSettingsNotice({ enabled }: { enabled: boolean }) {
    const [platform] = useState(devicePlatform);
    const [reduced, setReduced] = useState(() => window.matchMedia(motionQuery).matches);
    const [dismissed, setDismissed] = useState(false);

    useEffect(() => {
        const media = window.matchMedia(motionQuery);
        function checkSetting() {
            setReduced(media.matches);
            if (!media.matches) setDismissed(false);
        }
        checkSetting();
        media.addEventListener('change', checkSetting);
        window.addEventListener('focus', checkSetting);
        document.addEventListener('visibilitychange', checkSetting);
        return () => {
            media.removeEventListener('change', checkSetting);
            window.removeEventListener('focus', checkSetting);
            document.removeEventListener('visibilitychange', checkSetting);
        };
    }, []);

    if (!enabled || !platform || !reduced || dismissed) return null;
    const current = settings[platform];
    const appleMobile = platform === 'iphone' || platform === 'ipad';
    const android = platform === 'galaxy' || platform === 'android';
    const buttonLabel = appleMobile
        ? '설정 방법 보기'
        : android ? '애니메이션 설정 열기' : `${current.name} 설정 열기`;
    return (
        <Dialog
            title="애니메이션 설정을 확인해 주세요"
            className="motion-settings-notice"
            close={() => setDismissed(true)}
            headingBrand={
                <span className="motion-settings-icon" aria-hidden="true">
                    <MonitorPlay size={27} />
                </span>
            }
        >
            <p className="motion-settings-intro">
                현재 동작 줄이기 설정이 감지되어 홈 화면의 움직임이 줄어들었어요.
                아래 설정을 변경하면 메디픽의 애니메이션을 볼 수 있어요.
            </p>
            <div className="motion-settings-guide">
                <p className="motion-settings-platform">{current.name} 설정</p>
                <ol className="motion-settings-path" aria-label="설정 위치">
                    {current.path.map((step, index) => (
                        <li key={step}>
                            {index > 0 && <ChevronRight size={13} aria-hidden="true" />}
                            <span>{step}</span>
                        </li>
                    ))}
                </ol>
                <p className="motion-settings-option">
                    <strong>{current.option}</strong>
                    <span>{current.action}</span>
                </p>
            </div>
            {appleMobile && (
                <p className="motion-settings-intro">
                    iPhone·iPad에서는 설정 앱을 직접 열어 위 경로로 이동해 주세요.
                    아래 버튼에서 Apple의 설정 안내를 볼 수 있어요.
                </p>
            )}
            <a
                className="button primary motion-settings-open"
                href={current.url}
                target={current.url.startsWith('https:') ? '_blank' : undefined}
                rel="external noopener noreferrer"
            >
                <Settings2 size={18} aria-hidden="true" />
                {buttonLabel}
                <ArrowUpRight size={17} aria-hidden="true" />
            </a>
            <p className="motion-settings-return">
                설정을 바꾸고 돌아오면 이 안내가 자동으로 닫혀요.
            </p>
            <details className="motion-settings-help">
                <summary>{appleMobile ? '설정을 바꿔도 움직이지 않나요?' : '설정이 열리지 않나요?'}</summary>
                {!appleMobile && (
                    <p>
                        브라우저에서 앱 실행 확인이 나오면 ‘열기’를 선택해 주세요.
                        연결이 지원되지 않으면 위 경로로 직접 이동해 주세요.
                    </p>
                )}
                {platform === 'windows' ? (
                    <>
                        <p>Windows 10에서는 설정 → 접근성 → 디스플레이에 있어요.</p>
                        <a href="ms-settings:easeofaccess-display" rel="external">
                            Windows 10 디스플레이 설정 열기
                        </a>
                    </>
                ) : platform === 'mac' ? (
                    <>
                        <p>
                            이전 macOS에서는 손쉬운 사용 → 디스플레이에서 ‘동작 줄이기’를 꺼주세요.
                        </p>
                        <a
                            href="x-apple.systempreferences:com.apple.preference.universalaccess?Seeing_Display"
                            rel="external"
                        >
                            이전 macOS 디스플레이 설정 열기
                        </a>
                    </>
                ) : appleMobile ? (
                    <p>
                        ‘동작 줄이기’를 끈 뒤 메디픽으로 돌아와 주세요.
                        안내가 계속 보이면 페이지를 새로고침해 주세요.
                    </p>
                ) : (
                    <>
                        <p>
                            갤럭시·갤럭시 탭은 접근성 → 시인성 향상,
                            다른 Android 기기는 접근성 → 색상 및 모션에서 확인해 주세요.
                            기기에 따라 설정 이름과 위치가 다를 수 있어요.
                        </p>
                        <p>
                            바로가기를 지원하지 않는 기기에서는 Google 안내 페이지가 열려요.
                            설정 앱에서 ‘애니메이션 삭제’를 검색해 꺼주세요.
                        </p>
                    </>
                )}
            </details>
            <button
                type="button"
                className="motion-settings-dismiss"
                onClick={() => setDismissed(true)}
            >
                현재 설정으로 둘러보기
            </button>
        </Dialog>
    );
}
