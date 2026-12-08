import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode, RefObject } from 'react';
import type { FilmState, FilmWorld } from './filmWorld';
import usePreviewEnvironment from './usePreviewEnvironment';
import './film-visual.css';
import './film-three.css';

type Props = {
    phase: number;
    progress: number;
    opening: number;
    consultTravel: number;
    children: ReactNode;
};
type Variables = CSSProperties & Record<`--${string}`, number | string>;

function smooth(value: number) {
    const t = Math.max(0, Math.min(1, value));
    return t * t * (3 - 2 * t);
}

// Two original illustrations, painted once at double resolution and scaled by the scene layout.
export function DoctorPortrait({ index }: { index: number }) {
    const ref = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        const g = ref.current?.getContext('2d');
        if (!g) return;
        const glasses = index % 2 === 1;
        const ink = glasses ? '#353142' : '#263d56';
        const hair = glasses ? '#373344' : '#273d51';
        const skin = glasses ? '#eba98b' : '#eeb999';
        const shade = glasses ? '#cb806b' : '#cf9378';
        const shirt = glasses ? '#69758d' : '#477995';
        const fill = (color: string, shape: string) => {
            g.fillStyle = color;
            g.fill(new Path2D(shape));
        };
        const line = (color: string, width: number, shape: string) => {
            g.strokeStyle = color;
            g.lineWidth = width;
            g.stroke(new Path2D(shape));
        };
        const dot = (x: number, y: number, r: number, color: string) => {
            g.fillStyle = color;
            g.beginPath();
            g.arc(x, y, r, 0, 2 * Math.PI);
            g.fill();
        };
        g.setTransform(2, 0, 0, 2, 0, 0);
        g.clearRect(0, 0, 256, 230);
        g.lineJoin = 'round';
        g.lineCap = 'round';
        if (!glasses) {
            fill(
                hair,
                'M83 78Q79 41 110 28Q144 13 164 41Q179 60 174 87L182 120Q183 133 166 145Q153 151 142 142L115 141Q93 151 77 135Q68 126 78 108Z'
            );
            fill('#3c5162', 'M89 72Q91 36 120 32Q101 41 98 72L94 111Q92 126 83 134Q97 124 99 113Z');
        }
        fill(
            '#bfcad0',
            'M23 233Q26 206 40 182Q53 164 83 153L106 145L148 143L177 153Q207 161 219 178Q233 198 235 233Z'
        );
        fill(
            '#f4f5ee',
            'M29 233Q36 187 55 175Q75 161 104 151L152 148Q186 156 205 171Q224 186 230 233Z'
        );
        fill('#dce4e4', 'M33 233Q41 204 47 197Q55 212 63 233ZM190 233Q196 211 210 193L222 233Z');
        fill(shirt, 'M100 154L127 142L156 152Q150 194 138 233L114 233Q104 195 100 154Z');
        fill(
            skin,
            'M110 116L149 116L149 144Q150 151 158 154Q151 163 139 168L123 171Q111 164 102 155Q111 152 111 145Z'
        );
        fill(shade, 'M110 121L149 120L149 136Q134 150 112 150Z');
        fill(
            '#fafbf4',
            'M102 147L81 158L73 186L87 189L80 199L108 233L118 233Q111 197 102 147ZM155 147L174 157L182 183L168 190L175 198L146 233L133 233Q145 194 155 147Z'
        );
        line(
            '#aabdc3',
            1.5,
            'M101 151L113 216M155 150L139 215M76 185L88 189L82 197M178 183L168 190L173 197'
        );
        if (glasses) {
            fill(
                skin,
                'M91 73Q89 42 129 40Q163 40 167 69L165 99Q163 120 148 132Q139 141 124 140Q102 137 94 115L89 96Z'
            );
            fill(
                hair,
                'M89 93Q77 78 82 59Q76 49 91 41Q92 28 107 27Q118 18 133 26Q146 19 159 31Q176 35 170 52Q175 65 166 81L162 90L160 68Q147 64 140 49Q122 62 104 57Q103 67 95 73L94 94Z'
            );
            fill(
                '#534a59',
                'M87 58Q90 42 106 42Q108 33 120 33Q133 29 139 36Q123 36 115 45Q99 44 87 58ZM140 33Q155 30 164 48Q159 40 147 40Z'
            );
        } else {
            fill(
                skin,
                'M91 77Q91 48 126 42Q153 42 165 72L162 100Q160 118 145 131Q136 139 124 138Q106 135 96 118Q88 106 88 91Z'
            );
            fill(
                hair,
                'M87 86Q80 57 99 40Q123 20 146 34Q164 44 169 69L164 93L159 82L157 69Q139 66 126 45Q112 64 96 69L93 90Z'
            );
            fill(
                '#42586b',
                'M91 60Q98 40 121 37Q108 43 102 52ZM125 37Q143 37 157 55Q141 44 135 45Z'
            );
        }
        fill(
            skin,
            'M92 88Q87 79 83 85Q79 94 86 105Q90 111 95 106ZM163 86Q169 82 171 89Q172 98 164 106Z'
        );
        line(shade, 1.7, 'M85 91Q90 89 91 99M167 91L165 99M129 89Q128 99 125 104Q128 108 132 105');
        line(ink, 2.2, 'M99 83Q106 79 114 82M137 82Q144 78 153 82');
        dot(108, 90, 1.9, ink);
        dot(145, 90, 1.9, ink);
        if (glasses) {
            line(
                ink,
                2.7,
                'M96 83Q105 80 119 83L120 89Q118 99 108 98Q99 98 97 91ZM135 83Q146 81 157 83L155 92Q153 98 144 98Q137 97 135 92ZM119 86Q126 83 135 86M96 85L90 83M157 85L164 81'
            );
        }
        line('#a36458', 1.8, 'M118 114Q128 120 140 112');
        line('#d09a84', 1.3, 'M126 122Q132 123 135 121');
        // Collar, working stethoscope and pocket.
        line(
            '#344c62',
            3.4,
            'M99 151Q84 162 82 178Q79 197 91 203Q103 209 109 194Q112 183 105 170M155 150Q170 153 177 175L184 201'
        );
        line('#78969f', 1.5, 'M83 182Q82 195 88 199M102 202Q109 198 110 188');
        dot(185, 204, 6.1, ink);
        dot(185, 204, 3.4, '#b6d3d3');
        line('#99afb6', 1.4, 'M163 217L192 213L192 230M171 211L170 205');
    }, [index]);
    return <canvas ref={ref} className="fv-portrait" width="512" height="460" aria-hidden="true" />;
}

