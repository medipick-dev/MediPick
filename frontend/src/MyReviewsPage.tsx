import {useEffect, useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {AlertCircle, ChevronLeft, ChevronRight, Heart, LoaderCircle, MessageSquareText, RefreshCw} from 'lucide-react';
import {api} from './api';
import type {ReviewPage, ReviewSort, User} from './api';
import {PublishedReviewItem, ReviewSortControl} from './HospitalReviews';
import './myReviews.css';

export type PersonalReviewScope = 'WRITTEN' | 'LIKED';

export function MyReviewLinks() {
  return (
    <nav className="my-review-links" aria-label="나의 리뷰">
      <a href="#/mypage/reviews"><MessageSquareText size={19}/><span>내가 작성한 리뷰</span><ChevronRight size={16}/></a>
      <a href="#/mypage/likes"><Heart size={19}/><span>좋아요한 리뷰</span><ChevronRight size={16}/></a>
    </nav>
  );
}

export default function MyReviewsPage({scope, user}: {scope: PersonalReviewScope; user: User}) {
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState<ReviewSort>('LATEST');
  const written = scope === 'WRITTEN';
  const title = written ? '내가 작성한 리뷰' : '좋아요한 리뷰';
  const reviews = useQuery({
    queryKey: ['my-reviews', user.id, scope, sort, page],
    queryFn: ({signal}) => api<ReviewPage>(
      '/members/me/reviews?' + new URLSearchParams({scope, sort, page: String(page), size: '10'}),
      {signal}
    ),
  });
  const result = reviews.data;

  useEffect(() => {
    // Removing the last liked review from a later page can shorten the list by one page.
    if (page > 0 && result && !reviews.isFetching && !result.hasNext && result.items.length === 0) {
      setPage(page - 1);
    }
  }, [page, reviews.isFetching, result]);

  return (
    <div className="page-wrap my-review-page">
      <a className="my-review-back" href="#/mypage"><ChevronLeft size={16}/>마이페이지</a>
      <header className="my-review-heading">
        <h1>{title}</h1>
        <a href={written ? '#/mypage/likes' : '#/mypage/reviews'}>
          {written ? <Heart size={16}/> : <MessageSquareText size={16}/>}
          {written ? '좋아요한 리뷰' : '내가 작성한 리뷰'}<ChevronRight size={14}/>
        </a>
      </header>
      <div className="my-review-toolbar">
        <ReviewSortControl value={sort} onChange={next => {setSort(next); setPage(0);}}/>
      </div>
      {reviews.isPending && <p className="loading" role="status"><LoaderCircle className="spin" size={22}/>리뷰를 불러오고 있어요.</p>}
      {reviews.isError && <div className="error-state" role="alert"><AlertCircle size={22}/><p>{reviews.error.message}</p>
        <button type="button" className="button secondary small" onClick={() => void reviews.refetch()}><RefreshCw size={15}/>다시 시도</button>
      </div>}
      {result && (result.items.length ? (
        <ul className="published-reviews my-review-list">
          {result.items.map(item => <PublishedReviewItem key={item.id + ':' + item.target} review={item} user={user} showContext/>)}
        </ul>
      ) : page === 0 && (
        <div className="my-reviews-empty">
          {written ? <MessageSquareText size={28}/> : <Heart size={28}/>}
          <h2>{written ? '아직 작성한 리뷰가 없어요.' : '아직 좋아요한 리뷰가 없어요.'}</h2>
          <p>{written ? '내 예약의 완료 내역에서 진료받은 병원과 의료진을 평가할 수 있어요.' :
            '병원이나 의료진 리뷰에서 하트를 누르면 이곳에 모여요.'}</p>
          <a className="button outline small" href={written ? '#/reservations' : '#/search'}>{written ? '내 예약 보기' : '병원 찾기'}</a>
        </div>
      ))}
      {(page > 0 || result?.hasNext) && <nav className="review-pagination" aria-label="리뷰 페이지">
        <button type="button" className="button secondary small" disabled={!page || reviews.isPending} onClick={() => setPage(page - 1)}><ChevronLeft size={15}/>이전</button>
        <span>{page + 1}페이지</span>
        <button type="button" className="button secondary small" disabled={!result?.hasNext || reviews.isPending} onClick={() => setPage(page + 1)}>다음<ChevronRight size={15}/></button>
      </nav>}
    </div>
  );
}
