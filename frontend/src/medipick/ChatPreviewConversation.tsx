import { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import usePreviewEnvironment, { PREVIEW_HOLD_MS } from './usePreviewEnvironment';
import './chat-preview-conversation.css';

const question = '내 증상에는 어느 진료과가 맞을까?';
const answer = '불편한 곳이나 찾고 있는 진료 분야를 알려주세요.';
const sent = question.length + 1;
const thinking = sent + 1;
const end = thinking + answer.length;

function frameDuration(step: number) {
    if (step === 0) return 290;
    if (step < question.length) return 55;
    if (step === question.length) return 400;
    if (step === sent) return 290;
    if (step === thinking) return 820;
    return step < end ? 40 : PREVIEW_HOLD_MS;
}

function PreviewText({ text, length, caret }: { text: string; length: number; caret?: boolean }) {
    // The invisible suffix reserves the final wrapping even on narrow phones.
    return (
        <span className="cp-written">
            {text.slice(0, length)}
            {caret && <i className="cp-caret" />}
            <span className="cp-unwritten">{text.slice(length)}</span>
        </span>
    );
}

export default function ChatPreviewConversation({
    onstage,
    paused
}: {
    onstage: boolean;
    paused: boolean;
}) {
    const environment = usePreviewEnvironment();
    // The aperture first shows a readable conversation; the typing loop runs once on stage.
    const [step, setStep] = useState(end);
    const running = onstage && !paused && environment === 'visible';
    useEffect(() => {
        if (!running) return;
        const timer = window.setTimeout(
            () => setStep(step === end ? 0 : step + 1),
            frameDuration(step)
        );
        return () => window.clearTimeout(timer);
    }, [running, step]);
    const frame = paused || environment === 'reduced' ? end : step;
    const isDraft = frame < sent;
    const replyState = frame < thinking ? 'waiting' : frame === thinking ? 'thinking' : 'written';
    return (
        <>
            <span className="sr-only">
                상담 예시. 이용자 질문. {question} 메디픽 답변. {answer}
            </span>
            <div
                className="ls-demo-bubble cp-question"
                data-draft={isDraft || undefined}
                aria-hidden="true"
            >
                <PreviewText
                    text={question}
                    length={Math.min(frame, question.length)}
                    caret={running && isDraft}
                />
            </div>
            <div
                className="ls-chat-reply cp-reply"
                data-state={replyState}
                data-running={running || undefined}
                aria-hidden="true"
            >
                <span className="ls-avatar" data-film-anchor="chat">
                    <Sparkles />
                </span>
                <p>
                    <PreviewText text={answer} length={Math.max(0, frame - thinking)} />
                    {replyState === 'thinking' && (
                        <span className="cp-typing">
                            <i />
                            <i />
                            <i />
                        </span>
                    )}
                </p>
            </div>
        </>
    );
}