const chapters = ['chat', 'reasons', 'map', 'doctors', 'booking'] as const;

// Coordinates of the location pin, including mobile layout and an alternate recommendation.
function useMapOrigin(
    scene: RefObject<HTMLDivElement | null>,
    phase: number,
    reasonsSettled: boolean
) {
    const [origin, setOrigin] = useState({ x: 0.53, y: 0.66, diameter: 17 });
    useLayoutEffect(() => {
        if (phase !== 2 && phase !== 3) return;
        const root = scene.current;
        const marker = root?.querySelector<HTMLElement>('.fv-pin-source');
        if (!root || !marker) return;
        function measure() {
            if (!root || !marker) return;
            const area = root.getBoundingClientRect(),
                icon = marker.getBoundingClientRect();
            if (!area.width || !area.height || !icon.width) return;
            const measured = {
                x: (icon.x + icon.width / 2 - area.x) / area.width,
                y: (icon.y + icon.height / 2 - area.y) / area.height,
                diameter: (icon.width * root.clientWidth) / area.width
            };
            setOrigin((last) =>
                Math.abs(last.x - measured.x) + Math.abs(last.y - measured.y) < 0.0004 &&
                last.diameter === measured.diameter
                    ? last
                    : measured
            );
        }
        const resize = new ResizeObserver(measure);
        resize.observe(root);
        resize.observe(marker);
        const sheet = marker.closest('.sc-reason-sheet');
        // Live search results and cited sources can reposition the pin while the viewport stays still.
        const content = new MutationObserver(measure);
        if (sheet) {
            resize.observe(sheet);
            if (sheet.firstElementChild) resize.observe(sheet.firstElementChild);
            if (marker.parentElement) resize.observe(marker.parentElement);
            content.observe(sheet, { childList: true, characterData: true, subtree: true });
        }
        root.addEventListener('scroll', measure, true);
        measure();
        return () => {
            resize.disconnect();
            content.disconnect();
            root.removeEventListener('scroll', measure, true);
        };
    }, [scene, phase, reasonsSettled]);
    return origin;
}


