import { memo, useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import { ArrowDown, ArrowRight, ArrowUp, Search, Sparkles } from 'lucide-react';
import { departmentName } from '../api';
import { go } from '../navigation';
import type { HomeProps } from './flow';
import './film.css';
import ScenePanes from './LiveScenes';
import FilmVisual from './FilmVisual';
import { advanceFilmPosition, scrollFromFilmMenu } from './filmMotion';
import { observeFilmHeight } from './filmLayout';
import './film-composition.css';
import './film-split-spacing.css';
import './film-map-spacing.css';
import './home-theater.css';
import './scene-surfaces.css';
import './review-score-motion.css';
import './review-like-motion.css';

type FrameStyle = CSSProperties & Record<string, string | number>;
const Scenes = memo(ScenePanes);
const homeDepartments = ['01', '05', '13', '14', '11', '23'].map((code) => ({
    code,
    name: departmentName(code)
}));
const chapters = [
    {
        id: 'top',
        pane: '',
        name: '시작',
        short: '시작',
        title: ['내게 맞는 병원,', '여기서 찾아요.'],
        detail: ''
    },
    {
        id: 'consult',
        pane: 'chat',
        name: 'AI 상담',
        short: '상담',
        title: ['어디가', '불편하세요?'],
        detail: '평소 쓰는 말로 증상을 알려주세요.\nAI와 함께 어느 진료과부터 살펴볼지 찾아봐요.'
    },
    {
        id: 'reasons',
        pane: 'reasons',
        name: '추천 이유',
        short: '추천',
        title: ['왜 이 병원을', '추천했을까요?'],
        detail: '원하는 지역과 진료과가 맞는지 살펴보세요. AI가 추천한 병원은 추천 이유도 함께 확인할 수 있어요.'
    },
    {
        id: 'discover',
        pane: 'map',
        name: '병원 찾기',
        short: '지도',
        title: ['병원까지', '어떻게 갈까요?'],
        detail: '지도에서 위치를 확인하고, 카카오맵으로 가는 길을 찾아보세요.'
    },
    {
        id: 'doctors',
        pane: 'doctors',
        name: '의료진 선택',
        short: '의료진',
        title: ['내 진료를', '맡아줄 사람.'],
        detail: '병원이 등록한 의료진과 전문 분야를 살펴보고 진료받을 의사를 선택하세요.'
    },
    {
        id: 'reserve',
        pane: 'book',
        name: '진료 예약',
        short: '예약',
        title: ['내 일정에 맞춰', '진료를 예약해요.'],
        detail: '날짜를 고르면 예약 가능한 시간이 보여요.\n예약한 일정은 내 예약에서 확인하세요.'
    },
    {
        id: 'reviews',
        pane: 'reviews',
        name: '방문자 리뷰',
        short: '리뷰',
        title: ['오늘 진료,', '어떠셨나요?'],
        detail: '진료가 끝나면 일주일 동안 병원과 의료진에 각각 별점을 줄 수 있어요.\n남기고 싶은 말은 50자까지 적어주세요.'
    },
    {
        id: 'likes',
        pane: 'likes',
        name: '리뷰 좋아요',
        short: '좋아요',
        title: ['도움이 된 말에', '하트를 남겨요.'],
        detail: '어떤 후기가 다른 사람에게 도움이 됐을까요?\n좋아요순으로 읽고, 내가 하트를 누른 리뷰는 마이페이지에서 다시 보세요.'
    }
];
const lastChapter = chapters.length - 1;
const clamp = (v: number, maximum = 1) => Math.max(0, Math.min(maximum, v));
function smooth(a: number, b: number, value: number) {
    const t = clamp((value - a) / (b - a));
    return t * t * (3 - 2 * t);
}
function exposure(distance: number) {
    return 1 - smooth(0.18, 0.52, Math.abs(distance));
}

function chapterWipe(key: string, amount: number) {
    const open = 'inset(0)',
        shut = 'inset(100%)';
    if (amount <= 0) return { enter: shut, leave: open, cutout: 'none' };
    // The map grows from inside the previous card. Let its own opacity retire the card.
    if (key === 'map') return { enter: open, leave: open, cutout: 'none' };
    if (amount >= 1) return { enter: open, leave: shut, cutout: 'none' };
    const percent = (n: number) => n.toFixed(2) + '%';
    if (key === 'reviews' || key === 'likes') {
        // Let the folded objects remain visible throughout their travel.
        return { enter: open, leave: open, cutout: 'none' };
    }
    if (key === 'reasons') {
        const top = percent(136 * amount),
            bottom = percent(136 * amount - 36);
        return {
            enter: `polygon(0 0, ${top} 0, ${bottom} 100%, 0 100%)`,
            leave: `polygon(${top} 0, 100% 0, 100% 100%, ${bottom} 100%)`,
            cutout: 'none'
        };
    }
    if (key === 'doctors') {
        const axes = percent(35 + 85 * amount) + ' ' + percent(155 * amount) + ' at 54% 104%';
        return {
            enter: `ellipse(${axes})`,
            leave: open,
            cutout: `radial-gradient(ellipse ${axes}, transparent 99.8%, black 100%)`
        };
    }
    if (key === 'book') {
        const edge = 123 * amount - 17;
        const fold = `100% ${percent(edge)}, 77% ${percent(edge + 13)}, 0 ${percent(edge + 6)}`;
        return {
            enter: `polygon(0 0, 100% 0, ${fold})`,
            leave: `polygon(${fold}, 0 100%, 100% 100%)`,
            cutout: 'none'
        };
    }
    return { enter: open, leave: open, cutout: 'none' };
}

function HomeSearch() {
    const [query, setQuery] = useState('');
    const [field, setField] = useState('query');
    function search(event: FormEvent) {
        event.preventDefault();
        go('/search?' + new URLSearchParams({ [field]: query.trim() }));
    }
    return (
        <section className="film-search" aria-labelledby="film-search-title">
            <h2 id="film-search-title">찾는 병원이 있으신가요?</h2>
            <form onSubmit={search}>
                <Search size={21} aria-hidden="true" />
                <select
                    value={field}
                    onChange={(event) => setField(event.target.value)}
                    aria-label="검색 기준"
                >
                    <option value="query">병원명</option>
                    <option value="region">지역</option>
                </select>
                <label className="sr-only" htmlFor="film-search-query">
                    {field === 'region' ? '찾고 싶은 지역' : '병원 이름'}
                </label>
                <input
                    id="film-search-query"
                    type="search"
                    placeholder={field === 'region' ? '예) 서울, 종로구' : '병원 이름 입력'}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                />
                <button type="submit">검색</button>
            </form>
            <nav aria-label="진료과별 병원 찾기">
                {homeDepartments.map((department) => (
                    <a key={department.code} href={'/search?department=' + department.code}>
                        {department.name}
                    </a>
                ))}
            </nav>
        </section>
    );
}

export default function MedipickHome({
    onBooking,
    onAccount,
    onLogin,
    user,
    recommendation,
    initialScene
}: HomeProps) {
    const [{ opening, progress, consultTravel }, setPosition] = useState({
        opening: 0,
        progress: 0,
        consultTravel: 0
    });
    const track = useRef<HTMLElement>(null);
    const stage = useRef<HTMLDivElement>(null);
    const openingEnd = useRef<HTMLSpanElement>(null);
    const syncPosition = useRef<(() => void) | null>(null);
    const stopMenuScroll = useRef<(() => void) | undefined>(undefined);
    const phase = Math.round(progress);
    const goToChapter = useCallback((index: number) => {
        stopMenuScroll.current?.();
        const anchor = track.current?.querySelector<HTMLElement>(
            '[data-film-anchor-index="' + index + '"]'
        );
        if (!anchor) return;
        const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (!reduced) stopMenuScroll.current = scrollFromFilmMenu(anchor);
        else anchor.scrollIntoView({ block: 'start', behavior: 'instant' });
    }, []);

    useEffect(() => {
        const line = track.current,
            screen = stage.current,
            end = openingEnd.current;
        if (!line || !screen || !end) return;
        const motion = matchMedia('(prefers-reduced-motion: reduce)');
        const touch = matchMedia('(hover: none) and (pointer: coarse)');
        let frame = 0;
        let headerHidden = false;
        let headerVisibleFraction = '';
        let geometryDirty = true;
        let snap = true;
        let previousTime = 0;
        let displayedY = 0;
        let top = 0,
            lead = 1,
            journey = 1,
            height = 1;
        const root = document.documentElement;
        const animate = (time: number) => {
            frame = 0;
            // Layout only changes on resize. Avoid forcing a layout read on each wheel/touch frame.
            if (geometryDirty) {
                top = line.getBoundingClientRect().top + window.scrollY;
                lead = Math.max(1, end.offsetTop);
                height = line.offsetHeight;
                journey = Math.max(1, height - screen.offsetHeight - lead);
                geometryDirty = false;
            }
            const y = window.scrollY - top;
            const target = clamp(y, lead + journey);
            const elapsed = Math.max(0, time - previousTime);
            previousTime = time;
            displayedY =
                snap || motion.matches || y < 0 || y > lead + journey
                    ? target
                    : advanceFilmPosition(displayedY, target, elapsed, touch.matches ? 65 : 90);
            snap = false;
            const openingRatio = clamp(displayedY / lead);
            const chapterPosition = clamp(
                ((displayedY - lead) / journey) * lastChapter,
                lastChapter
            );
            const opening = motion.matches ? Math.round(openingRatio) : openingRatio;
            const progress = motion.matches ? Math.round(chapterPosition) : chapterPosition;
            // Include the opening poster's scroll distance in the trip to the consultation anchor.
            const consultTravel = motion.matches
                ? clamp(progress)
                : clamp(displayedY / (lead + journey / lastChapter));
            setPosition((previous) =>
                previous.opening === opening &&
                previous.progress === progress &&
                previous.consultTravel === consultTravel
                    ? previous
                    : { opening, progress, consultTravel }
            );
            const pastFilm = y >= height - 1;
            const slide = pastFilm ? 0 : smooth(0, 0.34, opening);
            const visibleFraction = (1 - slide).toFixed(4);
            if (visibleFraction !== headerVisibleFraction) {
                root.style.setProperty('--medipick-header-visible', visibleFraction);
                headerVisibleFraction = visibleFraction;
            }
            const hidden = slide === 1;
            if (hidden !== headerHidden) {
                headerHidden = hidden;
                window.dispatchEvent(
                    new CustomEvent('medipick-header-visibility', { detail: hidden })
                );
            }
            // Continue between input events, then stop completely once the scene has settled.
            if (displayedY !== target) frame = requestAnimationFrame(animate);
        };
        const schedule = () => {
            if (!frame && !document.hidden) {
                previousTime = performance.now();
                frame = requestAnimationFrame(animate);
            }
        };
        const resize = () => {
            geometryDirty = true;
            schedule();
        };
        const restore = () => {
            stopMenuScroll.current?.();
            cancelAnimationFrame(frame);
            frame = 0;
            snap = true;
            geometryDirty = true;
            if (!document.hidden) animate(performance.now());
        };
        syncPosition.current = restore;
        animate(performance.now());
        const observer = new ResizeObserver(resize);
        observer.observe(line);
        observer.observe(screen);
        window.addEventListener('scroll', schedule, { passive: true });
        window.addEventListener('resize', resize);
        window.addEventListener('pageshow', restore);
        document.addEventListener('visibilitychange', restore);
        motion.addEventListener('change', restore);
        return () => {
            stopMenuScroll.current?.();
            syncPosition.current = null;
            cancelAnimationFrame(frame);
            observer.disconnect();
            window.removeEventListener('scroll', schedule);
            window.removeEventListener('resize', resize);
            window.removeEventListener('pageshow', restore);
            document.removeEventListener('visibilitychange', restore);
            motion.removeEventListener('change', restore);
            root.style.removeProperty('--medipick-header-visible');
            if (headerHidden)
                window.dispatchEvent(
                    new CustomEvent('medipick-header-visibility', { detail: false })
                );
        };
    }, []);

    useEffect(() => {
        const index = chapters.findIndex((chapter) => chapter.id === initialScene);
        if (index < 0) return;
        const frame = requestAnimationFrame(() => {
            track.current
                ?.querySelector('[data-film-anchor-index="' + index + '"]')
                ?.scrollIntoView({ behavior: 'instant' });
            syncPosition.current?.();
        });
        return () => cancelAnimationFrame(frame);
    }, [initialScene]);

    const expanded = smooth(0, 1, opening);
    const consultReveal = smooth(0.24, 0.36, consultTravel);
    const introOpacity = 1 - smooth(0.12, 0.27, consultTravel);
    const mapOpening = smooth(2, 2.13, progress);
    const mapFlight = clamp(progress - 2);
    // The pre-rendered map has eight columns and six rows.
    const mapFrame = Math.round(mapFlight * 47);
    const vars: FrameStyle = {
        '--opening': expanded,
        '--poster-inset': 1 - expanded,
        '--intro': introOpacity,
        '--consult-reveal': consultReveal,
        '--track-progress': (opening * 0.4 + progress) / (lastChapter + 0.4),
        '--intro-rise': -90 * smooth(0, 0.75, progress) + 'px',
        '--map-opening': mapOpening,
        '--map-flight': mapFlight,
        '--map-frame-x': ((mapFrame % 8) * 100) / 7 + '%',
        '--map-frame-y': Math.floor(mapFrame / 8) * 20 + '%'
    };
    const masks = chapters.map((chapter, index) =>
        chapterWipe(
            chapter.pane,
            chapter.pane === 'map' ? mapOpening : smooth(index - 0.79, index - 0.12, progress)
        )
    );
    for (const [index, chapter] of chapters.entries()) {
        const key = chapter.pane;
        if (!key) continue;
        const delta = progress - index;
        const depth = Math.max(-1, Math.min(1, delta));
        vars['--' + key + '-depth'] =
            key === 'chat' && delta < 0 ? depth * smooth(0.47, 0.79, consultTravel) : depth;
        const outgoing = delta > 0 ? masks[index + 1] : undefined;
        vars['--' + key + '-mask'] = masks[index].enter;
        vars['--' + key + '-ui-mask'] = outgoing ? outgoing.leave : masks[index].enter;
        vars['--' + key + '-cutout'] = outgoing?.cutout ?? 'none';
        let arrival = 1,
            departure = smooth(0.53, 0.88, delta);
        if (key === 'chat') arrival = consultReveal;
        if (key === 'map') arrival = mapOpening;
        if (key === 'reviews' || key === 'likes') arrival = smooth(-0.79, -0.43, delta);
        if (key === 'reasons') departure = smooth(0.07, 0.44, delta);
        if (key === 'book' || key === 'reviews') departure = smooth(0.17, 0.55, delta);
        vars['--' + key + '-opacity'] = arrival * (index === lastChapter ? 1 : 1 - departure);
        vars['--' + key + '-reveal'] = smooth(-0.66, -0.025, delta);
    }
    vars['--map-controls-opacity'] = mapOpening * Number(vars['--map-opacity']);
    vars['--second-rating-reveal'] = smooth(5.43, 6, progress);
    vars['--review-text-reveal'] = smooth(6.53, 6.97, progress);
    return (
        <div className="medipick-home">
            <section
                ref={track}
                className="film-scroll"
                style={{ '--travel-steps': lastChapter } as FrameStyle}
                aria-label="스크롤로 둘러보는 메디픽"
            >
                <span ref={openingEnd} className="film-opening-end" aria-hidden="true" />
                {chapters.map((item, i) => (
                    <span
                        key={item.id}
                        className="film-anchor"
                        data-film-anchor-index={i}
                        style={{
                            top: i ? 'calc(var(--opening-travel) + var(--travel) * ' + i + ')' : 0
                        }}
                        aria-hidden="true"
                    />
                ))}
                <div
                    className="film-stage"
                    ref={stage}
                    style={vars}
                    data-phase={phase}
                    data-opening={opening.toFixed(4)}
                    data-progress={progress.toFixed(4)}
                >
                    <div className="film-screen">
                        <div className="film-layout">
                            <div className="film-camera">
                                <FilmVisual
                                    phase={phase}
                                    progress={progress}
                                    opening={opening}
                                    consultTravel={consultTravel}
                                >
                                    <Scenes
                                        phase={phase}
                                        mapControlsReady={mapFlight >= 0.92}
                                        reviewControlsReady={Math.abs(progress - phase) < 0.16}
                                        onBooking={onBooking}
                                        onAccount={onAccount}
                                        onLogin={onLogin}
                                        user={user}
                                        goToChapter={goToChapter}
                                        recommendation={recommendation}
                                    />
                                </FilmVisual>
                            </div>
                        </div>
                        <div
                            className="film-intro"
                            ref={observeFilmHeight}
                            data-film-measure="intro-caption"
                            aria-hidden={introOpacity === 0}
                            inert={introOpacity === 0}
                        >
                            <h1>
                                <span>내게 맞는 병원,</span> <br className="intro-break" />
                                <span>여기서 찾아요.</span>
                            </h1>
                            <p>첫 상담부터 진료 후 남긴 별점까지.</p>
                            <div className="film-intro-actions">
                                <a href="/chat">
                                    <Sparkles size={17} aria-hidden="true" />
                                    AI 상담 시작
                                </a>
                                <a href="/search">
                                    <Search size={17} aria-hidden="true" />
                                    병원 직접 찾기
                                </a>
                            </div>
                        </div>
                        <div className="film-story-copy">
                            {chapters.slice(1).map((chapter, i) => {
                                const index = i + 1,
                                    delta = progress - index;
                                // Clear the recommendation caption before the travelling map pin reaches it.
                                let opacity = exposure(delta);
                                const enteringConsult = chapter.pane === 'chat' && delta < 0;
                                if (enteringConsult) opacity = smooth(0.64, 0.84, consultTravel);
                                if (chapter.pane === 'reasons' && delta > 0)
                                    opacity = 1 - smooth(0.04, 0.21, delta);
                                if (chapter.pane === 'map' && delta < 0)
                                    opacity = smooth(-0.28, -0.08, delta);
                                const inactive = phase !== index || opacity === 0;
                                return (
                                    <div
                                        className="film-word-frame"
                                        key={chapter.id}
                                        ref={observeFilmHeight}
                                        data-pane={chapter.pane}
                                        data-film-measure={chapter.pane + '-caption'}
                                        aria-hidden={inactive}
                                        inert={inactive}
                                        style={
                                            {
                                                opacity,
                                                transform:
                                                    'translate3d(0,' +
                                                    (enteringConsult
                                                        ? 22 * (1 - opacity)
                                                        : -Math.max(-1, Math.min(1, delta)) * 54) +
                                                    'px,0)',
                                                '--word-lift':
                                                    (1 -
                                                        (enteringConsult
                                                            ? opacity
                                                            : smooth(-0.67, -0.09, delta))) *
                                                        65 +
                                                    '%',
                                                '--word-trail':
                                                    (1 -
                                                        (enteringConsult
                                                            ? opacity
                                                            : smooth(-0.49, -0.01, delta))) *
                                                        75 +
                                                    '%'
                                            } as FrameStyle
                                        }
                                    >
                                        <p className="film-kicker">{chapter.name}</p>
                                        <h2>
                                            <span>
                                                <b>{chapter.title[0]}</b>
                                            </span>
                                            <br />{' '}
                                            <span>
                                                <b>{chapter.title[1]}</b>
                                            </span>
                                        </h2>
                                        <p className="film-description">{chapter.detail}</p>
                                        {index < lastChapter ? (
                                            <button
                                                type="button"
                                                className="film-link"
                                                onClick={() => goToChapter(index + 1)}
                                            >
                                                {chapters[index + 1].name}
                                                {' 보기 '}
                                                <ArrowRight size={15} />
                                            </button>
                                        ) : (
                                            <button
                                                type="button"
                                                className="film-link"
                                                onClick={onAccount}
                                            >
                                                마이페이지 보기 <ArrowRight size={15} />
                                            </button>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                        <div
                            className="film-controls"
                            ref={observeFilmHeight}
                            data-film-measure="controls"
                        >
                            <nav className="film-steps" aria-label="장면 선택">
                                {chapters.map((item, i) => (
                                    <button
                                        key={item.id}
                                        type="button"
                                        onClick={() => goToChapter(i)}
                                        aria-label={item.name}
                                        aria-current={phase === i ? 'step' : undefined}
                                    >
                                        <i aria-hidden="true" />
                                        <span>{item.short}</span>
                                    </button>
                                ))}
                                <span className="film-line" aria-hidden="true">
                                    <i />
                                </span>
                            </nav>
                            <button
                                type="button"
                                className="film-scroll-hint"
                                onClick={() => goToChapter((phase + 1) % chapters.length)}
                                aria-label={phase === lastChapter ? '처음으로' : '다음 장면으로'}
                            >
                                <span>
                                    {phase === lastChapter ? '처음으로' : '스크롤해서 둘러보기'}
                                </span>
                                {phase === lastChapter ? (
                                    <ArrowUp size={15} />
                                ) : (
                                    <ArrowDown size={15} />
                                )}
                            </button>
                        </div>
                    </div>
                </div>
            </section>
            <HomeSearch />
        </div>
    );
}
