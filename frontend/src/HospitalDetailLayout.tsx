import { useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import {
    CalendarDays,
    ChevronLeft,
    ChevronRight,
    ExternalLink,
    MapPin,
    MessageSquare,
    Phone,
    Plus,
    Star
} from 'lucide-react';
import { fetchedLabel } from './api';
import type { Doctor, Hospital, User } from './api';
import HospitalLocation from './HospitalLocation';
import { HospitalReviews } from './HospitalReviews';
import './hospitalDetail.css';

const sections = [
    { id: 'booking', name: '진료 예약', icon: CalendarDays },
    { id: 'reviews', name: '방문자 리뷰', icon: MessageSquare },
    { id: 'location', name: '위치·병원 정보', icon: MapPin }
] as const;
type Section = (typeof sections)[number]['id'];
type ReviewDoctor = Pick<Doctor, 'id' | 'name'>;

export default function HospitalDetailLayout({
    hospital,
    user,
    onLogin,
    onBack,
    detailFailed,
    rescheduling,
    children
}: {
    hospital: Hospital;
    onBack: () => void;
    detailFailed: boolean;
    rescheduling: boolean;
    user: User | null;
    onLogin: () => void;
    children: (openDoctorReviews: (doctor: ReviewDoctor) => void) => ReactNode;
}) {
    const [section, setSection] = useState<Section>('booking');
    const [reviewView, setReviewView] = useState<{ key: number; doctor?: ReviewDoctor }>({
        key: 0
    });
    const tabList = useRef<HTMLDivElement>(null);
    const departments = hospital.departments ?? [];
    const departmentLabel = departments.length
        ? departments
              .slice(0, 3)
              .map((item) => item.name)
              .join(' · ')
        : hospital.departmentName;
    const hasRating = hospital.averageRating != null && !!hospital.reviewCount;

    function openTab(id: Section, doctor?: ReviewDoctor) {
        if (id === 'reviews') {
            // Opening the header rating also resets filters set inside an already open review tab.
            setReviewView((previous) => ({ key: previous.key + 1, doctor }));
        }
        setSection(id);
        tabList.current
            ?.querySelector<HTMLButtonElement>('#detail-tab-' + id)
            ?.focus({ preventScroll: true });
    }

    function openDoctorReviews(doctor: ReviewDoctor) {
        openTab('reviews', doctor);
        tabList.current?.scrollIntoView({ block: 'nearest' });
    }

    function navigateTabs(event: KeyboardEvent<HTMLButtonElement>, index: number) {
        let next: number;
        switch (event.key) {
            case 'ArrowRight':
                next = (index + 1) % sections.length;
                break;
            case 'ArrowLeft':
                next = (index + sections.length - 1) % sections.length;
                break;
            case 'Home':
                next = 0;
                break;
            case 'End':
                next = sections.length - 1;
                break;
            default:
                return;
        }
        event.preventDefault();
        openTab(sections[next].id);
    }

    return (
        <div className="page-wrap hospital-detail">
            <button type="button" className="detail-back" onClick={onBack}>
                <ChevronLeft size={16} />
                병원 목록
            </button>
            <header className="detail-masthead">
                <div className="detail-brand-art" aria-hidden="true">
                    <Plus />
                </div>
                <div className="detail-identity">
                    <div className="detail-classification">
                        {hospital.source === 'SAMPLE' && <span>시연용 가상 병원</span>}
                        {departmentLabel && (
                            <span>
                                {departmentLabel}
                                {departments.length > 3 &&
                                    ' 외 ' + (departments.length - 3) + '개 진료과'}
                            </span>
                        )}
                    </div>
                    <h1>{hospital.name}</h1>
                    <div className="detail-contact">
                        {hospital.address && (
                            <span>
                                <MapPin size={16} />
                                {hospital.address}
                            </span>
                        )}
                        {hospital.tel && (
                            <a href={'tel:' + hospital.tel}>
                                <Phone size={15} />
                                {hospital.tel}
                            </a>
                        )}
                    </div>
                    <button className="detail-rating-link" onClick={() => openTab('reviews')}>
                        <Star size={16} aria-hidden="true" />
                        {hasRating ? (
                            <>
                                <strong>{hospital.averageRating!.toFixed(1)}</strong>
                                <span>
                                    병원 리뷰 {hospital.reviewCount!.toLocaleString('ko-KR')}개
                                </span>
                            </>
                        ) : (
                            <span>
                                {hospital.reviewCount === 0 ? '병원 리뷰 없음' : '병원 리뷰 보기'}
                            </span>
                        )}
                        <ChevronRight size={14} aria-hidden="true" />
                    </button>
                </div>
            </header>
            <div className="detail-tabs" role="tablist" aria-label="병원 상세 메뉴" ref={tabList}>
                {sections.map(({ id, name, icon: Icon }, index) => (
                    <button
                        type="button"
                        role="tab"
                        id={'detail-tab-' + id}
                        key={id}
                        aria-controls={'detail-panel-' + id}
                        aria-selected={section === id}
                        tabIndex={section === id ? 0 : -1}
                        onKeyDown={(event) => navigateTabs(event, index)}
                        onClick={() => {
                            if (section !== id) openTab(id);
                        }}
                    >
                        <Icon size={17} aria-hidden="true" />
                        {id === 'booking' && rescheduling ? '예약 일정 변경' : name}
                    </button>
                ))}
            </div>
            {detailFailed && (
                <p className="notice warning" role="status">
                    상세 정보를 불러오지 못해 검색 결과의 기본 정보를 표시하고 있어요.
                </p>
            )}
            {sections.map(({ id }) => (
                <div
                    role="tabpanel"
                    id={'detail-panel-' + id}
                    aria-labelledby={'detail-tab-' + id}
                    key={id}
                    hidden={id !== section}
                    className="detail-panel"
                >
                    {id === section &&
                        (id === 'booking' ? (
                            children(openDoctorReviews)
                        ) : id === 'reviews' ? (
                            <HospitalReviews
                                key={reviewView.key}
                                hospitalId={hospital.id}
                                initialDoctor={reviewView.doctor}
                                user={user}
                                onLogin={onLogin}
                            />
                        ) : (
                            <div className="detail-location-layout">
                                <HospitalLocation hospital={hospital} />
                                <section className="detail-evidence">
                                    <h2>병원 정보와 출처</h2>
                                    <div className="detail-evidence-body">
                                        <dl>
                                            <div>
                                                <dt>정보 출처</dt>
                                                <dd>
                                                    {hospital.source === 'SAMPLE'
                                                        ? '시연용 샘플 데이터'
                                                        : '건강보험심사평가원'}
                                                </dd>
                                            </div>
                                            {hospital.fetchedAt && (
                                                <div>
                                                    <dt>조회 시각</dt>
                                                    <dd>{fetchedLabel(hospital.fetchedAt)}</dd>
                                                </div>
                                            )}
                                            {departments.length > 0 && (
                                                <div>
                                                    <dt>진료과</dt>
                                                    <dd>
                                                        {departments.map((d) => d.name).join(' · ')}
                                                    </dd>
                                                </div>
                                            )}
                                        </dl>
                                        {!!hospital.evidence?.length && (
                                            <ul className="evidence-list">
                                                {hospital.evidence.map((item, index) => (
                                                    <li key={index}>
                                                        <strong>{item.label || item.kind}</strong>
                                                        <span>
                                                            {typeof item.value === 'string'
                                                                ? item.value
                                                                : JSON.stringify(item.value)}
                                                        </span>
                                                        {item.basePeriod && (
                                                            <small>기준 {item.basePeriod}</small>
                                                        )}
                                                        {item.sourceUrl && (
                                                            <a
                                                                href={item.sourceUrl}
                                                                target="_blank"
                                                                rel="noreferrer"
                                                            >
                                                                출처 확인
                                                                <ExternalLink size={13} />
                                                            </a>
                                                        )}
                                                    </li>
                                                ))}
                                            </ul>
                                        )}
                                    </div>
                                </section>
                            </div>
                        ))}
                </div>
            ))}
        </div>
    );
}