// Opening of the pin's cross in the poster, as a percentage of the 3:2 film.
const PIN_HOLE = [53.23, 34.374];
const STREET_MAP = '/medipick/opening-street-map.webp';

// The poster is only a fallback when WebGL or motion is unavailable.
// Keep its stage mounted so the three.js pin can measure where to stand.
function IntroPoster({ visible }: { visible: boolean }) {
    return (
        <div className="fv-sculpture-stage" aria-hidden="true" hidden={!visible}>
            <div className="fv-sculpture-film">
                <img
                    src="/medipick/medipick-care-pin.webp?v=alpha"
                    alt=""
                    width="1200"
                    height="800"
                    fetchPriority="high"
                    draggable="false"
                />
            </div>
        </div>
    );
}

type ThreeStatus = 'off' | 'loading' | 'ready';

// Real-time layers: the world behind the live scenes and the pin in front of them.
function useFilmWorld(
    visual: RefObject<HTMLDivElement | null>,
    back: RefObject<HTMLCanvasElement | null>,
    front: RefObject<HTMLCanvasElement | null>,
    state: FilmState
) {
    const environment = usePreviewEnvironment();
    const motion = environment !== 'reduced';
    const [status, setStatus] = useState<ThreeStatus>('loading');
    const world = useRef<FilmWorld | null>(null);
    const latest = useRef(state);
    latest.current = state;
    useEffect(() => {
        const host = visual.current,
            backCanvas = back.current,
            frontCanvas = front.current;
        if (!motion || !host || !backCanvas || !frontCanvas) return;
        let active = true;
        setStatus('loading');
        function stop() {
            world.current?.dispose();
            world.current = null;
        }
        // Keep the page usable while three.js prepares its first real-time frame.
        import('./filmWorld')
            .then(({ createFilmWorld }) => {
                if (!active) return;
                world.current = createFilmWorld({
                    host,
                    back: backCanvas,
                    front: frontCanvas,
                    onReady: () => {
                        if (active) setStatus('ready');
                    },
                    onFail: () => {
                        if (!active) return;
                        stop();
                        setStatus('off');
                    }
                });
                if (world.current) world.current.update(latest.current);
                else setStatus('off');
            })
            .catch(() => {
                if (active) setStatus('off');
            });
        return () => {
            active = false;
            stop();
            setStatus('loading');
        };
    }, [motion, visual, back, front]);
    useEffect(() => {
        world.current?.setPlaying(environment === 'visible');
    }, [environment, status]);
    useLayoutEffect(() => {
        world.current?.update(state);
    });
    return motion ? status : 'off';
}

