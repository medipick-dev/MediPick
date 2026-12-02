import { AlertCircle, LoaderCircle } from 'lucide-react';
import type { AuthProvider } from './api';
import { loginMethod, SocialProviderButton } from './SocialLogin';

export default function MemberConflictNotice({
    provider,
    onLogin,
    disabled = false,
    loading = false,
    error = '',
    onCancelLogin
}: {
    provider: AuthProvider;
    onLogin: () => void;
    disabled?: boolean;
    loading?: boolean;
    error?: string;
    onCancelLogin?: () => void;
}) {
    const method = loginMethod(provider);
    return (
        <div className="member-conflict-notice">
            <div className="notice" role="status">
                <AlertCircle size={19} />
                <div>
                    {method}로 가입된 번호예요. {method}로 로그인해 주세요.
                </div>
            </div>
            {provider === 'LOCAL' ? (
                <button
                    className="button secondary full"
                    type="button"
                    onClick={onLogin}
                    disabled={disabled}
                >
                    {loading ? (
                        <>
                            <LoaderCircle size={18} className="spin" />
                            로그인 화면으로 이동 중
                        </>
                    ) : (
                        '아이디로 로그인하기'
                    )}
                </button>
            ) : (
                <SocialProviderButton
                    provider={provider === 'KAKAO' ? 'kakao' : 'google'}
                    onClick={onLogin}
                    disabled={disabled}
                    loading={loading}
                >
                    {loading ? '로그인 연결 중' : `${loginMethod(provider)}로 로그인하기`}
                </SocialProviderButton>
            )}
            {error && (
                <p className="social-login-error" role="alert">
                    {error}
                </p>
            )}
            {loading && onCancelLogin && (
                <button className="text-button" type="button" onClick={onCancelLogin}>
                    로그인 요청 취소
                </button>
            )}
        </div>
    );
}
