import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, LoaderCircle } from 'lucide-react';
import { api } from './api';
import PhoneInput from './PhoneInput';
import PhoneVerification from './PhoneVerification';
import { canonicalPhone } from './contactVerification';
import { loginMethod, SocialProviderButton } from './SocialLogin';

export type RecoveredAccount =
    { authProvider: 'LOCAL'; loginId: string } | { authProvider: 'GOOGLE' | 'KAKAO' };

export default function LoginIdRecovery({
    onBack,
    onLogin,
    onBusy,
    loginBusy = false,
    loginError = '',
    onCancelLogin
}: {
    onBack: () => void;
    onLogin: (account: RecoveredAccount) => void;
    onBusy: (busy: boolean) => void;
    loginBusy?: boolean;
    loginError?: string;
    onCancelLogin?: () => void;
}) {
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const [verifyBusy, setVerifyBusy] = useState(false);
    const [loading, setLoading] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [result, setResult] = useState<RecoveredAccount | null>(null);
    const [error, setError] = useState('');
    const active = useRef(false);
    const operation = useRef(0);
    const context = JSON.stringify([name, phone]);
    const current = useRef(context);
    current.current = context;
    const callbacks = useRef({ onBusy });
    callbacks.current = { onBusy };
    const busy = loading || verifyBusy;
    useEffect(() => {
        current.current = context;
        return () => {
            current.current = '';
            operation.current++;
            active.current = false;
            callbacks.current.onBusy(false);
        };
    }, []);
    function verificationBusy(value: boolean) {
        setVerifyBusy(value);
        onBusy(value || active.current);
    }
    async function findAccount(token: string) {
        if (!token || active.current || result) return;
        const requested = context;
        const requestId = ++operation.current;
        active.current = true;
        setLoading(true);
        onBusy(true);
        setError('');
        try {
            const account = await api<RecoveredAccount>('/auth/login-id/find', {
                method: 'POST',
                body: JSON.stringify({
                    name: name.trim(),
                    phone: canonicalPhone(phone),
                    phoneVerificationToken: token
                })
            });
            if (current.current !== requested || operation.current !== requestId) return;
            if (account.authProvider === 'LOCAL') {
                if (typeof account.loginId !== 'string' || !account.loginId.trim())
                    throw new Error('아이디를 확인하지 못했어요. 다시 인증해 주세요.');
            } else if (account.authProvider !== 'GOOGLE' && account.authProvider !== 'KAKAO')
                throw new Error('가입 정보를 확인하지 못했어요. 다시 인증해 주세요.');
            setResult(account);
        } catch (reason) {
            if (current.current !== requested || operation.current !== requestId) return;
            setError(
                reason instanceof Error
                    ? reason.message
                    : '가입 정보를 확인하지 못했어요. 문자 인증을 다시 진행해 주세요.'
            );
            // Each lookup consumes its proof, including an unsuccessful name match.
            setAttempt((value) => value + 1);
        } finally {
            if (operation.current === requestId) {
                active.current = false;
                setLoading(false);
                onBusy(false);
            }
        }
    }
    if (result)
        return (
            <div className="password-recovery-success login-id-recovery-result">
                <div role="status">
                    <p className="contact-verified">
                        <CheckCircle2 size={19} />
                        가입 정보를 확인했어요.
                    </p>
                    {result.authProvider === 'LOCAL' ? (
                        <dl className="recovered-login-id">
                            <dt>가입한 아이디</dt>
                            <dd>{result.loginId}</dd>
                        </dl>
                    ) : (
                        <p className="recovered-social-guide">
                            {loginMethod(result.authProvider)}
                            <span className="recovered-social-details">
                                로 가입한
                            </span> 계정이에요. {loginMethod(result.authProvider)}로 로그인해
                            주세요.
                        </p>
                    )}
                </div>
                {result.authProvider === 'LOCAL' ? (
                    <button
                        className="button primary full"
                        type="button"
                        onClick={() => onLogin(result)}
                    >
                        로그인하기
                    </button>
                ) : (
                    <SocialProviderButton
                        provider={result.authProvider === 'KAKAO' ? 'kakao' : 'google'}
                        onClick={() => onLogin(result)}
                        disabled={loginBusy}
                        loading={loginBusy}
                    >
                        {loginBusy
                            ? '로그인 연결 중'
                            : `${loginMethod(result.authProvider)}로 로그인하기`}
                    </SocialProviderButton>
                )}
                {loginError && (
                    <p className="social-login-error" role="alert">
                        {loginError}
                    </p>
                )}
                {loginBusy && onCancelLogin && (
                    <button className="text-button" type="button" onClick={onCancelLogin}>
                        로그인 요청 취소
                    </button>
                )}
            </div>
        );
    return (
        <>
            <p className="dialog-copy">
                가입한 이름과 휴대전화번호로 문자 인증을 완료하면 아이디나 가입 방법을 확인할 수
                있어요.
            </p>
            <form
                className="auth-form"
                onSubmit={(event) => event.preventDefault()}
                aria-busy={busy}
            >
                <label className="field">
                    이름
                    <input
                        name="name"
                        autoComplete="name"
                        value={name}
                        onChange={(event) => {
                            setName(event.target.value);
                            setError('');
                        }}
                        maxLength={40}
                        required
                        disabled={busy}
                        placeholder="가입한 이름 입력"
                    />
                </label>
                <div className="auth-contact-block">
                    <label className="field">
                        가입한 휴대전화번호
                        <PhoneInput
                            name="phone"
                            value={phone}
                            onValueChange={(value) => {
                                setPhone(value);
                                setError('');
                            }}
                            required
                            disabled={busy}
                            placeholder="010-1234-5678"
                        />
                    </label>
                    <PhoneVerification
                        key={attempt}
                        compact
                        purpose="LOGIN_ID_RECOVERY"
                        name={name}
                        phone={phone}
                        onVerified={(token) => {
                            void findAccount(token);
                        }}
                        onBusy={verificationBusy}
                        disabled={loading}
                    />
                </div>
                {loading && (
                    <p className="contact-verified" role="status">
                        <LoaderCircle size={17} className="spin" />
                        가입 정보를 확인하고 있어요.
                    </p>
                )}
                {error && (
                    <p className="verification-error" role="alert">
                        {error}
                    </p>
                )}
            </form>
            <button
                className="text-button password-recovery-link"
                type="button"
                disabled={busy}
                onClick={onBack}
            >
                로그인으로 돌아가기
            </button>
        </>
    );
}