export default function FilmVisual({ phase, progress, opening, consultTravel, children }: Props) {
    const visual = useRef<HTMLDivElement>(null);
    const back = useRef<HTMLCanvasElement>(null);
    const front = useRef<HTMLCanvasElement>(null);
    const origin = useMapOrigin(visual, phase, progress >= 1.96);
    const three = useFilmWorld(visual, back, front, { opening, progress, consultTravel, origin });
    const open = smooth(opening);
    const approach = smooth(progress / 0.34);
    const enteringPin = consultTravel >= 0.24;
    const throughPin = enteringPin && progress < 0.83;
    // The pin passes in front of a nearly life-size conversation. After the opening
    // clears the bubble, ease from that line of text to the full consultation shot.
    const frameConsult = smooth((consultTravel - 0.47) / 0.32);
    const travel = smooth((progress - 2) / 0.83);
    const pinInFlight = progress > 2.001 && progress < 2.65;
    const style: Variables = {
        '--hole-u': PIN_HOLE[0] / 100,
        '--hole-v': PIN_HOLE[1] / 100,
        '--consult-scale': 0.86 + 0.14 * frameConsult,
        '--consult-offset': 1 - frameConsult,
        // With three.js the white sheet only frames the conversation inside the pin.
        '--fv-chat-sheet': 1 - smooth((progress - 0.7) / 0.13),
        // ...and the map's backdrop leaves with the map chapter instead of being covered.
        '--fv-map-exit': 1 - smooth((progress - 3.45) / 0.43),
        '--fv-reviews-fade': smooth((progress - 5.18) / 0.64),
        '--fv-likes-fade': smooth((progress - 6.18) / 0.64),
        '--fv-art-scale': (1 + 0.11 * open) * 160 ** smooth(progress / 0.83),
        '--fv-aim': approach,
        '--fv-roll': 5 * open * (1 - approach) + 'deg',
        '--fv-ground-exit': 1 - smooth((progress - 0.55) / 0.18),
        '--atlas-center-x': 100 * (origin.x + (0.5 - origin.x) * travel) + '%',
        '--atlas-center-y': 100 * (origin.y + (0.5 - origin.y) * travel) + '%',
        '--atlas-origin-size': origin.diameter + 'px',
        '--fv-pin-scale': 1 + 0.48 * travel,
        '--fv-pin-opacity': 1 - smooth((progress - 2.15) / 0.38)
    };
    for (const [i, name] of chapters.entries()) {
        if (name !== 'chat') style[`--fv-${name}-fade`] = smooth((progress - i - 0.24) / 0.54);
        style[`--fv-${name}-parallax`] = Math.max(-1, Math.min(1, progress - i - 1)) * -8 + '%';
    }
    return (
        <div
            ref={visual}
            className="film-visual"
            style={style}
            data-pin-in-flight={pinInFlight || undefined}
            data-through-pin={throughPin || undefined}
            data-three={three === 'off' ? undefined : three}
        >
            <div className="fv-backdrops" aria-hidden="true">
                <div
                    className="fv-opening-ground"
                    style={{ backgroundImage: `url(${STREET_MAP})` }}
                />
                <canvas ref={back} className="fv-three fv-three-world" />
                <div className="fv-sheet fv-chat">
                    <i className="fv-chat-frequency" />
                </div>
                <div className="fv-sheet fv-reasons">
                    <div className="fv-optic">
                        <i />
                        <i />
                        <i />
                        <b />
                    </div>
                </div>
                <div className="fv-sheet fv-map" />
                <div className="fv-sheet fv-doctors">
                    <i className="fv-clinic-light" />
                </div>
                <div className="fv-sheet fv-booking">
                    <div className="fv-paper-stage">
                        <div className="fv-paper">
                            <i />
                            <i />
                            <i />
                        </div>
                    </div>
                </div>
                <div className="fv-sheet fv-reviews" />
                <div className="fv-sheet fv-likes" />
            </div>
            <IntroPoster visible={progress < 0.83} />
            <div
                className="fv-frame"
                inert={progress < 0.75}
                aria-hidden={progress < 0.75 || undefined}
            >
                {children}
            </div>
            <div className="fv-pin-transfer" aria-hidden="true" hidden={!pinInFlight}>
                <i />
            </div>
            <canvas ref={front} className="fv-three fv-three-front" aria-hidden="true" />
        </div>
    );
}
